import type { ParsedCsv } from '../types/reconciliation';

export const FILE_SIZE_GUARD_LIMITS = {
  csvWarningBytes: 5 * 1024 * 1024, // 5 MB
  csvMaxBytes: 20 * 1024 * 1024, // 20 MB (~150k+ rows in benchmark)
  xlsxWarningBytes: 3 * 1024 * 1024, // 3 MB (ZIP expands 5-10x in SheetJS)
  xlsxMaxBytes: 10 * 1024 * 1024, // 10 MB
  totalSessionMaxBytes: 30 * 1024 * 1024, // 30 MB combined raw upload budget
} as const;

export const ROW_COUNT_GUARD_LIMITS = {
  warningTotalRows: 50_000, // Warn user & recommend splitting files
  indexedDbMaxTotalRows: 60_000, // Skip heavy raw-row IndexedDB save above 60k rows
  maxTotalRows: 150_000, // Block reconcile before browser OOM / tab freeze
} as const;

export interface FileInputDescriptor {
  name: string;
  size: number;
}

export interface FileSizeGuardResult {
  ok: boolean;
  warnings: string[];
  errorMessage?: string;
  recommendation?: string;
  totalCandidateBytes: number;
}

export interface DatasetScaleAssessment {
  level: 'normal' | 'warning' | 'blocked';
  totalRows: number;
  orderRows: number;
  payoutRows: number;
  bankRows: number;
  totalRawBytes: number;
  skipIndexedDbSession: boolean;
  message?: string;
  recommendation?: string;
}

export function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isExcelFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.xlsx') || lower.endsWith('.xls');
}

/**
 * Checks raw File sizes BEFORE calling file.arrayBuffer() so oversized files
 * never allocate large ArrayBuffers or freeze/crash the browser tab.
 */
export function validateFilesBeforeRead(
  incomingFiles: FileInputDescriptor[],
  existingSessionFiles: FileInputDescriptor[] = []
): FileSizeGuardResult {
  const warnings: string[] = [];
  const existingBytes = existingSessionFiles.reduce((sum, f) => sum + (f.size || 0), 0);
  const incomingBytes = incomingFiles.reduce((sum, f) => sum + (f.size || 0), 0);
  const totalCandidateBytes = existingBytes + incomingBytes;

  for (const file of incomingFiles) {
    const isExcel = isExcelFileName(file.name);
    const maxBytes = isExcel
      ? FILE_SIZE_GUARD_LIMITS.xlsxMaxBytes
      : FILE_SIZE_GUARD_LIMITS.csvMaxBytes;
    const warnBytes = isExcel
      ? FILE_SIZE_GUARD_LIMITS.xlsxWarningBytes
      : FILE_SIZE_GUARD_LIMITS.csvWarningBytes;

    if (file.size > maxBytes) {
      const limitMb = Math.round(maxBytes / (1024 * 1024));
      return {
        ok: false,
        warnings,
        totalCandidateBytes,
        errorMessage: `ไฟล์ "${file.name}" มีขนาด ${formatBytesMb(file.size)} เกินขีดจำกัดที่ปลอดภัย (${limitMb} MB สำหรับ ${isExcel ? 'Excel .xlsx/.xls' : 'CSV'}) จึงหยุดก่อนอ่านไฟล์ทั้งหมดเข้าหน่วยความจำ`,
        recommendation:
          'แนะนำให้แบ่งไฟล์ตามสัปดาห์ เดือน หรือแยกตามแพลตฟอร์ม (ไม่เกิน ~25,000–50,000 แถวต่อครั้ง หรือแปลง Excel เป็น CSV ก่อนนำเข้า)',
      };
    }

    if (file.size > warnBytes) {
      warnings.push(
        `ไฟล์ "${file.name}" มีขนาด ${formatBytesMb(file.size)} อาจใช้หน่วยความจำและเวลาประมวลผลสูงในเบราว์เซอร์`
      );
    }
  }

  if (totalCandidateBytes > FILE_SIZE_GUARD_LIMITS.totalSessionMaxBytes) {
    const totalLimitMb = Math.round(
      FILE_SIZE_GUARD_LIMITS.totalSessionMaxBytes / (1024 * 1024)
    );
    return {
      ok: false,
      warnings,
      totalCandidateBytes,
      errorMessage: `ขนาดไฟล์รวมทั้งหมด (${formatBytesMb(totalCandidateBytes)}) เกินขีดจำกัดรวม ${totalLimitMb} MB ที่ปลอดภัยต่อแท็บเบราว์เซอร์`,
      recommendation:
        'แนะนำให้กด "ล้าง Session ปัจจุบัน" แล้วแบ่งนำเข้าทีละช่วงเวลาหรือทีละแพลตฟอร์ม',
    };
  }

  return {
    ok: true,
    warnings,
    totalCandidateBytes,
  };
}

/**
 * Evaluates parsed row counts across all sides before running heavy reconcile
 * or serializing large raw row arrays into IndexedDB.
 */
export function assessDatasetScale(
  orderFiles: ParsedCsv[],
  payoutFiles: ParsedCsv[],
  bankFiles: ParsedCsv[]
): DatasetScaleAssessment {
  const sumRows = (files: ParsedCsv[]) =>
    files.reduce((sum, f) => sum + (f.fatalError ? 0 : f.rows.length), 0);
  const sumBytes = (files: ParsedCsv[]) =>
    files.reduce((sum, f) => sum + (f.fileSize || 0), 0);

  const orderRows = sumRows(orderFiles);
  const payoutRows = sumRows(payoutFiles);
  const bankRows = sumRows(bankFiles);
  const totalRows = orderRows + payoutRows + bankRows;
  const totalRawBytes = sumBytes(orderFiles) + sumBytes(payoutFiles) + sumBytes(bankFiles);
  const skipIndexedDbSession = totalRows > ROW_COUNT_GUARD_LIMITS.indexedDbMaxTotalRows;

  if (totalRows > ROW_COUNT_GUARD_LIMITS.maxTotalRows) {
    return {
      level: 'blocked',
      totalRows,
      orderRows,
      payoutRows,
      bankRows,
      totalRawBytes,
      skipIndexedDbSession: true,
      message: `จำนวนข้อมูลรวม ${totalRows.toLocaleString('th-TH')} แถว (Order ${orderRows.toLocaleString('th-TH')} / Payout ${payoutRows.toLocaleString('th-TH')}) เกินเกณฑ์ปลอดภัย ${ROW_COUNT_GUARD_LIMITS.maxTotalRows.toLocaleString('th-TH')} แถว จากผลการทดสอบชุดใหญ่ที่ระดับ 100k–200k แถวต่อฝั่งอาจใช้หน่วยความจำเบราว์เซอร์เกินขีดจำกัดจนแท็บค้างหรือปิดตัวเอง`,
      recommendation:
        'กรุณาแบ่งไฟล์เป็นชุดย่อย (แนะนำไม่เกิน 50,000 แถวรวม หรือแยกเป็นรายสัปดาห์/รายแพลตฟอร์ม) แล้วประมวลผลทีละชุด',
    };
  }

  if (totalRows > ROW_COUNT_GUARD_LIMITS.warningTotalRows) {
    return {
      level: 'warning',
      totalRows,
      orderRows,
      payoutRows,
      bankRows,
      totalRawBytes,
      skipIndexedDbSession,
      message: `ชุดข้อมูลมี ${totalRows.toLocaleString('th-TH')} แถว (เกินเกณฑ์แนะนำ ${ROW_COUNT_GUARD_LIMITS.warningTotalRows.toLocaleString('th-TH')} แถว) ระบบจะข้ามการบันทึกข้อมูลแถวดิบลง IndexedDB อัตโนมัติเพื่อลดโอกาสหน่วยความจำเต็ม/ค้าง — คุณยังสามารถกระทบยอดและ Export CSV/ZIP ได้ตามปกติ`,
      recommendation:
        'หากเบราว์เซอร์ทำงานช้า แนะนำให้แบ่งไฟล์เป็นรายสัปดาห์หรือรายแพลตฟอร์ม',
    };
  }

  return {
    level: 'normal',
    totalRows,
    orderRows,
    payoutRows,
    bankRows,
    totalRawBytes,
    skipIndexedDbSession: false,
  };
}
