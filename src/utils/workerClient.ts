import type {
  ColumnMapping,
  ParsedCsv,
  ReconcileResult,
} from '../types/reconciliation';
import type {
  WorkerFileInput,
  WorkerRequest,
  WorkerResponse,
} from '../workers/reconcile.worker';
import {
  mergeParsedFiles,
  parseSpreadsheetBuffer,
} from './csvParser';
import { reconcileData } from './reconcileEngine';

let workerInstance: Worker | null = null;
let nextRequestId = 1;

const pendingRequests = new Map<
  number,
  {
    resolve: (value: WorkerResponse) => void;
    reject: (reason?: unknown) => void;
  }
>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!workerInstance) {
    try {
      workerInstance = new Worker(
        new URL('../workers/reconcile.worker.ts', import.meta.url),
        { type: 'module' }
      );
      workerInstance.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const res = event.data;
        const pending = pendingRequests.get(res.requestId);
        if (!pending) return;
        pendingRequests.delete(res.requestId);
        if (res.type === 'ERROR') {
          pending.reject(new Error(res.message));
        } else {
          pending.resolve(res);
        }
      };
      workerInstance.onerror = (err) => {
        for (const [id, p] of pendingRequests.entries()) {
          p.reject(err);
          pendingRequests.delete(id);
        }
        workerInstance = null;
      };
    } catch {
      return null;
    }
  }
  return workerInstance;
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
    worker.postMessage(req, transferables);
  });

  if (res.type !== 'PARSE_RESULT') {
    throw new Error('Unexpected worker response for PARSE_FILES');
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
    worker.postMessage(req);
  });

  if (res.type !== 'RECONCILE_RESULT') {
    throw new Error('Unexpected worker response for RECONCILE');
  }
  return res.result;
}
