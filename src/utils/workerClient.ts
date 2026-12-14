import type {
  ColumnMapping,
  ParsedCsv,
  ReconcileResult,
  SpreadsheetScanResult,
} from '../types/reconciliation';
import type {
  WorkerFileInput,
  WorkerRequest,
  WorkerResponse,
} from '../workers/reconcile.worker';
import {
  mergeParsedFiles,
  parseSelectedSheet,
  parseSpreadsheetBuffer,
  scanSpreadsheet,
} from './csvParser';
import { reconcileData } from './reconcileEngine';

export interface WorkerLike {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror?: ((event: MessageEvent) => void) | null;
  postMessage: {
    (message: WorkerRequest, transfer: Transferable[]): void;
    (message: WorkerRequest): void;
  };
  terminate?: () => void;
}

export class WorkerRequestError extends Error {
  readonly detail?: string;
  readonly requestId?: number;

  constructor(message: string, detail?: string, requestId?: number) {
    super(message);
    this.name = 'WorkerRequestError';
    this.detail = detail;
    this.requestId = requestId;
  }
}

type WorkerFactory = () => WorkerLike | null;

const defaultWorkerFactory: WorkerFactory = () => {
  if (typeof Worker === 'undefined') return null;
  return new Worker(
    new URL('../workers/reconcile.worker.ts', import.meta.url),
    { type: 'module' }
  );
};

let workerFactory: WorkerFactory = defaultWorkerFactory;
let workerInstance: WorkerLike | null = null;
let nextRequestId = 1;

const pendingRequests = new Map<
  number,
  {
    resolve: (value: WorkerResponse) => void;
    reject: (reason?: unknown) => void;
  }
>();

export function setWorkerFactoryForTests(factory: WorkerFactory | null): void {
  resetWorkerClientForTests();
  workerFactory = factory ?? defaultWorkerFactory;
}

export function resetWorkerClientForTests(): void {
  for (const [id, p] of pendingRequests.entries()) {
    p.reject(new WorkerRequestError('Worker client reset'));
    pendingRequests.delete(id);
  }
  try {
    workerInstance?.terminate?.();
  } catch {
    // ignore cleanup error
  }
  workerInstance = null;
  nextRequestId = 1;
}

function rejectAllPending(error: WorkerRequestError): void {
  for (const [id, p] of pendingRequests.entries()) {
    p.reject(error);
    pendingRequests.delete(id);
  }
  try {
    workerInstance?.terminate?.();
  } catch {
    // ignore terminate failure
  }
  workerInstance = null;
}

function formatWorkerEventError(err: ErrorEvent | Event): WorkerRequestError {
  const errorEvent = err as Partial<ErrorEvent>;
  const rawMessage =
    typeof errorEvent.message === 'string' && errorEvent.message.trim()
      ? errorEvent.message.trim()
      : 'Web Worker หยุดทำงานกะทันหัน';
  const loc =
    errorEvent.filename && typeof errorEvent.lineno === 'number'
      ? ` (${errorEvent.filename}:${errorEvent.lineno})`
      : '';
  return new WorkerRequestError(
    `Web Worker เกิดข้อผิดพลาดระหว่างประมวลผล: ${rawMessage}`,
    `Worker error event: ${rawMessage}${loc}`
  );
}

function getWorker(): WorkerLike | null {
  if (!workerInstance) {
    try {
      const created = workerFactory();
      if (!created) return null;
      workerInstance = created;
      workerInstance.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const res = event.data;
        if (!res || typeof res.requestId !== 'number') {
          rejectAllPending(
            new WorkerRequestError(
              'ได้รับข้อมูลตอบกลับจาก Web Worker ในรูปแบบที่ไม่ถูกต้อง',
              'Malformed WorkerResponse payload'
            )
          );
          return;
        }
        const pending = pendingRequests.get(res.requestId);
        if (!pending) return;
        pendingRequests.delete(res.requestId);
        if (res.type === 'ERROR') {
          pending.reject(
            new WorkerRequestError(res.message, res.detail, res.requestId)
          );
        } else {
          pending.resolve(res);
        }
      };
      workerInstance.onerror = (err: Event) => {
        rejectAllPending(formatWorkerEventError(err));
      };
      workerInstance.onmessageerror = () => {
        rejectAllPending(
          new WorkerRequestError(
            'ไม่สามารถถอดรหัสข้อมูลที่ส่งกลับจาก Web Worker ได้',
            'Worker onmessageerror fired'
          )
        );
      };
    } catch (err) {
      workerInstance = null;
      throw new WorkerRequestError(
        'ไม่สามารถเริ่มต้น Web Worker สำหรับประมวลผลไฟล์ได้',
        err instanceof Error ? `${err.name}: ${err.message}` : String(err)
      );
    }
  }
  return workerInstance;
}

export interface ScannedUploadItem {
  fileName: string;
  fileSize: number;
  buffer: ArrayBuffer;
  scanResult: SpreadsheetScanResult;
}

export async function scanFilesInWorker(
  files: File[],
  side: 'order' | 'payout' | 'bank'
): Promise<ScannedUploadItem[]> {
  const retainedInputs = await Promise.all(
    files.map(async (file) => ({
      name: file.name,
      size: file.size,
      buffer: await file.arrayBuffer(),
    }))
  );

  const worker = getWorker();
  if (!worker) {
    return retainedInputs.map((f) => ({
      fileName: f.name,
      fileSize: f.size,
      buffer: f.buffer,
      scanResult: scanSpreadsheet(f.buffer, f.name, f.size, side),
    }));
  }

  // Clone buffers for worker transfer so retained buffers in state never become detached
  const workerInputs: WorkerFileInput[] = retainedInputs.map((f) => ({
    name: f.name,
    size: f.size,
    buffer: f.buffer.slice(0),
  }));
  const requestId = nextRequestId++;
  const transferables = workerInputs.map((f) => f.buffer);
  const req: WorkerRequest = {
    type: 'SCAN_FILES',
    requestId,
    side,
    files: workerInputs,
  };

  const res = await new Promise<WorkerResponse>((resolve, reject) => {
    pendingRequests.set(requestId, { resolve, reject });
    try {
      worker.postMessage(req, transferables);
    } catch (err) {
      pendingRequests.delete(requestId);
      reject(
        new WorkerRequestError(
          'ไม่สามารถส่งไฟล์เข้า Web Worker เพื่อสแกนโครงสร้างได้',
          err instanceof Error ? `${err.name}: ${err.message}` : String(err),
          requestId
        )
      );
    }
  });

  if (res.type !== 'SCAN_RESULT') {
    throw new WorkerRequestError(
      'ได้รับผลลัพธ์จาก Web Worker ไม่ตรงกับขั้นตอนการสแกนไฟล์',
      `Expected SCAN_RESULT, received ${res.type}`,
      requestId
    );
  }

  return retainedInputs.map((item, idx) => ({
    fileName: item.name,
    fileSize: item.size,
    buffer: item.buffer,
    scanResult: res.scanResults[idx],
  }));
}

export async function rescanBufferInWorker(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  side: 'order' | 'payout' | 'bank',
  headerRowOverrides?: Record<string, number>
): Promise<SpreadsheetScanResult> {
  const worker = getWorker();
  if (!worker) {
    return scanSpreadsheet(buffer, fileName, fileSize, side, headerRowOverrides);
  }

  const cloned = buffer.slice(0);
  const requestId = nextRequestId++;
  const req: WorkerRequest = {
    type: 'SCAN_FILES',
    requestId,
    side,
    files: [
      {
        name: fileName,
        size: fileSize,
        buffer: cloned,
        headerRowOverrides,
      },
    ],
  };

  const res = await new Promise<WorkerResponse>((resolve, reject) => {
    pendingRequests.set(requestId, { resolve, reject });
    try {
      worker.postMessage(req, [cloned]);
    } catch (err) {
      pendingRequests.delete(requestId);
      reject(
        new WorkerRequestError(
          'ไม่สามารถสแกนแถวหัวตารางใหม่ใน Web Worker ได้',
          err instanceof Error ? `${err.name}: ${err.message}` : String(err),
          requestId
        )
      );
    }
  });

  if (res.type !== 'SCAN_RESULT' || !res.scanResults[0]) {
    throw new WorkerRequestError(
      'ได้รับผลลัพธ์จาก Web Worker ไม่ตรงกับขั้นตอนการสแกนไฟล์',
      `Expected SCAN_RESULT, received ${res.type}`,
      requestId
    );
  }
  return res.scanResults[0];
}

export async function parseSelectedSheetInWorker(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  side: 'order' | 'payout' | 'bank',
  sheetName?: string,
  headerRowIndex?: number
): Promise<ParsedCsv> {
  const worker = getWorker();
  if (!worker) {
    return parseSelectedSheet(buffer, fileName, fileSize, side, sheetName, headerRowIndex);
  }

  // Clone buffer so caller retains intact ArrayBuffer on error/retry
  const cloned = buffer.slice(0);
  const requestId = nextRequestId++;
  const req: WorkerRequest = {
    type: 'PARSE_SELECTED_SHEET',
    requestId,
    side,
    fileName,
    fileSize,
    buffer: cloned,
    sheetName,
    headerRowIndex,
  };

  const res = await new Promise<WorkerResponse>((resolve, reject) => {
    pendingRequests.set(requestId, { resolve, reject });
    try {
      worker.postMessage(req, [cloned]);
    } catch (err) {
      pendingRequests.delete(requestId);
      reject(
        new WorkerRequestError(
          'ไม่สามารถส่งไฟล์ที่เลือกชีตเข้า Web Worker ได้',
          err instanceof Error ? `${err.name}: ${err.message}` : String(err),
          requestId
        )
      );
    }
  });

  if (res.type !== 'PARSE_SHEET_RESULT') {
    throw new WorkerRequestError(
      'ได้รับผลลัพธ์จาก Web Worker ไม่ตรงกับขั้นตอนการอ่านชีตที่เลือก',
      `Expected PARSE_SHEET_RESULT, received ${res.type}`,
      requestId
    );
  }
  return res.parsed;
}

export async function parseFilesInWorker(
  files: File[],
  side: 'order' | 'payout' | 'bank'
): Promise<{ parsedFiles: ParsedCsv[]; merged: ParsedCsv | null }> {
  const inputs: WorkerFileInput[] = await Promise.all(
    files.map(async (file) => ({
      name: file.name,
      size: file.size,
      buffer: await file.arrayBuffer(),
    }))
  );

  const worker = getWorker();
  if (!worker) {
    const parsedFiles = inputs.map((f) =>
      parseSpreadsheetBuffer(f.buffer, f.name, f.size, side)
    );
    return { parsedFiles, merged: mergeParsedFiles(parsedFiles, side) };
  }

  const requestId = nextRequestId++;
  const transferables = inputs.map((f) => f.buffer);
  const req: WorkerRequest = {
    type: 'PARSE_FILES',
    requestId,
    side,
    files: inputs,
  };

  const res = await new Promise<WorkerResponse>((resolve, reject) => {
    pendingRequests.set(requestId, { resolve, reject });
    try {
      worker.postMessage(req, transferables);
    } catch (err) {
      pendingRequests.delete(requestId);
      reject(
        new WorkerRequestError(
          'ไม่สามารถส่งไฟล์เข้า Web Worker ได้',
          err instanceof Error ? `${err.name}: ${err.message}` : String(err),
          requestId
        )
      );
    }
  });

  if (res.type !== 'PARSE_RESULT') {
    throw new WorkerRequestError(
      'ได้รับผลลัพธ์จาก Web Worker ไม่ตรงกับขั้นตอนการอ่านไฟล์',
      `Expected PARSE_RESULT, received ${res.type}`,
      requestId
    );
  }
  return { parsedFiles: res.parsedFiles, merged: res.merged };
}

export async function reconcileInWorker(
  orderCsv: ParsedCsv,
  payoutCsv: ParsedCsv,
  mapping: ColumnMapping,
  toleranceSatang: number,
  bankCsv: ParsedCsv | null
): Promise<ReconcileResult> {
  const worker = getWorker();
  if (!worker) {
    return reconcileData(orderCsv, payoutCsv, mapping, toleranceSatang, bankCsv);
  }

  const requestId = nextRequestId++;
  const req: WorkerRequest = {
    type: 'RECONCILE',
    requestId,
    orderCsv,
    payoutCsv,
    bankCsv,
    mapping,
    toleranceSatang,
  };

  const res = await new Promise<WorkerResponse>((resolve, reject) => {
    pendingRequests.set(requestId, { resolve, reject });
    try {
      worker.postMessage(req);
    } catch (err) {
      pendingRequests.delete(requestId);
      reject(
        new WorkerRequestError(
          'ไม่สามารถส่งข้อมูลเข้า Web Worker เพื่อกระทบยอดได้',
          err instanceof Error ? `${err.name}: ${err.message}` : String(err),
          requestId
        )
      );
    }
  });

  if (res.type !== 'RECONCILE_RESULT') {
    throw new WorkerRequestError(
      'ได้รับผลลัพธ์จาก Web Worker ไม่ตรงกับขั้นตอนการกระทบยอด',
      `Expected RECONCILE_RESULT, received ${res.type}`,
      requestId
    );
  }
  return res.result;
}
