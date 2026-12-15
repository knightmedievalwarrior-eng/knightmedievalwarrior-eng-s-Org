import type {
  ColumnMapping,
  ParsedCsv,
  ReconcileResult,
  SpreadsheetScanResult,
} from '../types/reconciliation';
import {
  mergeParsedFiles,
  parseSelectedSheet,
  parseSpreadsheetBuffer,
  scanSpreadsheet,
} from '../utils/csvParser';
import { reconcileData } from '../utils/reconcileEngine';

export interface WorkerFileInput {
  name: string;
  size: number;
  buffer: ArrayBuffer;
  headerRowOverrides?: Record<string, number>;
}

export type WorkerRequest =
  | {
      type: 'SCAN_FILES';
      requestId: number;
      side: 'order' | 'payout' | 'bank';
      files: WorkerFileInput[];
    }
  | {
      type: 'PARSE_SELECTED_SHEET';
      requestId: number;
      side: 'order' | 'payout' | 'bank';
      fileName: string;
      fileSize: number;
      buffer: ArrayBuffer;
      sheetName?: string;
      headerRowIndex?: number;
    }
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

export type WorkerProgressStage = 'read' | 'parse' | 'merge' | 'reconcile';

export type WorkerResponse =
  | {
      type: 'PROGRESS';
      requestId: number;
      stage: WorkerProgressStage;
      detail?: string;
      percent?: number;
    }
  | {
      type: 'SCAN_RESULT';
      requestId: number;
      side: 'order' | 'payout' | 'bank';
      scanResults: SpreadsheetScanResult[];
    }
  | {
      type: 'PARSE_SHEET_RESULT';
      requestId: number;
      parsed: ParsedCsv;
    }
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
      detail?: string;
    };

function postProgress(
  requestId: number,
  stage: WorkerProgressStage,
  detail?: string,
  percent?: number
) {
  const progress: WorkerResponse = {
    type: 'PROGRESS',
    requestId,
    stage,
    detail,
    percent,
  };
  self.postMessage(progress);
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  const requestId =
    msg && typeof msg === 'object' && 'requestId' in msg && typeof msg.requestId === 'number'
      ? msg.requestId
      : -1;

  try {
    if (msg?.type === 'SCAN_FILES') {
      const total = Math.max(1, msg.files.length);
      const scanResults: SpreadsheetScanResult[] = [];
      for (let i = 0; i < msg.files.length; i++) {
        const f = msg.files[i];
        postProgress(
          msg.requestId,
          'parse',
          `กำลังสแกนโครงสร้างไฟล์ ${f.name} (${i + 1}/${total})`,
          Math.round(((i + 0.5) / total) * 100)
        );
        scanResults.push(
          scanSpreadsheet(f.buffer, f.name, f.size, msg.side, f.headerRowOverrides)
        );
      }
      const response: WorkerResponse = {
        type: 'SCAN_RESULT',
        requestId: msg.requestId,
        side: msg.side,
        scanResults,
      };
      self.postMessage(response);
    } else if (msg?.type === 'PARSE_SELECTED_SHEET') {
      postProgress(
        msg.requestId,
        'parse',
        `กำลังแยกแถวข้อมูลจาก ${msg.fileName}${msg.sheetName ? ` (ชีต ${msg.sheetName})` : ''}`,
        50
      );
      const parsed = parseSelectedSheet(
        msg.buffer,
        msg.fileName,
        msg.fileSize,
        msg.side,
        msg.sheetName,
        msg.headerRowIndex
      );
      const response: WorkerResponse = {
        type: 'PARSE_SHEET_RESULT',
        requestId: msg.requestId,
        parsed,
      };
      self.postMessage(response);
    } else if (msg?.type === 'PARSE_FILES') {
      const total = Math.max(1, msg.files.length);
      const parsedFiles: ParsedCsv[] = [];
      for (let i = 0; i < msg.files.length; i++) {
        const f = msg.files[i];
        postProgress(
          msg.requestId,
          'parse',
          `กำลังแปลงข้อมูล ${f.name} (${i + 1}/${total})`,
          Math.round(((i + 0.5) / total) * 70)
        );
        parsedFiles.push(parseSpreadsheetBuffer(f.buffer, f.name, f.size, msg.side));
      }
      postProgress(msg.requestId, 'merge', 'กำลังรวมไฟล์และตรวจสอบหัวตาราง', 85);
      const merged = mergeParsedFiles(parsedFiles, msg.side);
      const response: WorkerResponse = {
        type: 'PARSE_RESULT',
        requestId: msg.requestId,
        side: msg.side,
        parsedFiles,
        merged,
      };
      self.postMessage(response);
    } else if (msg?.type === 'RECONCILE') {
      const totalRows =
        msg.orderCsv.rows.length +
        msg.payoutCsv.rows.length +
        (msg.bankCsv?.rows.length ?? 0);
      postProgress(
        msg.requestId,
        'reconcile',
        `กำลังจับคู่และคำนวณ ${totalRows.toLocaleString('th-TH')} แถวใน Web Worker...`,
        35
      );
      const result = reconcileData(
        msg.orderCsv,
        msg.payoutCsv,
        msg.mapping,
        msg.toleranceSatang,
        msg.bankCsv
      );
      postProgress(
        msg.requestId,
        'reconcile',
        'จัดทำสรุปผลกระทบยอดเรียบร้อย กำลังส่งกลับหน้าจอ...',
        95
      );
      const response: WorkerResponse = {
        type: 'RECONCILE_RESULT',
        requestId: msg.requestId,
        result,
      };
      self.postMessage(response);
    } else {
      const response: WorkerResponse = {
        type: 'ERROR',
        requestId,
        message: 'คำสั่งที่ส่งไปยัง Web Worker ไม่ถูกต้อง',
        detail: `Unsupported worker message type: ${String((msg as { type?: unknown })?.type)}`,
      };
      self.postMessage(response);
    }
  } catch (err) {
    const response: WorkerResponse = {
      type: 'ERROR',
      requestId,
      message:
        err instanceof Error
          ? err.message
          : 'เกิดข้อผิดพลาดในการประมวลผลบน Worker',
      detail: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    };
    self.postMessage(response);
  }
};
