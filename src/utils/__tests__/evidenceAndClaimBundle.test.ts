import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  parseCsvText,
  parseSelectedSheet,
  scanSpreadsheet,
} from '../csvParser';
import {
  createClaimEvidenceZipBlob,
  generateClaimEvidenceBundle,
} from '../exportGenerators';
import { autoDetectMapping, reconcileData } from '../reconcileEngine';
import { buildZipArchive, computeCrc32 } from '../zipBuilder';

function buildXlsxBuffer(sheets: Record<string, unknown[][]>): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return out.slice(0);
}

function readZipEntriesForVerification(zipBytes: Uint8Array): Map<string, string> {
  const view = new DataView(
    zipBytes.buffer,
    zipBytes.byteOffset,
    zipBytes.byteLength
  );

  // Locate EOCD signature 0x06054b50
  let eocdOffset = -1;
  for (let i = zipBytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  expect(eocdOffset).toBeGreaterThanOrEqual(0);

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const files = new Map<string, string>();
  let cursor = cdOffset;

  for (let i = 0; i < entryCount; i++) {
    expect(view.getUint32(cursor, true)).toBe(0x02014b50);
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const crcExpected = view.getUint32(cursor + 16, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    expect(flags & 0x0800).toBe(0x0800);
    expect(method).toBe(0);
    expect(compSize).toBe(uncompSize);

    const name = decoder.decode(
      zipBytes.subarray(cursor + 46, cursor + 46 + nameLen)
    );
    cursor += 46 + nameLen + extraLen + commentLen;

    // Verify Local File Header and extract payload
    expect(view.getUint32(localHeaderOffset, true)).toBe(0x04034b50);
    const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const payload = zipBytes.subarray(dataStart, dataStart + uncompSize);
    expect(computeCrc32(payload)).toBe(crcExpected);

    files.set(name, decoder.decode(payload));
  }

  return files;
}

describe('Step 8: Cell-Level Evidence Traceability & Claim Evidence Bundle ZIP', () => {
  it('traces expected, deductions, payout, bank, and residual back to exact file, sheet, original row, and column', () => {
    // Order workbook has a Summary sheet + RawOrders sheet starting at row 3 (banner rows above)
    const orderBuffer = buildXlsxBuffer({
      Summary: [['Month', 'Dec 2026']],
      RawOrders: [
        ['Marketplace Export Report'],
        ['Generated for Audit'],
        ['Order ID', 'Total Amount', 'Order Date', 'Order Status'],
        ['ORD-CLEAN-100', '500.00', '2026-12-01', 'Completed'],
        ['ORD-CLAIM-200', '1000.00', '2026-12-02', 'Completed'],
        ['ORD-UNPAID-300', '750.00', '2026-12-03', 'Completed'],
      ],
    });

    const payoutBuffer = buildXlsxBuffer({
      SettlementData: [
        [
          'Order ID',
          'Settlement ID',
          'Payout Date',
          'Total Released Amount',
          'Commission Fee',
          'Shipping Fee Charged',
        ],
        ['ORD-CLEAN-100', 'STL-900', '2026-12-05', '500.00', '0', '0'],
        // Expected 1000 -> Payout 830 -> Diff -170 -> Explained -100 -20 = -120 -> Residual -50!
        ['ORD-CLAIM-200', 'STL-900', '2026-12-05', '830.00', '-100.00', '-20.00'],
      ],
    });

    const bankRaw = [
      'Transaction Date,Reference / Description,Credit Amount',
      '2026-12-06,TRANSFER STL-900,1300.00', // STL-900 expected 500 + 830 = 1330, bank got 1300 -> partial_credit
    ].join('\n');

    const orderScan = scanSpreadsheet(
      orderBuffer.slice(0),
      'orders_dec.xlsx',
      orderBuffer.byteLength,
      'order'
    );
    const orderCandidate = orderScan.candidates.find(
      (c) => c.sheetName === 'RawOrders'
    )!;
    expect(orderCandidate.headerRowIndex).toBe(2);

    const orderCsv = parseSelectedSheet(
      orderBuffer.slice(0),
      'orders_dec.xlsx',
      orderBuffer.byteLength,
      'order',
      'RawOrders',
      orderCandidate.headerRowIndex
    );
    const payoutCsv = parseSelectedSheet(
      payoutBuffer.slice(0),
      'payouts_dec.xlsx',
      payoutBuffer.byteLength,
      'payout',
      'SettlementData',
      0
    );
    const bankCsv = parseCsvText(
      bankRaw,
      'bank_dec.csv',
      bankRaw.length,
      'bank'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0, bankCsv);

    const claimRec = result.records.find((r) => r.displayKey === 'ORD-CLAIM-200')!;
    expect(claimRec).toBeDefined();
    expect(claimRec.status).toBe('mismatch');
    expect(claimRec.expectedSatang).toBe(100000);
    expect(claimRec.actualSatang).toBe(83000);
    expect(claimRec.diffSatang).toBe(-17000);
    expect(claimRec.exception.unexplainedSatang).toBe(-5000); // -170 - (-120) = -50.00 residual

    // Verify Expected cell lineage (Header is row 3, ORD-CLEAN-100 is row 4, ORD-CLAIM-200 is row 5)
    const expectedItem = claimRec.evidenceItems.find(
      (e) => e.side === 'order' && e.field === 'expectedAmount'
    )!;
    expect(expectedItem).toMatchObject({
      side: 'order',
      fileName: 'orders_dec.xlsx',
      sheetName: 'RawOrders',
      originalRowNumber: 5,
      columnName: 'Total Amount',
      rawValue: '1000.00',
    });

    // Verify Deduction cell lineage (Commission + Shipping)
    const commItem = claimRec.evidenceItems.find(
      (e) => e.side === 'payout' && e.field === 'deduction:commission_fee'
    )!;
    expect(commItem).toMatchObject({
      side: 'payout',
      fileName: 'payouts_dec.xlsx',
      sheetName: 'SettlementData',
      originalRowNumber: 3,
      columnName: 'Commission Fee',
      rawValue: '-100.00',
    });

    const shipItem = claimRec.evidenceItems.find(
      (e) => e.side === 'payout' && e.field === 'deduction:shipping_charged'
    )!;
    expect(shipItem).toMatchObject({
      side: 'payout',
      fileName: 'payouts_dec.xlsx',
      sheetName: 'SettlementData',
      originalRowNumber: 3,
      columnName: 'Shipping Fee Charged',
      rawValue: '-20.00',
    });

    // Verify Payout cell lineage
    const payoutItem = claimRec.evidenceItems.find(
      (e) => e.side === 'payout' && e.field === 'payoutAmount'
    )!;
    expect(payoutItem).toMatchObject({
      side: 'payout',
      fileName: 'payouts_dec.xlsx',
      sheetName: 'SettlementData',
      originalRowNumber: 3,
      columnName: 'Total Released Amount',
      rawValue: '830.00',
    });

    // Verify Bank cell lineage attached via STL-900
    const bankItem = claimRec.evidenceItems.find(
      (e) => e.side === 'bank' && e.field === 'bankMatchedAmount'
    )!;
    expect(bankItem).toMatchObject({
      side: 'bank',
      fileName: 'bank_dec.csv',
      originalRowNumber: 2,
      columnName: 'Credit Amount',
      rawValue: '1300.00',
      rule: 'partial_credit',
    });
  });

  it('builds 6-file Claim Evidence Bundle with scoped rows only (no clean sales dump) and valid browser ZIP archive', async () => {
    const orderCsv = parseCsvText(
      [
        'Order ID,Total Amount,Order Date,Order Status',
        'ORD-CLEAN-1,500.00,2026-12-01,Completed',
        'ORD-CLEAN-2,600.00,2026-12-01,Completed',
        'ORD-SHORT-3,1000.00,2026-12-02,Completed',
        'ORD-UNPAID-4,400.00,2026-12-03,Completed',
      ].join('\n'),
      'orders.csv',
      300,
      'order'
    );
    const payoutCsv = parseCsvText(
      [
        'Order ID,Settlement ID,Payout Date,Total Released Amount,Shipping Fee Charged,Commission Fee',
        'ORD-CLEAN-1,STL-10,2026-12-05,500.00,0,0',
        'ORD-CLEAN-2,STL-10,2026-12-05,600.00,0,0',
        'ORD-SHORT-3,STL-10,2026-12-05,820.00,-50.00,-100.00',
      ].join('\n'),
      'payouts.csv',
      300,
      'payout'
    );
    const bankCsv = parseCsvText(
      [
        'Transaction Date,Reference / Description,Credit Amount',
        '2026-12-06,TRF STL-10,1900.00', // Expected 500+600+820 = 1920, bank got 1900 -> partial_credit
      ].join('\n'),
      'bank.csv',
      120,
      'bank'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0, bankCsv);

    // 1. Full Claim Bundle
    const bundle = generateClaimEvidenceBundle(result);
    expect(bundle.claimCount).toBe(3); // ORD-SHORT-3, ORD-UNPAID-4, STL-10 (partial_credit)

    // Data minimization: clean matched orders must NOT appear in evidence CSVs
    expect(bundle.files['claim-index.csv']).not.toContain('ORD-CLEAN-1');
    expect(bundle.files['claim-index.csv']).not.toContain('ORD-CLEAN-2');
    expect(bundle.files['order-evidence.csv']).not.toContain('ORD-CLEAN-1');
    expect(bundle.files['payout-evidence.csv']).not.toContain('ORD-CLEAN-2');
    expect(bundle.files['calculation.csv']).not.toContain('ORD-CLEAN-1');

    // Exact discrepancy evidence present
    expect(bundle.files['claim-index.csv']).toContain('ORD-SHORT-3');
    expect(bundle.files['claim-index.csv']).toContain('ORD-UNPAID-4');
    expect(bundle.files['claim-index.csv']).toContain('BANK_PARTIAL_CREDIT');
    expect(bundle.files['order-evidence.csv']).toContain('orders.csv');
    expect(bundle.files['payout-evidence.csv']).toContain('Shipping Fee Charged');
    expect(bundle.files['bank-evidence.csv']).toContain('Credit Amount');
    expect(bundle.files['calculation.csv']).toContain('-30.00'); // Residual -180 - (-150) = -30.00
    expect(bundle.files['readme.txt']).toContain('Total Claim Cases: 3');

    // 2. ZIP archive verification (valid PKZIP central directory + CRC32 + all 6 files)
    const zipBytes = buildZipArchive([
      { name: 'claim-index.csv', content: bundle.files['claim-index.csv'] },
      { name: 'order-evidence.csv', content: bundle.files['order-evidence.csv'] },
      { name: 'payout-evidence.csv', content: bundle.files['payout-evidence.csv'] },
      { name: 'bank-evidence.csv', content: bundle.files['bank-evidence.csv'] },
      { name: 'calculation.csv', content: bundle.files['calculation.csv'] },
      { name: 'readme.txt', content: bundle.files['readme.txt'] },
    ]);
    const extracted = readZipEntriesForVerification(zipBytes);
    expect(Array.from(extracted.keys())).toEqual([
      'claim-index.csv',
      'order-evidence.csv',
      'payout-evidence.csv',
      'bank-evidence.csv',
      'calculation.csv',
      'readme.txt',
    ]);
    expect(extracted.get('claim-index.csv')).toBe(bundle.files['claim-index.csv']);
    expect(extracted.get('calculation.csv')).toBe(bundle.files['calculation.csv']);

    // Also verify Blob wrapper works
    const zipBlob = createClaimEvidenceZipBlob(bundle);
    expect(zipBlob.type).toBe('application/zip');
    expect(zipBlob.size).toBeGreaterThan(200);

    // 3. Single-record scoped bundle (e.g. clicking Export inside TraceDetailPanel for ORD-SHORT-3)
    const singleTarget = result.records.find((r) => r.displayKey === 'ORD-SHORT-3')!;
    const singleBundle = generateClaimEvidenceBundle(result, {
      filterRecordKeys: [singleTarget.key],
    });
    expect(singleBundle.files['claim-index.csv']).toContain('ORD-SHORT-3');
    expect(singleBundle.files['claim-index.csv']).not.toContain('ORD-UNPAID-4');
    expect(singleBundle.files['order-evidence.csv']).not.toContain('ORD-UNPAID-4');
  });

  it('captures cell-level provenance for quarantined invalid rows too', () => {
    const orderCsv = parseCsvText(
      [
        'Order ID,Total Amount',
        '2.50E+15,1000.00',
      ].join('\n'),
      'bad_orders.csv',
      80,
      'order'
    );
    const payoutCsv = parseCsvText(
      [
        'Order ID,Total Released Amount',
        'ORD-1,900.00',
      ].join('\n'),
      'payout.csv',
      60,
      'payout'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping);

    expect(result.invalidRecords).toHaveLength(1);
    const invalidRec = result.invalidRecords[0];
    expect(invalidRec.evidenceItems.length).toBeGreaterThanOrEqual(2);
    expect(
      invalidRec.evidenceItems.some(
        (e) =>
          e.fileName === 'bad_orders.csv' &&
          e.originalRowNumber === 2 &&
          e.columnName === 'Order ID' &&
          e.rawValue === '2.50E+15' &&
          e.rule.startsWith('quarantined:scientific_notation')
      )
    ).toBe(true);
  });
});
