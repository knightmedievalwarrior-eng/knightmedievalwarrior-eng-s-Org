import type {
  ColumnMapping,
  ParsedCsv,
  ReconcileResult,
  SpreadsheetScanResult,
} from '../types/reconciliation';
import type {
  WorkerFileInput,
  WorkerProgressStage,
  WorkerRequest,
  WorkerResponse,
} from '../workers/reconcile.worker';
import {
  mergeParsedFiles,
  parseSelectedSheet,
  parseSpreadsheetBuffer,
  scanSpreadsheet,
} from './csvParser';
import {
  type FileInputDescriptor,
  validateFilesBeforeRead,
} from './memoryGuards';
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

export class WorkerCancelledError extends WorkerRequestError {
  constructor(message = 'ผู้ใช้ยกเลิกคำสั่งประมวลผลแล้ว', requestId?: number) {
    super(message, 'Cancelled by user request', requestId);
    this.name = 'WorkerCancelledError';
  }
}

export interface WorkerProgressEvent {
  stage: WorkerProgressStage;
  detail?: string;
  percent?: number;
}

export interface WorkerCallOptions {
  signal?: AbortSignal;
  onProgress?: (event: WorkerProgressEvent) => void;
  existingSessionFiles?: FileInputDescriptor[];
  skipFileSizeGuard?: boolean;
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
    onProgress?: (event: WorkerProgressEvent) => void;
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

export function cancelActiveWorkerRequests(
  reason = 'ผู้ใช้ยกเลิกคำสั่งประมวลผลแล้ว'
): void {
  for (const [id, p] of pendingRequests.entries()) {
    p.reject(new WorkerCancelledError(reason, id));
    pendingRequests.delete(id);
  }
  try {
    workerInstance?.terminate?.();
  } catch {
    // ignore terminate failure
  }
  workerInstance = null;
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

        if (res.type === 'PROGRESS') {
          pending.onProgress?.({
            stage: res.stage,
            detail: res.detail,
            percent: res.percent,
          });
          return;
        }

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

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new WorkerCancelledError();
  }
}

function postWorkerRequest(
  worker: WorkerLike,
  req: WorkerRequest,
  transferables: Transferable[] | undefined,
  options: WorkerCallOptions | undefined,
  sendErrorMsg: string
): Promise<WorkerResponse> {
  assertNotAborted(options?.signal);

  return new Promise<WorkerResponse>((resolve, reject) => {
    const signal = options?.signal;
    const onAbort = () => {
      if (pendingRequests.has(req.requestId)) {
        pendingRequests.delete(req.requestId);
      }
      // Terminate worker immediately to stop CPU-bound synchronous loops
      try {
        workerInstance?.terminate?.();
      } catch {
        // ignore
      }
      workerInstance = null;
      reject(new WorkerCancelledError(undefined, req.requestId));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    pendingRequests.set(req.requestId, {
      onProgress: options?.onProgress,
      resolve: (res) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(res);
      },
      reject: (err) => {
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    });

    try {
      if (transferables && transferables.length > 0) {
        worker.postMessage(req, transferables);
      } else {
        worker.postMessage(req);
      }
    } catch (err) {
      signal?.removeEventListener('abort', onAbort);
      pendingRequests.delete(req.requestId);
      reject(
        new WorkerRequestError(
          sendErrorMsg,
          err instanceof Error ? `${err.name}: ${err.message}` : String(err),
          req.requestId
        )
      );
    }
  });
}

async function readFilesWithGuards(
  files: File[],
  options?: WorkerCallOptions
): Promise<WorkerFileInput[]> {
  assertNotAborted(options?.signal);

  if (!options?.skipFileSizeGuard) {
    const guard = validateFilesBeforeRead(
      files.map((f) => ({ name: f.name, size: f.size })),
      options?.existingSessionFiles ?? []
    );
    if (!guard.ok) {
      const msg = [guard.errorMessage, guard.recommendation]
        .filter(Boolean)
        .join(' ');
      throw new WorkerRequestError(
        msg || 'ขนาดไฟล์เกินขีดจำกัดที่ปลอดภัยสำหรับเบราว์เซอร์',
        guard.errorMessage
      );
    }
  }

  const results: WorkerFileInput[] = [];
  for (let i = 0; i < files.length; i++) {
    assertNotAborted(options?.signal);
    const file = files[i];
    options?.onProgress?.({
      stage: 'read',
      detail: `กำลังอ่านไฟล์ ${file.name} (${i + 1}/${files.length})`,
      percent: Math.round(((i + 0.5) / Math.max(1, files.length)) * 100),
    });
    const buffer = await file.arrayBuffer();
    assertNotAborted(options?.signal);
    results.push({
      name: file.name,
      size: file.size,
      buffer,
    });
  }
  return results;
}

export interface ScannedUploadItem {
  fileName: string;
  fileSize: number;
  buffer: ArrayBuffer;
  scanResult: SpreadsheetScanResult;
}

export async function scanFilesInWorker(
  files: File[],
  side: 'order' | 'payout' | 'bank',
  options?: WorkerCallOptions
): Promise<ScannedUploadItem[]> {
  const retainedInputs = await readFilesWithGuards(files, options);

  const worker = getWorker();
  if (!worker) {
    options?.onProgress?.({
      stage: 'parse',
      detail: `กำลังสแกนโครงสร้าง ${retainedInputs.length} ไฟล์...`,
      percent: 50,
    });
    const scanResults = retainedInputs.map((f) =>
      scanSpreadsheet(f.buffer, f.name, f.size, side)
    );
    assertNotAborted(options?.signal);
    return retainedInputs.map((f, idx) => ({
      fileName: f.name,
      fileSize: f.size,
      buffer: f.buffer,
      scanResult: scanResults[idx],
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

  const res = await postWorkerRequest(
    worker,
    req,
    transferables,
    options,
    'ไม่สามารถส่งไฟล์เข้า Web Worker เพื่อสแกนโครงสร้างได้'
  );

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
  headerRowOverrides?: Record<string, number>,
  options?: WorkerCallOptions
): Promise<SpreadsheetScanResult> {
  assertNotAborted(options?.signal);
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

  const res = await postWorkerRequest(
    worker,
    req,
    [cloned],
    options,
    'ไม่สามารถสแกนแถวหัวตารางใหม่ใน Web Worker ได้'
  );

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
  headerRowIndex?: number,
  options?: WorkerCallOptions
): Promise<ParsedCsv> {
  assertNotAborted(options?.signal);
  const worker = getWorker();
  if (!worker) {
    options?.onProgress?.({
      stage: 'parse',
      detail: `กำลังแยกข้อมูลจาก ${fileName}...`,
      percent: 60,
    });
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

  const res = await postWorkerRequest(
    worker,
    req,
    [cloned],
    options,
    'ไม่สามารถส่งไฟล์ที่เลือกชีตเข้า Web Worker ได้'
  );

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
  side: 'order' | 'payout' | 'bank',
  options?: WorkerCallOptions
): Promise<{ parsedFiles: ParsedCsv[]; merged: ParsedCsv | null }> {
  const inputs = await readFilesWithGuards(files, options);

  const worker = getWorker();
  if (!worker) {
    options?.onProgress?.({
      stage: 'parse',
      detail: `กำลังแปลงข้อมูล ${inputs.length} ไฟล์...`,
      percent: 50,
    });
    const parsedFiles = inputs.map((f) =>
      parseSpreadsheetBuffer(f.buffer, f.name, f.size, side)
    );
    assertNotAborted(options?.signal);
    options?.onProgress?.({
      stage: 'merge',
      detail: 'กำลังรวมไฟล์...',
      percent: 85,
    });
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

  const res = await postWorkerRequest(
    worker,
    req,
    transferables,
    options,
    'ไม่สามารถส่งไฟล์เข้า Web Worker ได้'
  );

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
  bankCsv: ParsedCsv | null,
  options?: WorkerCallOptions
): Promise<ReconcileResult> {
  assertNotAborted(options?.signal);
  const worker = getWorker();
  if (!worker) {
    options?.onProgress?.({
      stage: 'reconcile',
      detail: 'กำลังประมวลผลกระทบยอด...',
      percent: 50,
    });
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

  const res = await postWorkerRequest(
    worker,
    req,
    undefined,
    options,
    'ไม่สามารถส่งข้อมูลเข้า Web Worker เพื่อกระทบยอดได้'
  );

  if (res.type !== 'RECONCILE_RESULT') {
    throw new WorkerRequestError(
      'ได้รับผลลัพธ์จาก Web Worker ไม่ตรงกับขั้นตอนการกระทบยอด',
      `Expected RECONCILE_RESULT, received ${res.type}`,
      requestId
    );
  }
  return res.result;
}
