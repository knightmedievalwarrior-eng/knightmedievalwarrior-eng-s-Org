import { afterEach, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import type { MappingRecipe } from '../../types/reconciliation';
import type { WorkerRequest, WorkerResponse } from '../../workers/reconcile.worker';
import {
  parseSelectedSheet,
  scanSpreadsheet,
} from '../csvParser';
import {
  createPendingFileImport,
  extractConfirmedSheetsFromFiles,
  resolveRecipeConfirmedSheet,
} from '../importWorkflow';
import { createEmptyBreakdownCols, reconcileData } from '../reconcileEngine';
import {
  parseSelectedSheetInWorker,
  rescanBufferInWorker,
  resetWorkerClientForTests,
  scanFilesInWorker,
  setWorkerFactoryForTests,
  type WorkerLike,
} from '../workerClient';

function buildXlsxBuffer(sheets: Record<string, string[][]>): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  const u8 = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Uint8Array;
  return new Uint8Array(u8).buffer;
}

function encodeThaiWindows874(text: string): ArrayBuffer {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code >= 0x0e01 && code <= 0x0e5b) {
      bytes.push(code - 0x0e00 + 0xa0);
    } else {
      bytes.push(0x3f);
    }
  }
  return new Uint8Array(bytes).buffer;
}

describe('Step 6: Two-stage file scan, sheet selection, preview & confirmation gate', () => {
  afterEach(() => {
    setWorkerFactoryForTests(null);
    resetWorkerClientForTests();
  });

  it('scans multi-sheet XLSX (Summary, Data, Lookup), recommends Data over Summary, and parses only selected sheet', () => {
    const buf = buildXlsxBuffer({
      // Misleading first sheet with >=2 rows and >=2 cols (old auto-picker used to grab this!)
      Summary: [
        ['Metric', 'Value'],
        ['Report Month', '2026-10'],
        ['Prepared By', 'Ops Team'],
        ['Status', 'Draft'],
      ],
      Data: [
        ['Order ID', 'Order Status', 'Total Amount', 'Order Creation Date'],
        ['ORD-1001', 'Completed', '1250.00', '2026-10-01'],
        ['ORD-1002', 'Completed', '890.50', '2026-10-01'],
        ['ORD-1003', 'Completed', '450.00', '2026-10-02'],
        ['ORD-1004', 'Completed', '2100.00', '2026-10-02'],
        ['ORD-1005', 'Completed', '320.00', '2026-10-03'],
        ['ORD-1006', 'Completed', '780.00', '2026-10-03'],
      ],
      Lookup: [
        ['Code', 'Meaning'],
        ['C1', 'Normal'],
        ['C2', 'COD'],
      ],
    });

    const scan = scanSpreadsheet(buf, 'shopee_orders.xlsx', buf.byteLength, 'order');
    expect(scan.format).toBe('xlsx');
    expect(scan.fatalError).toBeUndefined();
    expect(scan.candidates.map((c) => c.sheetName)).toEqual(['Summary', 'Data', 'Lookup']);
    expect(scan.recommendedSheetName).toBe('Data');

    const dataCand = scan.candidates.find((c) => c.sheetName === 'Data')!;
    expect(dataCand.nonEmptyRows).toBe(7);
    expect(dataCand.columnCount).toBe(4);
    expect(dataCand.headerRowIndex).toBe(0);
    expect(dataCand.headers).toEqual([
      'Order ID',
      'Order Status',
      'Total Amount',
      'Order Creation Date',
    ]);
    expect(dataCand.sampleRows).toHaveLength(6);
    expect(dataCand.keyCandidate).toBe('Order ID');
    expect(dataCand.amountCandidate).toBe('Total Amount');
    expect(dataCand.amountParseRate).toBe(1);

    const summaryCand = scan.candidates.find((c) => c.sheetName === 'Summary')!;
    expect(summaryCand.warnings.some((w) => w.includes('ชีตสรุป'))).toBe(true);

    // Stage 2: Parse strictly the chosen sheet ('Data')
    const parsedData = parseSelectedSheet(buf, 'shopee_orders.xlsx', buf.byteLength, 'order', 'Data');
    expect(parsedData.sheetName).toBe('Data');
    expect(parsedData.rows).toHaveLength(6);
    expect(parsedData.rows[0].data['Order ID']).toBe('ORD-1001');

    // Selecting 'Lookup' explicitly parses only 'Lookup'
    const parsedLookup = parseSelectedSheet(buf, 'shopee_orders.xlsx', buf.byteLength, 'order', 'Lookup');
    expect(parsedLookup.sheetName).toBe('Lookup');
    expect(parsedLookup.headers).toEqual(['Code', 'Meaning']);
    expect(parsedLookup.rows).toHaveLength(2);
  });

  it('detects duplicate headers in candidate warnings and emits header_mismatch parse warning on confirm', () => {
    const csv = [
      'Order ID,Amount,Note,Amount',
      'ORD-1,100.00,Primary,100.00',
      'ORD-2,200.00,Second,200.00',
    ].join('\n');
    const buf = new TextEncoder().encode(csv).buffer;

    const scan = scanSpreadsheet(buf, 'dup_headers.csv', buf.byteLength, 'payout');
    expect(scan.candidates).toHaveLength(1);
    const cand = scan.candidates[0];
    expect(cand.headers).toEqual(['Order ID', 'Amount', 'Note', 'Amount (2)']);
    expect(cand.warnings.some((w) => w.includes('หัวตารางซ้ำ') && w.includes('"Amount" (2 ครั้ง)'))).toBe(
      true
    );

    const parsed = parseSelectedSheet(buf, 'dup_headers.csv', buf.byteLength, 'payout');
    expect(parsed.headers).toEqual(['Order ID', 'Amount', 'Note', 'Amount (2)']);
    expect(parsed.parseWarnings.some((w) => w.type === 'header_mismatch')).toBe(true);
    expect(parsed.rows).toHaveLength(2);
  });

  it('detects non-zero headerRowIndex below report banner rows and computes exact amountParseRate', () => {
    const buf = buildXlsxBuffer({
      Payouts: [
        ['TikTok Shop Settlement Export'],
        ['Generated At: 2026-10-15', 'Account: Shop TH'],
        ['Order ID', 'Settlement ID', 'Total Settlement Amount', 'Payout Date'],
        ['TT-01', 'STL-1', '500.00', '2026-10-15'],
        ['TT-02', 'STL-1', 'N/A', '2026-10-15'],
        ['TT-03', 'STL-1', '', '2026-10-15'],
        ['TT-04', 'STL-1', '-120.50', '2026-10-15'],
      ],
    });

    const scan = scanSpreadsheet(buf, 'tiktok_banner.xlsx', buf.byteLength, 'payout');
    const cand = scan.candidates[0];
    expect(cand.headerRowIndex).toBe(2);
    expect(cand.headers).toEqual([
      'Order ID',
      'Settlement ID',
      'Total Settlement Amount',
      'Payout Date',
    ]);
    expect(cand.sampleRows).toHaveLength(4);
    expect(cand.amountCandidate).toBe('Total Settlement Amount');
    // 2 valid amounts ('500.00' and '-120.50') out of 4 data rows = 0.5
    expect(cand.amountParseRate).toBe(0.5);
    expect(cand.warnings.some((w) => w.includes('50%'))).toBe(true);

    const parsed = parseSelectedSheet(
      buf,
      'tiktok_banner.xlsx',
      buf.byteLength,
      'payout',
      'Payouts',
      cand.headerRowIndex
    );
    expect(parsed.headerRowIndex).toBe(2);
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.rows[0].data['Order ID']).toBe('TT-01');
  });

  it('detects CSV delimiter (; / tab / ,) and encoding (Windows-874 vs UTF-8 BOM) during scan', () => {
    const thaiTis = encodeThaiWindows874('รหัสคำสั่งซื้อ;ยอดรวม\nORD-99;1500.00\nORD-100;250.50');
    const tisScan = scanSpreadsheet(thaiTis, 'orders_tis.csv', thaiTis.byteLength, 'order');
    expect(tisScan.format).toBe('csv');
    expect(tisScan.delimiter).toBe(';');
    expect(tisScan.encoding).toBe('windows-874');
    expect(tisScan.candidates[0].headers).toEqual(['รหัสคำสั่งซื้อ', 'ยอดรวม']);
    expect(tisScan.candidates[0].sampleRows).toHaveLength(2);

    const tisParsed = parseSelectedSheet(thaiTis, 'orders_tis.csv', thaiTis.byteLength, 'order');
    expect(tisParsed.encoding).toBe('windows-874');
    expect(tisParsed.rows[0].data['รหัสคำสั่งซื้อ']).toBe('ORD-99');

    const bomTabBytes = new TextEncoder().encode(
      '\uFEFFOrder ID\tTotal Amount\nORD-1\t300.00\nORD-2\t400.00'
    ).buffer;
    const bomScan = scanSpreadsheet(bomTabBytes, 'tab_bom.csv', bomTabBytes.byteLength, 'order');
    expect(bomScan.delimiter).toBe('\t');
    expect(bomScan.encoding).toBe('utf-8-bom');
  });

  it('enforces confirmation gate: XLSX never auto-confirms without a matching recipe confirmedSheet', () => {
    const buf = buildXlsxBuffer({
      Summary: [['Metric', 'Val'], ['Orders', '10']],
      Data: [
        ['Order ID', 'Total Amount'],
        ['ORD-1', '100.00'],
        ['ORD-2', '200.00'],
      ],
    });
    const scan = scanSpreadsheet(buf, 'orders.xlsx', buf.byteLength, 'order');

    // No active recipe -> must wait in preview confirmation
    expect(resolveRecipeConfirmedSheet(scan, null)).toEqual({ autoConfirm: false });

    const baseRecipe: MappingRecipe = {
      id: 'rcp_1',
      name: 'Shopee Monthly',
      mapping: {
        orderKeyCol: 'Order ID',
        orderAmountCol: 'Total Amount',
        orderDateCol: '',
        orderStatusCol: '',
        payoutKeyCol: 'Order ID',
        payoutAmountCol: 'Total Released Amount',
        payoutDateCol: '',
        payoutNoteCol: '',
        payoutSettlementIdCol: '',
        orderMultiRowMode: 'auto',
        breakdownCols: createEmptyBreakdownCols(),
        bankDateCol: '',
        bankAmountCol: '',
        bankRefCol: '',
      },
      toleranceSatang: 1,
      schemaSignature: { orderHeaders: [], payoutHeaders: [], bankHeaders: [] },
      createdAt: 1,
      updatedAt: 1,
    };

    // Recipe without confirmedSheets -> still must confirm
    expect(resolveRecipeConfirmedSheet(scan, baseRecipe)).toEqual({ autoConfirm: false });

    // Recipe confirming a sheet NOT present in workbook -> must ask user!
    const wrongSheetRecipe: MappingRecipe = {
      ...baseRecipe,
      confirmedSheets: { order: 'MissingSheet' },
    };
    expect(resolveRecipeConfirmedSheet(scan, wrongSheetRecipe)).toEqual({
      autoConfirm: false,
    });

    // Recipe confirming 'Data' present in workbook -> allowed to auto-confirm 'Data'
    const matchingRecipe: MappingRecipe = {
      ...baseRecipe,
      confirmedSheets: { order: 'Data' },
    };
    expect(resolveRecipeConfirmedSheet(scan, matchingRecipe)).toEqual({
      autoConfirm: true,
      sheetName: 'Data',
      headerRowIndex: 0,
    });

    // Extract confirmed sheets from uploaded ParsedCsv files
    const parsedOrder = parseSelectedSheet(buf, 'orders.xlsx', buf.byteLength, 'order', 'Data');
    expect(extractConfirmedSheetsFromFiles([parsedOrder], [], [])).toEqual({
      order: 'Data',
    });

    // Pending import defaults to recommendedSheetName and produces valid reconciled output after confirm
    const pending = createPendingFileImport('imp_1', buf, scan);
    expect(pending.selectedSheetName).toBe('Data');

    const payoutBuf = buildXlsxBuffer({
      Payouts: [
        ['Order ID', 'Total Released Amount'],
        ['ORD-1', '100.00'],
        ['ORD-2', '200.00'],
      ],
    });
    const parsedPayout = parseSelectedSheet(
      payoutBuf,
      'payouts.xlsx',
      payoutBuf.byteLength,
      'payout',
      'Payouts'
    );
    const reconciled = reconcileData(
      parsedOrder,
      parsedPayout,
      {
        ...baseRecipe.mapping,
        payoutAmountCol: 'Total Released Amount',
      },
      1,
      null
    );
    expect(reconciled.summary.matchedCount).toBe(2);
    expect(reconciled.summary.totalOrderSatang).toBe(30000);
  });

  it('clones ArrayBuffer before worker transfers so switching sheets/rescanning/confirming never detaches buffer', async () => {
    const buf = buildXlsxBuffer({
      Summary: [['Info', 'Note'], ['Month', 'Oct']],
      Data: [
        ['Order ID', 'Total Amount'],
        ['ORD-1', '500.00'],
        ['ORD-2', '600.00'],
      ],
    });

    // Simulate browser structured-clone / Transferable detachment behavior on the passed buffer
    class TransferSimWorker implements WorkerLike {
      onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;

      postMessage(message: WorkerRequest, transfer?: Transferable[]): void {
        if (transfer) {
          for (const t of transfer) {
            if (t instanceof ArrayBuffer) {
              // Simulate native worker thread transferring ownership and detaching transferred buffer
              structuredClone(t, { transfer: [t] });
            }
          }
        }
        if (message.type === 'SCAN_FILES') {
          const scanResults = message.files.map((f) =>
            scanSpreadsheet(
              new ArrayBuffer(f.size),
              f.name,
              f.size,
              message.side,
              f.headerRowOverrides
            )
          );
          // Re-run on intact test buffer just for realistic candidate return
          scanResults[0] = scanSpreadsheet(buf, 'multi.xlsx', buf.byteLength, message.side);
          this.onmessage?.({
            data: {
              type: 'SCAN_RESULT',
              requestId: message.requestId,
              side: message.side,
              scanResults,
            },
          } as MessageEvent<WorkerResponse>);
        } else if (message.type === 'PARSE_SELECTED_SHEET') {
          const parsed = parseSelectedSheet(
            buf,
            message.fileName,
            message.fileSize,
            message.side,
            message.sheetName,
            message.headerRowIndex
          );
          this.onmessage?.({
            data: {
              type: 'PARSE_SHEET_RESULT',
              requestId: message.requestId,
              parsed,
            },
          } as MessageEvent<WorkerResponse>);
        }
      }
    }

    setWorkerFactoryForTests(() => new TransferSimWorker());

    const fakeFile = {
      name: 'multi.xlsx',
      size: buf.byteLength,
      arrayBuffer: async () => buf,
    } as unknown as File;

    const [scanned] = await scanFilesInWorker([fakeFile], 'order');
    expect(scanned.buffer.byteLength).toBeGreaterThan(0);

    // Rescan header row still keeps buffer intact
    await rescanBufferInWorker(scanned.buffer, 'multi.xlsx', scanned.fileSize, 'order', {
      Data: 0,
    });
    expect(scanned.buffer.byteLength).toBeGreaterThan(0);

    // Final confirmation parse still keeps buffer intact if retry is needed
    const parsed = await parseSelectedSheetInWorker(
      scanned.buffer,
      'multi.xlsx',
      scanned.fileSize,
      'order',
      'Data',
      0
    );
    expect(scanned.buffer.byteLength).toBeGreaterThan(0);
    expect(parsed.sheetName).toBe('Data');
    expect(parsed.rows).toHaveLength(2);
  });
});
