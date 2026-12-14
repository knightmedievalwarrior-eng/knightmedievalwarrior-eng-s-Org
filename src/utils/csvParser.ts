import * as XLSX from 'xlsx';
import type {
  CsvEncodingLabel,
  CsvRow,
  ParsedCsv,
  ReconciledRecord,
  RowWarning,
  SchemaMergeReport,
  SchemaMergeRule,
  SettlementGroup,
  SheetCandidate,
  SourceFileMeta,
  SpreadsheetScanResult,
} from '../types/reconciliation';

const DELIMITERS = [',', ';', '\t'] as const;

const SCAN_KEY_PATTERNS: Record<'order' | 'payout' | 'bank', RegExp[]> = {
  order: [
    /^order[\s_-]*id$/i,
    /^order[\s_-]*sn$/i,
    /^ordersn$/i,
    /หมายเลขคำสั่งซื้อ/i,
    /รหัสคำสั่งซื้อ/i,
    /เลขที่คำสั่งซื้อ/i,
    /order[\s_-]*(no|number)/i,
    /reference[\s_-]*id/i,
    /\border\b.*\bid\b/i,
  ],
  payout: [
    /^order[\s_-]*id$/i,
    /^order\/adjustment[\s_-]*id$/i,
    /^order[\s_-]*sn$/i,
    /^ordersn$/i,
    /หมายเลขคำสั่งซื้อ/i,
    /รหัสอ้างอิง/i,
    /order[\s_-]*(no|number)/i,
    /reference[\s_-]*id/i,
    /settlement[\s_-]*id/i,
  ],
  bank: [
    /reference.*description/i,
    /^reference$/i,
    /^ref$/i,
    /description|details|รายละเอียด/i,
    /เลขที่อ้างอิง/i,
  ],
};

const SCAN_AMOUNT_PATTERNS: Record<'order' | 'payout' | 'bank', RegExp[]> = {
  order: [
    /total[\s_-]*amount/i,
    /order[\s_-]*(total|amount)/i,
    /grand[\s_-]*total/i,
    /buyer[\s_-]*paid/i,
    /paid[\s_-]*price/i,
    /expected[\s_-]*payout/i,
    /ยอดรวมคำสั่งซื้อ/i,
    /จำนวนเงินทั้งหมด/i,
    /ยอดชำระ/i,
    /^amount$/i,
  ],
  payout: [
    /total[\s_-]*released[\s_-]*amount/i,
    /total[\s_-]*settlement[\s_-]*amount/i,
    /payout[\s_-]*amount/i,
    /released[\s_-]*amount/i,
    /net[\s_-]*payout/i,
    /settlement[\s_-]*amount/i,
    /ยอดเงินที่โอน/i,
    /ยอดโอนจริง/i,
    /^amount$/i,
    /จำนวนเงิน/i,
  ],
  bank: [
    /credit[\s_-]*amount/i,
    /^credit$/i,
    /^deposit$/i,
    /ยอดเงินเข้า/i,
    /เงินเข้า/i,
    /^amount$/i,
    /จำนวนเงิน/i,
  ],
};

const SCAN_EXTRA_HEADER_PATTERNS: RegExp[] = [
  /date|time|วันที่/i,
  /status|type|note|remark|สถานะ|หมายเหตุ/i,
  /settlement|statement|batch|ชุดโอน/i,
  /fee|commission|discount|refund|shipping|tax|ค่าธรรมเนียม|ส่วนลด|คืนเงิน/i,
  /sku|product|seller|platform/i,
];

function detectDelimiter(sample: string): string {
  let inQuotes = false;
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };

  for (let i = 0; i < sample.length; i++) {
    const ch = sample[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === '\n' || ch === '\r') break;
      if (ch === ',' || ch === ';' || ch === '\t') {
        counts[ch] += 1;
      }
    }
  }

  let best = ',';
  let max = -1;
  for (const delim of DELIMITERS) {
    if (counts[delim] > max) {
      max = counts[delim];
      best = delim;
    }
  }
  return best;
}

function parseRawCsvGrid(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(currentField);
        currentField = '';
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') {
          i += 1;
        }
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else if (ch === '\n') {
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows.filter((row) => row.some((cell) => cell.trim() !== ''));
}

function normalizeHeadersWithDuplicates(rawHeaders: string[]): {
  headers: string[];
  duplicates: Array<{ header: string; count: number }>;
} {
  const rawTrimmed = rawHeaders.map((h, idx) => String(h ?? '').trim() || `Column_${idx + 1}`);
  const totals = new Map<string, number>();
  for (const label of rawTrimmed) {
    totals.set(label, (totals.get(label) ?? 0) + 1);
  }

  const duplicates: Array<{ header: string; count: number }> = [];
  for (const [label, count] of totals.entries()) {
    if (count > 1) {
      duplicates.push({ header: label, count });
    }
  }

  const seen = new Map<string, number>();
  const headers = rawTrimmed.map((trimmed) => {
    const count = seen.get(trimmed) ?? 0;
    seen.set(trimmed, count + 1);
    return count === 0 ? trimmed : `${trimmed} (${count + 1})`;
  });

  return { headers, duplicates };
}

function countSemanticHeaderHits(
  row: string[],
  side: 'order' | 'payout' | 'bank'
): { nonEmpty: number; keywordHits: number; specificHits: number } {
  const nonEmptyCells = row.map((c) => String(c ?? '').trim()).filter((c) => c !== '');
  const sidePatterns = [...SCAN_KEY_PATTERNS[side], ...SCAN_AMOUNT_PATTERNS[side]];
  const allPatterns = [...sidePatterns, ...SCAN_EXTRA_HEADER_PATTERNS];

  let keywordHits = 0;
  let specificHits = 0;
  for (const cell of nonEmptyCells) {
    // Pure numbers are data values, not headers
    if (/^[+-]?[\d,.]+%?$/.test(cell)) continue;
    if (sidePatterns.some((re) => re.test(cell))) {
      specificHits += 1;
      keywordHits += 1;
    } else if (allPatterns.some((re) => re.test(cell))) {
      keywordHits += 1;
    }
  }
  return { nonEmpty: nonEmptyCells.length, keywordHits, specificHits };
}

export function detectHeaderRowIndex(
  grid: string[][],
  side: 'order' | 'payout' | 'bank'
): number {
  if (grid.length <= 1) return 0;

  const maxCheck = Math.min(grid.length - 1, 9);
  const row0Stats = countSemanticHeaderHits(grid[0], side);

  // Fast path: standard tables start on row 0 with >= 2 columns unless a later banner-skipped row clearly wins
  let bestIdx = 0;
  let bestScore =
    (row0Stats.nonEmpty >= 2 ? 20 : -50) +
    row0Stats.specificHits * 15 +
    row0Stats.keywordHits * 6 +
    Math.min(row0Stats.nonEmpty, 20);

  for (let r = 1; r <= maxCheck; r++) {
    const stats = countSemanticHeaderHits(grid[r], side);
    if (stats.nonEmpty < 2) continue;

    // Require strong semantic signal to jump past row 0 when row 0 already has >= 2 columns
    if (row0Stats.nonEmpty >= 2) {
      const clearlyBetterKeywords =
        stats.keywordHits > row0Stats.keywordHits &&
        (stats.specificHits >= 2 || (row0Stats.keywordHits === 0 && stats.keywordHits >= 2));
      if (!clearlyBetterKeywords) continue;
    }

    const score =
      20 + stats.specificHits * 15 + stats.keywordHits * 6 + Math.min(stats.nonEmpty, 20);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }

  return bestIdx;
}

function findMatchingHeader(headers: string[], patterns: RegExp[]): string | undefined {
  for (const re of patterns) {
    const found = headers.find((h) => re.test(h.trim()));
    if (found) return found;
  }
  return undefined;
}

function buildSheetCandidate(
  sheetName: string,
  grid: string[][],
  side: 'order' | 'payout' | 'bank',
  forcedHeaderRowIndex?: number
): { candidate: SheetCandidate; score: number } {
  const nonEmptyRows = grid.length;
  if (nonEmptyRows === 0) {
    return {
      candidate: {
        sheetName,
        nonEmptyRows: 0,
        columnCount: 0,
        headerRowIndex: 0,
        headers: [],
        sampleRows: [],
        warnings: [`ชีต "${sheetName}" ว่างเปล่า ไม่มีแถวข้อมูล`],
      },
      score: -1000,
    };
  }

  const headerRowIndex =
    typeof forcedHeaderRowIndex === 'number' &&
    forcedHeaderRowIndex >= 0 &&
    forcedHeaderRowIndex < nonEmptyRows
      ? forcedHeaderRowIndex
      : detectHeaderRowIndex(grid, side);

  const rawHeaders = grid[headerRowIndex] ?? [];
  const { headers, duplicates } = normalizeHeadersWithDuplicates(rawHeaders);
  const columnCount = headers.length;
  const dataRows = grid.slice(headerRowIndex + 1);
  const sampleRows = dataRows
    .slice(0, 8)
    .map((r) => headers.map((_, idx) => String(r[idx] ?? '').trim()));

  const warnings: string[] = [];
  if (duplicates.length > 0) {
    const dupDesc = duplicates
      .map((d) => `"${d.header}" (${d.count} ครั้ง)`)
      .join(', ');
    warnings.push(
      `พบหัวตารางซ้ำ: ${dupDesc} ระบบจะเปลี่ยนชื่อคอลัมน์ซ้ำอัตโนมัติ (เช่น Col (2))`
    );
  }

  if (columnCount < 2) {
    warnings.push(
      `พบหัวตารางเพียง ${columnCount} คอลัมน์ (อาจไม่ใช่ตารางข้อมูลหลักหรือตัวคั่นไม่ตรง)`
    );
  }
  if (dataRows.length === 0) {
    warnings.push('พบเฉพาะแถวหัวตาราง แต่ไม่มีแถวข้อมูลรายการ');
  }

  const keyCandidate = findMatchingHeader(headers, SCAN_KEY_PATTERNS[side]);
  let amountCandidate = findMatchingHeader(headers, SCAN_AMOUNT_PATTERNS[side]);

  const examinedRows = dataRows.slice(0, 5000);
  if (!amountCandidate && examinedRows.length > 0 && columnCount > 1) {
    // Fallback heuristic: first non-key column with at least 1 numeric money cell
    amountCandidate = headers.find((h, idx) => {
      if (h === keyCandidate) return false;
      return examinedRows.some((r) => parseMoneyToSatang(String(r[idx] ?? '')).satang !== null);
    });
  }

  let amountParseRate: number | undefined;
  if (amountCandidate && examinedRows.length > 0) {
    const amountColIdx = headers.indexOf(amountCandidate);
    if (amountColIdx !== -1) {
      let parsedOk = 0;
      for (const r of examinedRows) {
        const val = String(r[amountColIdx] ?? '');
        if (parseMoneyToSatang(val).satang !== null) {
          parsedOk += 1;
        }
      }
      amountParseRate = Math.round((parsedOk / examinedRows.length) * 10000) / 10000;
      if (amountParseRate < 0.7) {
        warnings.push(
          `คอลัมน์ยอดเงิน "${amountCandidate}" แปลงเป็นตัวเลขได้เพียง ${Math.round(amountParseRate * 100)}% (${parsedOk}/${examinedRows.length} แถว)`
        );
      }
    }
  } else if (dataRows.length > 0) {
    amountParseRate = 0;
    warnings.push('ไม่พบคอลัมน์ยอดเงินที่รู้จักชัดเจนในชีตนี้');
  }

  if (!keyCandidate && columnCount >= 2) {
    warnings.push('ไม่พบคอลัมน์รหัสอ้างอิงมาตรฐาน (เช่น Order ID / Reference)');
  }

  if (/^(summary|overview|lookup|ref|meta|config|cover|index|ปก|สรุป)/i.test(sheetName.trim())) {
    warnings.push(`ชื่อชีต "${sheetName}" มีลักษณะเป็นชีตสรุปหรือชีตอ้างอิง โปรดตรวจสอบก่อนยืนยัน`);
  }

  // Ranking score solely used for UI default recommendation (never bypasses user confirmation unless recipe confirms)
  let score = 0;
  if (columnCount < 2 || dataRows.length === 0) {
    score -= 200;
  } else {
    score += 20;
    if (keyCandidate) score += 30;
    if (amountCandidate) score += 30;
    score += Math.round((amountParseRate ?? 0) * 25);
    score += Math.min(20, Math.round(Math.log10(Math.max(1, dataRows.length)) * 10));
    if (/^(data|orders?|payouts?|transactions?|statements?|detail|รายการ|ยอดโอน|settlement)/i.test(sheetName.trim())) {
      score += 15;
    }
    if (/^(summary|overview|lookup|ref|meta|config|cover|index|ปก|สรุป)/i.test(sheetName.trim())) {
      score -= 40;
    }
  }

  return {
    candidate: {
      sheetName,
      nonEmptyRows,
      columnCount,
      headerRowIndex,
      headers,
      sampleRows,
      keyCandidate,
      amountCandidate,
      amountParseRate,
      warnings,
    },
    score,
  };
}

function buildParsedFromGrid(
  grid: string[][],
  fileName: string,
  fileSize: number,
  delimiter: string,
  side: 'order' | 'payout' | 'bank',
  format: 'csv' | 'xlsx',
  sheetName?: string,
  forcedHeaderRowIndex?: number,
  encoding?: CsvEncodingLabel
): ParsedCsv {
  if (grid.length === 0) {
    return {
      fileName,
      fileSize,
      delimiter,
      encoding,
      headers: [],
      rows: [],
      parseWarnings: [],
      format,
      sheetName,
      fatalError: 'ไม่พบข้อมูลตารางในไฟล์',
    };
  }

  const headerRowIndex =
    typeof forcedHeaderRowIndex === 'number' &&
    forcedHeaderRowIndex >= 0 &&
    forcedHeaderRowIndex < grid.length
      ? forcedHeaderRowIndex
      : detectHeaderRowIndex(grid, side);

  const rawHeaders = grid[headerRowIndex];
  const { headers, duplicates } = normalizeHeadersWithDuplicates(rawHeaders);

  if (headers.length < 2) {
    return {
      fileName,
      fileSize,
      delimiter,
      encoding,
      headers,
      rows: [],
      parseWarnings: [],
      format,
      sheetName,
      headerRowIndex,
      fatalError: `พบหัวตารางเพียง ${headers.length} คอลัมน์ ตรวจสอบว่าไฟล์ใช้ตัวคั่นมาตรฐาน หรือหัวตารางไม่ครบ`,
    };
  }

  if (headerRowIndex >= grid.length - 1) {
    return {
      fileName,
      fileSize,
      delimiter,
      encoding,
      headers,
      rows: [],
      parseWarnings: [],
      format,
      sheetName,
      headerRowIndex,
      fatalError: 'พบเฉพาะแถวหัวตาราง แต่ไม่มีแถวข้อมูลรายการ',
    };
  }

  const parseWarnings: RowWarning[] = [];
  if (duplicates.length > 0) {
    const dupDesc = duplicates
      .map((d) => `"${d.header}" (${d.count} ครั้ง)`)
      .join(', ');
    parseWarnings.push({
      side,
      rowNumber: headerRowIndex + 1,
      sourceFile: fileName,
      type: 'header_mismatch',
      message: `${fileName}${sheetName ? ` [ชีต ${sheetName}]` : ''} พบหัวตารางซ้ำ: ${dupDesc} ระบบเปลี่ยนชื่อคอลัมน์ซ้ำอัตโนมัติ`,
    });
  }

  const rows: CsvRow[] = [];

  for (let i = headerRowIndex + 1; i < grid.length; i++) {
    const rawRow = grid[i];
    const rowNumber = i + 1;

    if (rawRow.length !== headers.length) {
      parseWarnings.push({
        side,
        rowNumber,
        sourceFile: fileName,
        type: 'column_mismatch',
        message: `${fileName} แถวที่ ${rowNumber} มี ${rawRow.length} คอลัมน์ (หัวตารางมี ${headers.length} คอลัมน์)`,
      });
    }

    const record: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      record[headers[c]] = String(rawRow[c] ?? '').trim();
    }

    rows.push({
      rowNumber,
      sourceFile: fileName,
      sheetName,
      originalRowNumber: rowNumber,
      data: record,
    });
  }

  const meta: SourceFileMeta = {
    fileName,
    fileSize,
    format,
    sheetName,
    rowCount: rows.length,
    headers,
  };

  return {
    fileName,
    fileSize,
    delimiter,
    encoding,
    headers,
    rows,
    parseWarnings,
    format,
    sheetName,
    headerRowIndex,
    sourceFiles: [meta],
  };
}

export function parseCsvText(
  rawText: string,
  fileName: string,
  fileSize: number,
  side: 'order' | 'payout' | 'bank',
  headerRowIndex?: number,
  encoding?: CsvEncodingLabel
): ParsedCsv {
  if (rawText.includes('\u0000') || rawText.startsWith('PK\u0003\u0004')) {
    return {
      fileName,
      fileSize,
      delimiter: ',',
      encoding,
      headers: [],
      rows: [],
      parseWarnings: [],
      format: 'csv',
      fatalError:
        'ไฟล์นี้เป็นข้อมูลไบนารีที่ไม่ตรงกับนามสกุล .csv กรุณาตรวจสอบไฟล์หรืออัปโหลดเป็น .xlsx/.csv มาตรฐาน',
    };
  }

  const hadBom = rawText.startsWith('\uFEFF');
  const cleanText = rawText.replace(/^\uFEFF/, '');
  if (!cleanText.trim()) {
    return {
      fileName,
      fileSize,
      delimiter: ',',
      encoding: encoding ?? (hadBom ? 'utf-8-bom' : 'utf-8'),
      headers: [],
      rows: [],
      parseWarnings: [],
      format: 'csv',
      fatalError: 'ไฟล์ว่างเปล่า ไม่มีข้อมูลสำหรับประมวลผล',
    };
  }

  const delimiter = detectDelimiter(cleanText);
  const grid = parseRawCsvGrid(cleanText, delimiter);
  return buildParsedFromGrid(
    grid,
    fileName,
    fileSize,
    delimiter,
    side,
    'csv',
    undefined,
    headerRowIndex,
    encoding ?? (hadBom ? 'utf-8-bom' : 'utf-8')
  );
}

export function decodeCsvBuffer(buffer: ArrayBuffer): {
  text: string;
  encoding: CsvEncodingLabel;
} {
  const bytes = new Uint8Array(buffer);
  const hasUtf8Bom =
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf;
  const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  // Fallback to Thai Windows-874 if UTF-8 decoding produces replacement chars
  if (utf8Text.includes('\uFFFD')) {
    try {
      const tisText = new TextDecoder('windows-874', { fatal: false }).decode(bytes);
      if (!tisText.includes('\uFFFD')) {
        return { text: tisText, encoding: 'windows-874' };
      }
    } catch {
      // Ignore if environment lacks windows-874 decoder
    }
  }
  return {
    text: utf8Text,
    encoding: hasUtf8Bom || utf8Text.startsWith('\uFEFF') ? 'utf-8-bom' : 'utf-8',
  };
}

function readNormalizedXlsxSheetGrid(sheet: XLSX.WorkSheet): string[][] {
  const rawGrid = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
  });
  return rawGrid
    .map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? '').trim()) : []))
    .filter((row) => row.some((c) => c !== ''));
}

export function scanSpreadsheet(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  side: 'order' | 'payout' | 'bank',
  headerRowOverrides?: Record<string, number>
): SpreadsheetScanResult {
  const lower = fileName.toLowerCase();
  const isExcel = lower.endsWith('.xlsx') || lower.endsWith('.xls');

  if (!isExcel) {
    const { text, encoding } = decodeCsvBuffer(buffer);
    if (text.includes('\u0000') || text.startsWith('PK\u0003\u0004')) {
      return {
        fileName,
        fileSize,
        side,
        format: 'csv',
        delimiter: ',',
        encoding,
        candidates: [],
        fatalError:
          'ไฟล์นี้เป็นข้อมูลไบนารีที่ไม่ตรงกับนามสกุล .csv กรุณาตรวจสอบไฟล์หรืออัปโหลดเป็น .xlsx/.csv มาตรฐาน',
      };
    }

    const cleanText = text.replace(/^\uFEFF/, '');
    if (!cleanText.trim()) {
      return {
        fileName,
        fileSize,
        side,
        format: 'csv',
        delimiter: ',',
        encoding,
        candidates: [],
        fatalError: 'ไฟล์ว่างเปล่า ไม่มีข้อมูลสำหรับประมวลผล',
      };
    }

    const delimiter = detectDelimiter(cleanText);
    const grid = parseRawCsvGrid(cleanText, delimiter);
    const { candidate } = buildSheetCandidate(
      'CSV',
      grid,
      side,
      headerRowOverrides?.['CSV']
    );

    return {
      fileName,
      fileSize,
      side,
      format: 'csv',
      delimiter,
      encoding,
      candidates: [candidate],
      recommendedSheetName: candidate.sheetName,
    };
  }

  try {
    const workbook = XLSX.read(buffer, {
      type: 'array',
      cellDates: false,
      raw: false,
    });

    if (!workbook.SheetNames.length) {
      return {
        fileName,
        fileSize,
        side,
        format: 'xlsx',
        delimiter: ',',
        candidates: [],
        fatalError: 'ไม่พบชีตข้อมูลในไฟล์ Excel',
      };
    }

    const candidates: SheetCandidate[] = [];
    let bestSheetName = workbook.SheetNames[0];
    let bestScore = -Infinity;

    for (const sName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sName];
      const normalizedGrid = readNormalizedXlsxSheetGrid(sheet);
      const { candidate, score } = buildSheetCandidate(
        sName,
        normalizedGrid,
        side,
        headerRowOverrides?.[sName]
      );
      candidates.push(candidate);
      if (score > bestScore) {
        bestScore = score;
        bestSheetName = sName;
      }
    }

    const allEmpty = candidates.every((c) => c.nonEmptyRows === 0);
    if (allEmpty) {
      return {
        fileName,
        fileSize,
        side,
        format: 'xlsx',
        delimiter: ',',
        candidates,
        recommendedSheetName: bestSheetName,
        fatalError: 'ทุกชีตในไฟล์ Excel ว่างเปล่า ไม่มีข้อมูลสำหรับประมวลผล',
      };
    }

    return {
      fileName,
      fileSize,
      side,
      format: 'xlsx',
      delimiter: ',',
      candidates,
      recommendedSheetName: bestSheetName,
    };
  } catch {
    return {
      fileName,
      fileSize,
      side,
      format: 'xlsx',
      delimiter: ',',
      candidates: [],
      fatalError:
        'ไม่สามารถอ่านไฟล์ Excel (.xlsx/.xls) ได้ กรุณาตรวจสอบว่าไฟล์ไม่เสียหรือไม่ได้ตั้งรหัสผ่าน',
    };
  }
}

export function parseSelectedSheet(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  side: 'order' | 'payout' | 'bank',
  sheetName?: string,
  headerRowIndex?: number
): ParsedCsv {
  const lower = fileName.toLowerCase();
  const isExcel = lower.endsWith('.xlsx') || lower.endsWith('.xls');

  if (!isExcel) {
    const { text, encoding } = decodeCsvBuffer(buffer);
    return parseCsvText(text, fileName, fileSize, side, headerRowIndex, encoding);
  }

  try {
    const workbook = XLSX.read(buffer, {
      type: 'array',
      cellDates: false,
      raw: false,
    });

    if (!workbook.SheetNames.length) {
      return {
        fileName,
        fileSize,
        delimiter: ',',
        headers: [],
        rows: [],
        parseWarnings: [],
        format: 'xlsx',
        fatalError: 'ไม่พบชีตข้อมูลในไฟล์ Excel',
      };
    }

    const targetSheetName = sheetName ?? workbook.SheetNames[0];
    if (!workbook.SheetNames.includes(targetSheetName)) {
      return {
        fileName,
        fileSize,
        delimiter: ',',
        headers: [],
        rows: [],
        parseWarnings: [],
        format: 'xlsx',
        sheetName: targetSheetName,
        fatalError: `ไม่พบชีต "${targetSheetName}" ในไฟล์ Excel`,
      };
    }

    const sheet = workbook.Sheets[targetSheetName];
    const normalizedGrid = readNormalizedXlsxSheetGrid(sheet);

    if (normalizedGrid.length === 0) {
      return {
        fileName,
        fileSize,
        delimiter: ',',
        headers: [],
        rows: [],
        parseWarnings: [],
        format: 'xlsx',
        sheetName: targetSheetName,
        fatalError: `ชีต "${targetSheetName}" ในไฟล์ Excel ว่างเปล่า ไม่มีข้อมูลสำหรับประมวลผล`,
      };
    }

    return buildParsedFromGrid(
      normalizedGrid,
      fileName,
      fileSize,
      ',',
      side,
      'xlsx',
      targetSheetName,
      headerRowIndex
    );
  } catch {
    return {
      fileName,
      fileSize,
      delimiter: ',',
      headers: [],
      rows: [],
      parseWarnings: [],
      format: 'xlsx',
      fatalError:
        'ไม่สามารถอ่านไฟล์ Excel (.xlsx/.xls) ได้ กรุณาตรวจสอบว่าไฟล์ไม่เสียหรือไม่ได้ตั้งรหัสผ่าน',
    };
  }
}

export function parseSpreadsheetBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  side: 'order' | 'payout' | 'bank'
): ParsedCsv {
  const lower = fileName.toLowerCase();
  const isExcel = lower.endsWith('.xlsx') || lower.endsWith('.xls');

  if (!isExcel) {
    const { text, encoding } = decodeCsvBuffer(buffer);
    return parseCsvText(text, fileName, fileSize, side, undefined, encoding);
  }

  const scan = scanSpreadsheet(buffer, fileName, fileSize, side);
  if (scan.fatalError) {
    return {
      fileName,
      fileSize,
      delimiter: ',',
      headers: [],
      rows: [],
      parseWarnings: [],
      format: 'xlsx',
      sheetName: scan.recommendedSheetName,
      fatalError: scan.fatalError,
    };
  }

  const chosenName = scan.recommendedSheetName ?? scan.candidates[0]?.sheetName;
  const chosenCandidate = scan.candidates.find((c) => c.sheetName === chosenName);
  return parseSelectedSheet(
    buffer,
    fileName,
    fileSize,
    side,
    chosenName,
    chosenCandidate?.headerRowIndex
  );
}

export async function parseCsvFile(
  file: File,
  side: 'order' | 'payout' | 'bank'
): Promise<ParsedCsv> {
  try {
    const buffer = await file.arrayBuffer();
    return parseSpreadsheetBuffer(buffer, file.name, file.size, side);
  } catch {
    return {
      fileName: file.name,
      fileSize: file.size,
      delimiter: ',',
      headers: [],
      rows: [],
      parseWarnings: [],
      fatalError: 'ไม่สามารถอ่านไฟล์ได้ กรุณาตรวจสอบสิทธิ์ไฟล์หรือลองใหม่อีกครั้ง',
    };
  }
}

// Semantic alias groups for explainable multi-file schema merging
const MERGE_ALIAS_GROUPS: Record<'order' | 'payout' | 'bank', string[][]> = {
  order: [
    [
      'order id',
      'order_id',
      'order sn',
      'ordersn',
      'order number',
      'order no',
      'order no.',
      'reference id',
      'หมายเลขคำสั่งซื้อ',
      'รหัสคำสั่งซื้อ',
      'เลขออเดอร์',
      'เลขที่คำสั่งซื้อ',
    ],
    [
      'total amount',
      'order total amount',
      'order amount',
      'grand total',
      'buyer paid',
      'paid price',
      'expected payout amount',
      'expected payout',
      'ยอดรวมคำสั่งซื้อ',
      'จำนวนเงินทั้งหมด',
      'ยอดชำระ',
    ],
    [
      'order creation date',
      'created time',
      'create time',
      'order date',
      'paid time',
      'วันที่สร้างคำสั่งซื้อ',
      'วันที่สั่งซื้อ',
    ],
    ['order status', 'status', 'สถานะคำสั่งซื้อ', 'สถานะ'],
  ],
  payout: [
    [
      'order id',
      'order_id',
      'order/adjustment id',
      'order sn',
      'order no.',
      'order number',
      'reference id',
      'หมายเลขคำสั่งซื้อ',
      'รหัสอ้างอิง',
    ],
    [
      'total released amount',
      'total settlement amount',
      'payout amount',
      'released amount',
      'net payout',
      'settlement amount',
      'amount',
      'ยอดเงินที่โอน',
      'ยอดโอนจริง',
      'จำนวนเงิน',
    ],
    [
      'settlement id',
      'statement number',
      'payout id',
      'batch id',
      'รหัสชุดโอน',
    ],
    [
      'payout completed date',
      'settlement time',
      'transaction date',
      'payout date',
      'release date',
      'วันที่โอน',
    ],
    ['transaction type', 'fee name', 'type', 'note', 'remark', 'หมายเหตุ'],
  ],
  bank: [
    ['transaction date', 'date', 'posting date', 'วันที่ทำรายการ', 'วันที่'],
    ['credit amount', 'credit', 'deposit', 'amount', 'ยอดเงินเข้า', 'จำนวนเงิน'],
    ['reference / description', 'reference', 'description', 'details', 'รายละเอียด'],
  ],
};

function findSemanticGroupIndex(
  header: string,
  groups: string[][]
): number {
  const lower = header.toLowerCase().trim();
  for (let i = 0; i < groups.length; i++) {
    if (groups[i].some((alias) => lower === alias || lower.includes(alias))) {
      return i;
    }
  }
  return -1;
}

/**
 * Merges multiple CSV/XLSX ParsedCsv payloads on the same side (`order`, `payout`, or `bank`)
 * with full provenance & an explainable SchemaMergeReport detailing how differing schemas were unified.
 */
export function mergeParsedFiles(
  files: ParsedCsv[],
  side: 'order' | 'payout' | 'bank'
): ParsedCsv | null {
  if (files.length === 0) return null;

  const validFiles = files.filter((f) => !f.fatalError && f.rows.length > 0);
  const erroredFiles = files.filter((f) => Boolean(f.fatalError));

  if (validFiles.length === 0) {
    // Return first errored file with combined summary
    const firstErr = erroredFiles[0] ?? files[0];
    return {
      ...firstErr,
      sourceFiles: files.map((f) => ({
        fileName: f.fileName,
        fileSize: f.fileSize,
        format: f.format ?? 'csv',
        sheetName: f.sheetName,
        rowCount: f.rows.length,
        headers: f.headers,
        fatalError: f.fatalError,
      })),
    };
  }

  if (validFiles.length === 1 && erroredFiles.length === 0) {
    const single = validFiles[0];
    return {
      ...single,
      sourceFiles: [
        {
          fileName: single.fileName,
          fileSize: single.fileSize,
          format: single.format ?? 'csv',
          sheetName: single.sheetName,
          rowCount: single.rows.length,
          headers: single.headers,
        },
      ],
      mergeReport: {
        files: [
          {
            fileName: single.fileName,
            fileSize: single.fileSize,
            format: single.format ?? 'csv',
            sheetName: single.sheetName,
            rowCount: single.rows.length,
            headers: single.headers,
          },
        ],
        mergedHeaders: single.headers,
        totalRows: single.rows.length,
        rules: [],
        uniqueColumnsByFile: {},
      },
    };
  }

  const groups = MERGE_ALIAS_GROUPS[side];
  const mergedHeaders: string[] = [];
  const mergedHeaderSet = new Set<string>();
  const canonicalGroupToTargetHeader = new Map<number, string>();
  const rules: SchemaMergeRule[] = [];
  const fileHeaderMaps: Array<Map<string, string>> = [];

  // Register primary file headers & canonical groups first
  const primary = validFiles[0];
  const primaryMap = new Map<string, string>();
  for (const h of primary.headers) {
    mergedHeaders.push(h);
    mergedHeaderSet.add(h);
    primaryMap.set(h, h);
    const gIdx = findSemanticGroupIndex(h, groups);
    if (gIdx !== -1 && !canonicalGroupToTargetHeader.has(gIdx)) {
      canonicalGroupToTargetHeader.set(gIdx, h);
    }
  }
  fileHeaderMaps.push(primaryMap);

  // Align subsequent files with explainable rules
  for (let fIdx = 1; fIdx < validFiles.length; fIdx++) {
    const file = validFiles[fIdx];
    const headerMap = new Map<string, string>();

    for (const h of file.headers) {
      if (mergedHeaderSet.has(h)) {
        headerMap.set(h, h);
        rules.push({
          sourceFile: file.fileName,
          sourceHeader: h,
          targetHeader: h,
          ruleType: 'exact_match',
          explanation: `คอลัมน์ "${h}" ตรงกับไฟล์หลักโดยอัตโนมัติ`,
        });
        continue;
      }

      const gIdx = findSemanticGroupIndex(h, groups);
      const target = gIdx !== -1 ? canonicalGroupToTargetHeader.get(gIdx) : undefined;
      if (target && !file.headers.includes(target)) {
        headerMap.set(h, target);
        rules.push({
          sourceFile: file.fileName,
          sourceHeader: h,
          targetHeader: target,
          ruleType: 'semantic_alias',
          explanation: `รวมคอลัมน์ "${h}" (${file.fileName}) เข้ากับ "${target}" เพราะเป็นคอลัมน์ความหมายเดียวกัน`,
        });
      } else {
        mergedHeaders.push(h);
        mergedHeaderSet.add(h);
        headerMap.set(h, h);
        if (gIdx !== -1 && !canonicalGroupToTargetHeader.has(gIdx)) {
          canonicalGroupToTargetHeader.set(gIdx, h);
        }
        rules.push({
          sourceFile: file.fileName,
          sourceHeader: h,
          targetHeader: h,
          ruleType: 'file_specific_column',
          explanation: `เพิ่มคอลัมน์เฉพาะไฟล์ "${h}" จาก ${file.fileName} (ไฟล์อื่นจะเว้นว่าง)`,
        });
      }
    }

    fileHeaderMaps.push(headerMap);
  }

  const uniqueColumnsByFile: Record<string, string[]> = {};
  for (const r of rules) {
    if (r.ruleType === 'file_specific_column') {
      if (!uniqueColumnsByFile[r.sourceFile]) uniqueColumnsByFile[r.sourceFile] = [];
      uniqueColumnsByFile[r.sourceFile].push(r.sourceHeader);
    }
  }

  // Merge rows sequentially while preserving sourceFile and originalRowNumber
  const mergedRows: CsvRow[] = [];
  const mergedWarnings: RowWarning[] = [];
  let sequentialRow = 2;

  for (let fIdx = 0; fIdx < validFiles.length; fIdx++) {
    const file = validFiles[fIdx];
    const hMap = fileHeaderMaps[fIdx];
    mergedWarnings.push(...file.parseWarnings);

    for (const row of file.rows) {
      const unifiedData: Record<string, string> = {};
      for (const mh of mergedHeaders) {
        unifiedData[mh] = '';
      }
      for (const [origH, val] of Object.entries(row.data)) {
        const targetH = hMap.get(origH) ?? origH;
        if (!unifiedData[targetH]) {
          unifiedData[targetH] = val;
        }
      }

      mergedRows.push({
        rowNumber: sequentialRow,
        sourceFile: file.fileName,
        sheetName: row.sheetName ?? file.sheetName,
        originalRowNumber: row.originalRowNumber ?? row.rowNumber,
        data: unifiedData,
      });
      sequentialRow += 1;
    }
  }

  for (const errFile of erroredFiles) {
    mergedWarnings.push({
      side,
      rowNumber: 1,
      sourceFile: errFile.fileName,
      type: 'header_mismatch',
      message: `ข้ามไฟล์ "${errFile.fileName}": ${errFile.fatalError}`,
    });
  }

  const sourceFilesMeta: SourceFileMeta[] = files.map((f) => ({
    fileName: f.fileName,
    fileSize: f.fileSize,
    format: f.format ?? 'csv',
    sheetName: f.sheetName,
    rowCount: f.rows.length,
    headers: f.headers,
    fatalError: f.fatalError,
  }));

  const mergeReport: SchemaMergeReport = {
    files: sourceFilesMeta,
    mergedHeaders,
    totalRows: mergedRows.length,
    rules,
    uniqueColumnsByFile,
  };

  return {
    fileName:
      validFiles.length === 1
        ? validFiles[0].fileName
        : `${validFiles.length} ไฟล์ (${validFiles.map((f) => f.fileName).join(', ')})`,
    fileSize: files.reduce((s, f) => s + f.fileSize, 0),
    delimiter: ',',
    headers: mergedHeaders,
    rows: mergedRows,
    parseWarnings: mergedWarnings,
    format: validFiles[0].format,
    sourceFiles: sourceFilesMeta,
    mergeReport,
  };
}

export function parseMoneyToSatang(raw: string): {
  satang: number | null;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { satang: null, error: 'ช่องยอดเงินว่างเปล่า' };
  }

  let isNegative = false;
  let cleaned = trimmed;
  if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
    isNegative = true;
    cleaned = cleaned.slice(1, -1).trim();
  }

  cleaned = cleaned
    .replace(/฿|THB|บาท/gi, '')
    .replace(/,/g, '')
    .replace(/\s+/g, '');

  if (cleaned === '' || cleaned === '-' || cleaned === '--') {
    return { satang: null, error: `ค่า "${trimmed}" ไม่ใช่ตัวเลขยอดเงิน` };
  }

  const match = cleaned.match(/^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))$/);
  if (!match) {
    return { satang: null, error: `ค่า "${trimmed}" มีรูปแบบตัวเลขไม่ถูกต้อง` };
  }

  const signPrefix = match[1];
  if (signPrefix === '-') {
    isNegative = !isNegative;
  }

  const intPartStr = match[2] ?? '0';
  const fracPartStr = match[3] ?? match[4] ?? '';

  const intPart = Number(intPartStr);
  const paddedFrac = (fracPartStr + '000').slice(0, 3);
  const twoDigits = Number(paddedFrac.slice(0, 2));
  const thirdDigit = Number(paddedFrac[2]);
  const roundedTwoDigits = thirdDigit >= 5 ? twoDigits + 1 : twoDigits;

  const absSatang = intPart * 100 + roundedTwoDigits;
  if (!Number.isFinite(absSatang) || !Number.isSafeInteger(absSatang)) {
    return { satang: null, error: `ค่า "${trimmed}" เกินขอบเขตตัวเลข` };
  }

  const signedSatang = isNegative ? -absSatang : absSatang;
  return { satang: Object.is(signedSatang, -0) ? 0 : signedSatang };
}

export function formatBaht(satang: number, showSign = false): string {
  const absVal = Math.abs(satang) / 100;
  const formatted = absVal.toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (satang < 0) return `-฿${formatted}`;
  if (showSign && satang > 0) return `+฿${formatted}`;
  return `฿${formatted}`;
}

export function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

const STATUS_LABEL_TH: Record<ReconciledRecord['status'], string> = {
  matched: 'ยอดตรงกัน',
  mismatch: 'ยอดไม่ตรง/มีส่วนต่าง',
  missing_payout: 'มีออเดอร์แต่ยังไม่พบยอดโอน',
  missing_order: 'มียอดโอนแต่ไม่พบในรายการออเดอร์',
  invalid_row: 'ข้อมูลไม่สมบูรณ์/คัดออก (Invalid)',
};

export function generateReconciliationCsv(records: ReconciledRecord[]): string {
  const header = [
    'รหัสอ้างอิง (Reference ID)',
    'สถานะการกระทบยอด',
    'ระดับความน่าเชื่อถือ (Evidence Tier)',
    'ยอดคาดหวังฝั่งออเดอร์ (บาท)',
    'ยอดโอนจริงฝั่งโอน (บาท)',
    'ผลต่างสุทธิ (บาท)',
    'ยอด Proven ยืนยันโอนแล้ว (บาท)',
    'ยอด Estimated รอโอน (บาท)',
    'ยอด Missing ส่วนต่าง/ขาดคู่ (บาท)',
    'ยอด Invalid คัดออก (บาท)',
    'Settlement ID(s)',
    'วันที่โอนเงิน (Payout Date)',
    'สาเหตุตามหลักฐาน (Exception Reason)',
    'หลักฐานที่พบในไฟล์',
    'ไฟล์ที่ต้องเปิดตรวจสอบต่อ',
    'Partial Refund',
    'Cross-Period Adjustment',
    'Seller Discount (บาท)',
    'Platform Discount (บาท)',
    'Voucher Subsidy (บาท)',
    'Shipping Charged (บาท)',
    'Shipping Subsidy (บาท)',
    'Campaign/Growth Fee (บาท)',
    'Platform Fee (บาท)',
    'Ads (บาท)',
    'Refund (บาท)',
    'Return (บาท)',
    'Adjustment (บาท)',
    'Tax (บาท)',
    'Bank Payout (บาท)',
    'เลขแถวในไฟล์ Order',
    'เลขแถวในไฟล์ Payout',
    'วันที่ออเดอร์',
    'สถานะออเดอร์ต้นทาง',
    'หมายเหตุ/ความผิดปกติ',
  ];

  const lines: string[] = [header.map(escapeCsvCell).join(',')];

  for (const r of records) {
    const notes: string[] = [];
    if (r.payoutNote) notes.push(r.payoutNote);
    if (r.multiSkuDeduped) notes.push('รวมหลาย SKU เป็นออเดอร์เดียว');
    if (r.hasPartialRefund) notes.push('มีรายการหักคืนเงินบางส่วน (Partial Refund)');
    if (r.crossPeriodReason) notes.push(r.crossPeriodReason);
    if (r.anomalyMessages.length > 0) {
      notes.push(`แจ้งเตือนข้อมูล: ${r.anomalyMessages.join('; ')}`);
    }

    const b = r.breakdown;
    const row = [
      r.displayKey,
      STATUS_LABEL_TH[r.status],
      r.evidenceTier,
      (r.expectedSatang / 100).toFixed(2),
      (r.actualSatang / 100).toFixed(2),
      (r.diffSatang / 100).toFixed(2),
      (r.provenSatang / 100).toFixed(2),
      (r.estimatedSatang / 100).toFixed(2),
      (r.missingSatang / 100).toFixed(2),
      (r.invalidSatang / 100).toFixed(2),
      r.settlementIds.length > 0 ? r.settlementIds.join(';') : '-',
      r.payoutDates.length > 0 ? r.payoutDates.join(';') : r.payoutDate ?? '-',
      r.exception.code,
      r.exception.evidenceSummary,
      r.exception.nextFileToOpen,
      r.hasPartialRefund ? 'Yes' : 'No',
      r.isCrossPeriod ? 'Yes' : 'No',
      (b.sellerDiscountSatang / 100).toFixed(2),
      (b.platformDiscountSatang / 100).toFixed(2),
      (b.voucherSubsidySatang / 100).toFixed(2),
      (b.shippingChargedSatang / 100).toFixed(2),
      (b.shippingSubsidySatang / 100).toFixed(2),
      (b.campaignFeeSatang / 100).toFixed(2),
      (b.platformFeeSatang / 100).toFixed(2),
      (b.adsSatang / 100).toFixed(2),
      (b.refundSatang / 100).toFixed(2),
      (b.returnSatang / 100).toFixed(2),
      (b.adjustmentSatang / 100).toFixed(2),
      (b.taxSatang / 100).toFixed(2),
      (b.bankPayoutSatang / 100).toFixed(2),
      r.orderRowNumbers.length > 0 ? r.orderRowNumbers.join(';') : '-',
      r.payoutRowNumbers.length > 0 ? r.payoutRowNumbers.join(';') : '-',
      r.orderDate ?? '-',
      r.orderSourceStatus ?? '-',
      notes.join(' | ') || '-',
    ];

    lines.push(row.map((cell) => escapeCsvCell(String(cell))).join(','));
  }

  return '\uFEFF' + lines.join('\r\n');
}

const BANK_STATUS_LABEL: Record<SettlementGroup['bankMatchStatus'], string> = {
  not_provided: 'ยังไม่อัปโหลด Bank Statement',
  matched_exact_ref: 'ตรงกัน (จับคู่ Settlement ID)',
  matched_amount_date: 'ตรงกัน (Heuristic ยอด+วันที่ ±3 วัน รายการเดียว)',
  ambiguous_amount_date: 'กำกวม (พบผู้สมัครยอด+วันที่หลายรายการ ห้ามเลือกอัตโนมัติ)',
  partial_credit: 'เงินเข้าบัญชีบางส่วน (น้อยกว่ายอด Settlement)',
  bank_mismatch: 'ยอดโอนเข้าบัญชีไม่ตรงกับ Settlement',
  missing_in_bank: 'ไม่พบยอดโอนใน Bank Statement',
};

export function generateSettlementCsv(settlements: SettlementGroup[]): string {
  const header = [
    'Settlement ID',
    'วันที่โอน (Payout Date)',
    'วันที่เงินเข้าบัญชี (Bank Posting Date)',
    'จำนวนออเดอร์ในชุดโอน',
    'รายการรหัสออเดอร์',
    'ยอดโอนสุทธิรวมตาม Payout CSV (บาท)',
    'ยอด Bank Payout ที่ระบุใน Payout CSV (บาท)',
    'ยอดเงินเข้าจริงใน Bank Statement (บาท)',
    'ส่วนต่าง Bank vs Settlement (บาท)',
    'สถานะการจับคู่บัญชีธนาคาร',
    'รายการ Bank ที่เข้าข่ายตรวจสอบ (กรณี Ambiguous)',
    'มี Partial Refund',
    'มี Cross-Period',
  ];

  const lines: string[] = [header.map(escapeCsvCell).join(',')];

  for (const s of settlements) {
    const candidateNote =
      s.candidateBankLines && s.candidateBankLines.length > 0
        ? s.candidateBankLines
            .map((b) => `#${b.rowNumber} (${b.date}): ${(b.amountSatang / 100).toFixed(2)} ${b.reference}`)
            .join(' | ')
        : '-';
    const row = [
      s.settlementId,
      s.payoutDate || '-',
      s.bankPostingDate || '-',
      String(s.orderCount),
      s.orderKeys.join(';'),
      (s.netSettlementSatang / 100).toFixed(2),
      (s.reportedBankPayoutSatang / 100).toFixed(2),
      (s.bankMatchedSatang / 100).toFixed(2),
      (s.bankDiffSatang / 100).toFixed(2),
      BANK_STATUS_LABEL[s.bankMatchStatus],
      candidateNote,
      s.hasPartialRefunds ? 'Yes' : 'No',
      s.hasCrossPeriodOrders ? 'Yes' : 'No',
    ];
    lines.push(row.map((cell) => escapeCsvCell(String(cell))).join(','));
  }

  return '\uFEFF' + lines.join('\r\n');
}
