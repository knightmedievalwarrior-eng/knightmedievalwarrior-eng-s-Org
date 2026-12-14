import type {
  ColumnMapping,
  ParsedCsv,
  ReconcileResult,
} from '../types/reconciliation';
import {
  mergeParsedFiles,
  parseSpreadsheetBuffer,
} from '../utils/csvParser';
import { reconcileData } from '../utils/reconcileEngine';

export interface WorkerFileInput {
  name: string;
  size: number;
  buffer: ArrayBuffer;
}

export type WorkerRequest =
  | {
      type: 'PARSE_FILES';
      requestId: number;
      side: 'order' | 'payout' | 'bank';
      files: WorkerFileInput[];
    }
  | {
      type: 'RECONCILE';
      requestId: number;
      orderCsv: ParsedCsv;
      payoutCsv: ParsedCsv;
      bankCsv: ParsedCsv | null;
      mapping: ColumnMapping;
      toleranceSatang: number;
    };

export type WorkerResponse =
  | {
      type: 'PARSE_RESULT';
      requestId: number;
      side: 'order' | 'payout' | 'bank';
      parsedFiles: ParsedCsv[];
      merged: ParsedCsv | null;
    }
  | {
      type: 'RECONCILE_RESULT';
      requestId: number;
      result: ReconcileResult;
    }
  | {
      type: 'ERROR';
      requestId: number;
      message: string;
    };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'PARSE_FILES') {
      const parsedFiles = msg.files.map((f) =>
        parseSpreadsheetBuffer(f.buffer, f.name, f.size, msg.side)
      );
      const merged = mergeParsedFiles(parsedFiles, msg.side);
      const response: WorkerResponse = {
        type: 'PARSE_RESULT',
        requestId: msg.requestId,
        side: msg.side,
        parsedFiles,
        merged,
      };
      self.postMessage(response);
    } else if (msg.type === 'RECONCILE') {
      const result = reconcileData(
        msg.orderCsv,
        msg.payoutCsv,
        msg.mapping,
        msg.toleranceSatang,
        msg.bankCsv
      );
      const response: WorkerResponse = {
        type: 'RECONCILE_RESULT',
        requestId: msg.requestId,
        result,
      };
      self.postMessage(response);
    }
  } catch (err) {
    const response: WorkerResponse = {
      type: 'ERROR',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการประมวลผลบน Worker',
    };
    self.postMessage(response);
  }
};
