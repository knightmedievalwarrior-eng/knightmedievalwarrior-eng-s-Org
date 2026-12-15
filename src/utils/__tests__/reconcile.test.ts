import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import {
  DEMO_BANK_FILENAME,
  DEMO_BANK_STATEMENT_CSV,
  DEMO_ORDER_CSV,
  DEMO_ORDER_FILENAME,
  DEMO_PAYOUT_CSV,
  DEMO_PAYOUT_FILENAME,
} from '../../data/demoDataset';
import {
  LAZADA_GOLDEN_FIXTURE,
  SHOPEE_GOLDEN_FIXTURE,
  TIKTOK_GOLDEN_FIXTURE,
  type GoldenFixture,
} from '../../data/goldenFixtures';
import type { MappingRecipe } from '../../types/reconciliation';
import {
  generateReconciliationCsv,
  generateSettlementCsv,
  mergeParsedFiles,
  parseCsvText,
  parseMoneyToSatang,
  parseSpreadsheetBuffer,
} from '../csvParser';
import {
  generateClaimPacketCsv,
  generateCleanedExportCsv,
  generateErrorReportCsv,
  generateUnmatchedCsv,
} from '../exportGenerators';
import {
  applyRecipeToCurrentHeaders,
  detectSchemaDrift,
} from '../indexedDbStorage';
import {
  autoDetectMapping,
  reconcileData,
  validateAndNormalizeRows,
} from '../reconcileEngine';
import { reconcileInWorker } from '../workerClient';

function runFixture(fixture: GoldenFixture) {
  const orderCsv = parseCsvText(
    fixture.orderCsv,
    fixture.orderFileName,
    fixture.orderCsv.length,
    'order'
  );
  const payoutCsv = parseCsvText(
    fixture.payoutCsv,
    fixture.payoutFileName,
    fixture.payoutCsv.length,
    'payout'
  );
  const bankCsv = fixture.bankCsv
    ? parseCsvText(
        fixture.bankCsv,
        fixture.bankFileName ?? 'bank.csv',
        fixture.bankCsv.length,
        'bank'
      )
    : null;
  expect(orderCsv.fatalError).toBeUndefined();
  expect(payoutCsv.fatalError).toBeUndefined();
  if (bankCsv) expect(bankCsv.fatalError).toBeUndefined();

  const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
  return {
    orderCsv,
    payoutCsv,
    bankCsv,
    mapping,
    result: reconcileData(orderCsv, payoutCsv, mapping, 1, bankCsv),
  };
}

function sumExportedCsvColumns(csvText: string) {
  const parsed = parseCsvText(csvText, 'export.csv', csvText.length, 'order');
  expect(parsed.fatalError).toBeUndefined();

  let orderSatang = 0;
  let payoutSatang = 0;
  let diffSatang = 0;
  let provenSatang = 0;
  let estimatedSatang = 0;
  let missingSatang = 0;
  let invalidSatang = 0;
  const tiers = new Set<string>();

  for (const row of parsed.rows) {
    tiers.add(row.data['ระดับความน่าเชื่อถือ (Evidence Tier)']);
    orderSatang += parseMoneyToSatang(row.data['ยอดคาดหวังฝั่งออเดอร์ (บาท)']).satang ?? 0;
    payoutSatang += parseMoneyToSatang(row.data['ยอดโอนจริงฝั่งโอน (บาท)']).satang ?? 0;
    diffSatang += parseMoneyToSatang(row.data['ผลต่างสุทธิ (บาท)']).satang ?? 0;
    provenSatang += parseMoneyToSatang(row.data['ยอด Proven ยืนยันโอนแล้ว (บาท)']).satang ?? 0;
    estimatedSatang += parseMoneyToSatang(row.data['ยอด Estimated รอโอน (บาท)']).satang ?? 0;
    missingSatang += parseMoneyToSatang(row.data['ยอด Missing ส่วนต่าง/ขาดคู่ (บาท)']).satang ?? 0;
    invalidSatang += parseMoneyToSatang(row.data['ยอด Invalid คัดออก (บาท)']).satang ?? 0;
  }

  return {
    rowCount: parsed.rows.length,
    orderSatang,
    payoutSatang,
    diffSatang,
    provenSatang,
    estimatedSatang,
    missingSatang,
    invalidSatang,
    tiers,
  };
}

describe('P0 Unit Tests: NormalizedRow Contract & Edge Cases', () => {
  it('enforces required sourceRef and quarantines missing sourceRef without matching empty keys', () => {
    const orderCsv = parseCsvText(
      `Order ID,Amount\n,500.00\nORD-1,300.00`,
      'orders.csv',
      50,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Amount\n,500.00\nORD-1,300.00`,
      'payouts.csv',
      50,
      'payout'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const orderNorm = validateAndNormalizeRows(
      orderCsv,
      'order',
      mapping.orderKeyCol,
      mapping.orderAmountCol,
      '',
      ''
    );
    expect(orderNorm.validRows).toHaveLength(1);
    expect(orderNorm.invalidRows).toHaveLength(1);
    expect(orderNorm.invalidRows[0].invalidReason).toBe('missing_source_ref');

    const result = reconcileData(orderCsv, payoutCsv, mapping, 0);
    expect(result.summary.totalRecords).toBe(1);
    expect(result.summary.matchedCount).toBe(1);
    expect(result.summary.invalidRowCount).toBe(2);
    expect(result.summary.totalOrderSatang).toBe(30000);
    expect(result.summary.totalPayoutSatang).toBe(30000);
    expect(result.summary.invalidOrderSatang).toBe(50000);
    expect(result.summary.invalidPayoutSatang).toBe(50000);
  });

  it('treats genuine 0.00 income/order rows as valid (proven) rather than invalid or missing', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nORD-ZERO,0.00`,
      'orders.csv',
      40,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Payout Amount\nORD-ZERO,0.00`,
      'payouts.csv',
      40,
      'payout'
    );
    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0);

    expect(result.summary.invalidRowCount).toBe(0);
    expect(result.summary.matchedCount).toBe(1);
    expect(result.summary.provenCount).toBe(1);
    expect(result.validRecords[0].status).toBe('matched');
    expect(result.validRecords[0].evidenceTier).toBe('proven');
    expect(result.validRecords[0].actualSatang).toBe(0);
  });

  it('classifies orphan income as missing_order (missing tier) and excludes it from proven payout', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nORD-1,100.00`,
      'orders.csv',
      40,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Payout Amount\nORD-1,100.00\nORPHAN-99,250.50`,
      'payouts.csv',
      60,
      'payout'
    );
    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0);

    expect(result.summary.missingOrderCount).toBe(1);
    expect(result.summary.provenPayoutSatang).toBe(10000);
    expect(result.summary.missingOrderPayoutSatang).toBe(25050);
    expect(result.summary.totalPayoutSatang).toBe(35050);

    const orphan = result.validRecords.find((r) => r.displayKey === 'ORPHAN-99');
    expect(orphan?.status).toBe('missing_order');
    expect(orphan?.evidenceTier).toBe('missing');
    expect(orphan?.missingSatang).toBe(25050);
    expect(orphan?.provenSatang).toBe(0);
  });

  it('quarantines exact duplicate payout rows into invalid so payout is never double-counted', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nORD-DUP,500.00`,
      'orders.csv',
      40,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Payout Date,Payout Amount,Note\nORD-DUP,2026-12-05,500.00,Settlement\nORD-DUP,2026-12-05,500.00,Settlement\nORD-DUP,2026-12-05,500.00,Settlement`,
      'payouts.csv',
      150,
      'payout'
    );
    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0);

    expect(result.summary.duplicatePayoutCount).toBe(2);
    expect(result.summary.invalidRowCount).toBe(2);
    expect(result.summary.matchedCount).toBe(1);
    expect(result.summary.totalPayoutSatang).toBe(50000);
    expect(result.summary.provenPayoutSatang).toBe(50000);
    expect(result.summary.invalidPayoutSatang).toBe(100000);
  });

  it('handles partial refund rows cleanly (positive settlement + negative refund) without treating them as duplicate payouts', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nORD-REF,1000.00`,
      'orders.csv',
      40,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Payout Date,Payout Amount,Note\nORD-REF,2026-12-05,1000.00,Order Settlement\nORD-REF,2026-12-07,-300.00,Partial Refund`,
      'payouts.csv',
      120,
      'payout'
    );
    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0);

    expect(result.summary.duplicatePayoutCount).toBe(0);
    expect(result.summary.invalidRowCount).toBe(0);
    expect(result.summary.mismatchCount).toBe(1);
    expect(result.summary.provenPayoutSatang).toBe(70000);
    expect(result.summary.mismatchShortfallSatang).toBe(30000);

    const rec = result.validRecords[0];
    expect(rec.hasPartialRefund).toBe(true);
    expect(rec.diffSatang).toBe(-30000);
    expect(rec.missingSatang).toBe(30000);
    expect(rec.exception.code).toBe('partial_refund');
  });
});

describe('P1 Unit Tests: 13 Breakdown Fields, Multi-Settlement, Bank Statement & Evidence-Only Reasons', () => {
  it('captures all 13 financial breakdown fields across wide columns and aggregates totals accurately', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nORD-FULL,1000.00`,
      'orders.csv',
      50,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Settlement ID,Payout Date,Payout Amount,Seller Discount,Platform Discount,Voucher Subsidy,Shipping Charged,Shipping Subsidy,Campaign Fee,Platform Fee,Ads,Refund,Return,Adjustment,Tax,Bank Payout\nORD-FULL,STL-1,2026-12-06,720.00,-20.00,-10.00,15.00,-40.00,25.00,-30.00,-60.00,-50.00,-100.00,-10.00,5.00,-5.00,720.00`,
      'payouts.csv',
      400,
      'payout'
    );
    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0);

    const rec = result.validRecords[0];
    expect(rec.breakdown.sellerDiscountSatang).toBe(-2000);
    expect(rec.breakdown.platformDiscountSatang).toBe(-1000);
    expect(rec.breakdown.voucherSubsidySatang).toBe(1500);
    expect(rec.breakdown.shippingChargedSatang).toBe(-4000);
    expect(rec.breakdown.shippingSubsidySatang).toBe(2500);
    expect(rec.breakdown.campaignFeeSatang).toBe(-3000);
    expect(rec.breakdown.platformFeeSatang).toBe(-6000);
    expect(rec.breakdown.adsSatang).toBe(-5000);
    expect(rec.breakdown.refundSatang).toBe(-10000);
    expect(rec.breakdown.returnSatang).toBe(-1000);
    expect(rec.breakdown.adjustmentSatang).toBe(500);
    expect(rec.breakdown.taxSatang).toBe(-500);
    expect(rec.breakdown.bankPayoutSatang).toBe(72000);
    expect(rec.breakdown.observedFields).toHaveLength(13);

    // Sum check on summary breakdownTotals
    expect(result.summary.breakdownTotals.platformFeeSatang).toBe(-6000);
    expect(result.summary.breakdownTotals.bankPayoutSatang).toBe(72000);
  });

  it('supports 1 Order -> Multiple Payouts AND 1 Settlement -> Multiple Orders with Bank Statement matching', () => {
    const orderCsv = parseCsvText(
      `Order ID,Order Date,Total Amount\nORD-A,2026-12-01,500.00\nORD-B,2026-12-01,300.00\nORD-C,2026-11-20,1000.00`,
      'orders.csv',
      150,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Settlement ID,Payout Date,Payout Amount,Note\nORD-A,STL-01,2026-12-05,500.00,Order Income\nORD-B,STL-01,2026-12-05,300.00,Order Income\nORD-C,STL-01,2026-12-05,1000.00,Initial Settlement\nORD-C,STL-02,2026-12-10,-200.00,Partial Refund`,
      'payouts.csv',
      300,
      'payout'
    );
    // STL-01 = 500 + 300 + 1000 = 1800.00 (matched by Settlement ID)
    // STL-02 = -200.00 (missing in bank / negative batch)
    const bankCsv = parseCsvText(
      `Date,Reference,Credit\n2026-12-05,TRANSFER STL-01 BATCH,1800.00\n2026-12-06,UNRELATED CREDIT,999.00`,
      'bank.csv',
      120,
      'bank'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0, bankCsv);

    // 1 Order -> Multiple Payouts on ORD-C
    const ordC = result.validRecords.find((r) => r.displayKey === 'ORD-C');
    expect(ordC?.payoutLegs).toHaveLength(2);
    expect(ordC?.settlementIds).toEqual(['STL-01', 'STL-02']);
    expect(ordC?.actualSatang).toBe(80000);
    expect(ordC?.isCrossPeriod).toBe(true);
    expect(ordC?.hasPartialRefund).toBe(true);

    // 1 Settlement -> Multiple Orders on STL-01
    const stl01 = result.settlements.find((s) => s.settlementId === 'STL-01');
    expect(stl01?.orderCount).toBe(3);
    expect(stl01?.netSettlementSatang).toBe(180000);
    expect(stl01?.bankMatchedSatang).toBe(180000);
    expect(stl01?.bankMatchStatus).toBe('matched_exact_ref');
    expect(stl01?.bankDiffSatang).toBe(0);

    expect(result.unmatchedBankLines).toHaveLength(1);
    expect(result.unmatchedBankLines[0].amountSatang).toBe(99900);

    // Settlement CSV export check
    const stlCsv = generateSettlementCsv(result.settlements);
    expect(stlCsv).toContain('STL-01');
    expect(stlCsv).toContain('1800.00');
  });

  it('flags ambiguous amount+date bank fallback instead of guessing when two settlements compete for one bank line', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nO1,400.00\nO2,400.00`,
      'orders.csv',
      50,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Settlement ID,Payout Date,Payout Amount\nO1,STL-A,2026-12-05,400.00\nO2,STL-B,2026-12-06,400.00`,
      'payouts.csv',
      120,
      'payout'
    );
    // Only ONE 400.00 bank line without Settlement ID in description within ±3 days of both settlements
    const bankCsv = parseCsvText(
      `Date,Description,Amount\n2026-12-06,2C2P BATCH PAYOUT,400.00`,
      'bank.csv',
      80,
      'bank'
    );
    const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0, bankCsv);

    expect(result.summary.bankMatchedCount).toBe(0);
    expect(result.summary.bankAmbiguousCount).toBe(2);
    expect(result.summary.totalBankMatchedSatang).toBe(0);
    expect(result.summary.unmatchedBankLineCount).toBe(1);
  });

  it('strictly classifies mismatch as unknown with nextFileToOpen when no breakdown evidence exists', () => {
    const orderCsv = parseCsvText(
      `Order ID,Order Date,Total Amount\nORD-MYSTERY,2026-12-01,1000.00`,
      'orders.csv',
      80,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Payout Date,Payout Amount\nORD-MYSTERY,2026-12-05,875.00`,
      'payouts.csv',
      80,
      'payout'
    );
    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0);

    expect(result.summary.unknownExceptionCount).toBe(1);
    const rec = result.validRecords[0];
    expect(rec.exception.code).toBe('unknown');
    expect(rec.exception.unexplainedSatang).toBe(-12500);
    expect(rec.exception.nextFileToOpen).toContain('Income / Settlement Statement');
  });

  it('detects cross-period adjustment when payout spans across calendar months', () => {
    const orderCsv = parseCsvText(
      `Order ID,Order Date,Total Amount\nORD-NOV,2026-11-28,600.00`,
      'orders.csv',
      80,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Payout Date,Payout Amount\nORD-NOV,2026-12-08,540.00`,
      'payouts.csv',
      80,
      'payout'
    );
    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0);

    expect(result.summary.crossPeriodCount).toBe(1);
    const rec = result.validRecords[0];
    expect(rec.isCrossPeriod).toBe(true);
    expect(rec.exception.code).toBe('cross_period_adjustment');
    expect(rec.crossPeriodReason).toContain('2026-11');
    expect(rec.crossPeriodReason).toContain('2026-12');
  });
});

describe('P0/P1 Golden Fixtures: Shopee, TikTok Shop, Lazada (Synthetic Mock — ข้อมูลสมมติ)', () => {
  it('reconciles Shopee golden fixture accurately including Bank Statement matching', () => {
    const { result } = runFixture(SHOPEE_GOLDEN_FIXTURE);
    expect(result.summary.matchedCount).toBe(3);
    expect(result.summary.mismatchCount).toBe(1);
    expect(result.summary.missingPayoutCount).toBe(1);
    expect(result.summary.missingOrderCount).toBe(1);
    expect(result.summary.invalidRowCount).toBe(2);
    expect(result.summary.duplicatePayoutCount).toBe(1);
    expect(result.summary.hasBankStatement).toBe(true);
    expect(result.summary.bankMatchedCount).toBe(1);

    const multiSku = result.validRecords.find((r) => r.displayKey === '261201SHP0002');
    expect(multiSku?.expectedSatang).toBe(85000);
    expect(multiSku?.multiSkuDeduped).toBe(true);
    expect(multiSku?.orderRowNumbers).toEqual([3, 4]);
  });

  it('reconciles TikTok Shop golden fixture accurately', () => {
    const { result } = runFixture(TIKTOK_GOLDEN_FIXTURE);
    expect(result.summary.matchedCount).toBe(3);
    expect(result.summary.mismatchCount).toBe(1);
    expect(result.summary.missingPayoutCount).toBe(1);
    expect(result.summary.missingOrderCount).toBe(1);
    expect(result.summary.invalidRowCount).toBe(1);
    expect(result.invalidRecords[0].invalidReason).toBe('scientific_notation');
  });

  it('reconciles Lazada golden fixture accurately', () => {
    const { result } = runFixture(LAZADA_GOLDEN_FIXTURE);
    expect(result.summary.matchedCount).toBe(2);
    expect(result.summary.mismatchCount).toBe(1);
    expect(result.summary.missingPayoutCount).toBe(1);
    expect(result.summary.missingOrderCount).toBe(1);
    expect(result.summary.invalidRowCount).toBe(2);
    expect(result.summary.duplicatePayoutCount).toBe(1);

    const multiSku = result.validRecords.find((r) => r.displayKey === 'LAZ9088123401');
    expect(multiSku?.expectedSatang).toBe(60000);
    expect(multiSku?.status).toBe('matched');
  });
});

describe('P0/P1 Invariant Tests: Financial Consistency & Export Parity', () => {
  const fixtures: GoldenFixture[] = [
    SHOPEE_GOLDEN_FIXTURE,
    TIKTOK_GOLDEN_FIXTURE,
    LAZADA_GOLDEN_FIXTURE,
    {
      platform: 'Shopee',
      orderFileName: DEMO_ORDER_FILENAME,
      payoutFileName: DEMO_PAYOUT_FILENAME,
      orderCsv: DEMO_ORDER_CSV,
      payoutCsv: DEMO_PAYOUT_CSV,
      bankFileName: DEMO_BANK_FILENAME,
      bankCsv: DEMO_BANK_STATEMENT_CSV,
    },
  ];

  it.each(fixtures)(
    '[$platform] pending orders NEVER count toward realized/proven payout',
    (fixture) => {
      const { result } = runFixture(fixture);
      const pendingRecords = result.validRecords.filter((r) => r.status === 'missing_payout');
      const sumPending = pendingRecords.reduce((s, r) => s + r.expectedSatang, 0);

      expect(result.summary.estimatedOrderSatang).toBe(sumPending);
      for (const p of pendingRecords) {
        expect(p.actualSatang).toBe(0);
        expect(p.provenSatang).toBe(0);
        expect(p.evidenceTier).toBe('estimated');
      }
      expect(result.summary.totalPayoutSatang).toBe(
        result.summary.provenPayoutSatang + result.summary.missingOrderPayoutSatang
      );
    }
  );

  it.each(fixtures)(
    '[$platform] exported CSV column sums equal screen KPI totals across all 4 tiers',
    (fixture) => {
      const { result } = runFixture(fixture);
      const csvText = generateReconciliationCsv(result.records);
      const exported = sumExportedCsvColumns(csvText);

      expect(exported.rowCount).toBe(result.summary.totalExportRecords);
      expect(exported.orderSatang).toBe(result.summary.totalOrderSatang);
      expect(exported.payoutSatang).toBe(result.summary.totalPayoutSatang);
      expect(exported.diffSatang).toBe(result.summary.totalDiffSatang);
      expect(exported.provenSatang).toBe(result.summary.provenPayoutSatang);
      expect(exported.estimatedSatang).toBe(result.summary.estimatedOrderSatang);
      expect(exported.missingSatang).toBe(result.summary.missingExposureSatang);
      expect(exported.invalidSatang).toBe(result.summary.invalidTotalSatang);

      if (fixture.orderFileName !== DEMO_ORDER_FILENAME) {
        expect(exported.tiers.has('proven')).toBe(true);
        expect(exported.tiers.has('estimated')).toBe(true);
        expect(exported.tiers.has('missing')).toBe(true);
        expect(exported.tiers.has('invalid')).toBe(true);
      }
    }
  );

  it.each(fixtures)(
    '[$platform] settlement totals equal total valid payout without double-counting',
    (fixture) => {
      const { result } = runFixture(fixture);
      const sumSettlements = result.settlements.reduce(
        (s, stl) => s + stl.netSettlementSatang,
        0
      );
      expect(sumSettlements).toBe(result.summary.totalPayoutSatang);
    }
  );

  it.each(fixtures)(
    '[$platform] record counts partition cleanly without overlap or leakage',
    (fixture) => {
      const { result } = runFixture(fixture);
      const s = result.summary;

      expect(s.matchedCount + s.mismatchCount + s.missingPayoutCount + s.missingOrderCount).toBe(
        s.totalRecords
      );
      expect(s.provenCount + s.estimatedCount + s.missingCount).toBe(s.totalRecords);
      expect(s.totalRecords + s.invalidRowCount).toBe(s.totalExportRecords);
      expect(s.totalOrderSatang).toBe(s.provenOrderSatang + s.estimatedOrderSatang);
    }
  );
});

describe('P2 Unit & Scale Tests: Multi-File XLSX/CSV Merge, Recipes, Drift, Exports & Large Batches', () => {
  it('parses XLSX workbook and merges multiple files with differing schemas with explainable rules & provenance', () => {
    // 1) Primary CSV file (Shopee-style headers)
    const csvFile = parseCsvText(
      `Order ID,Total Amount,Order Date\nORD-101,500.00,2026-12-01`,
      'orders_week1.csv',
      100,
      'order'
    );

    // 2) Secondary XLSX file (different semantic column names + file-specific column)
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Order SN', 'Grand Total', 'Created Time', 'Campaign Channel'],
      ['ORD-102', '750.50', '2026-12-02', 'Live'],
      ['ORD-103', '200.00', '2026-12-03', 'Flash Sale'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Orders_Dec');
    const xlsxArray = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const xlsxFile = parseSpreadsheetBuffer(
      xlsxArray,
      'orders_week2.xlsx',
      xlsxArray.byteLength,
      'order'
    );

    expect(xlsxFile.fatalError).toBeUndefined();
    expect(xlsxFile.format).toBe('xlsx');
    expect(xlsxFile.sheetName).toBe('Orders_Dec');
    expect(xlsxFile.rows).toHaveLength(2);

    const merged = mergeParsedFiles([csvFile, xlsxFile], 'order');
    expect(merged).not.toBeNull();
    expect(merged!.rows).toHaveLength(3);
    expect(merged!.headers).toContain('Order ID');
    expect(merged!.headers).toContain('Total Amount');
    expect(merged!.headers).toContain('Campaign Channel');

    // Verify semantic alias rules & file-specific column explanation
    const rules = merged!.mergeReport?.rules ?? [];
    expect(
      rules.some(
        (r) =>
          r.ruleType === 'semantic_alias' &&
          r.sourceHeader === 'Order SN' &&
          r.targetHeader === 'Order ID'
      )
    ).toBe(true);
    expect(
      rules.some(
        (r) =>
          r.ruleType === 'semantic_alias' &&
          r.sourceHeader === 'Grand Total' &&
          r.targetHeader === 'Total Amount'
      )
    ).toBe(true);
    expect(
      rules.some(
        (r) =>
          r.ruleType === 'file_specific_column' &&
          r.sourceHeader === 'Campaign Channel' &&
          r.sourceFile === 'orders_week2.xlsx'
      )
    ).toBe(true);

    // Verify provenance preserved on merged rows
    expect(merged!.rows[0].sourceFile).toBe('orders_week1.csv');
    expect(merged!.rows[0].originalRowNumber).toBe(2);
    expect(merged!.rows[1].sourceFile).toBe('orders_week2.xlsx');
    expect(merged!.rows[1].originalRowNumber).toBe(2);
    expect(merged!.rows[1].data['Order ID']).toBe('ORD-102');
    expect(merged!.rows[1].data['Total Amount']).toBe('750.50');
    expect(merged!.rows[1].data['Campaign Channel']).toBe('Live');
  });

  it('detects Schema Drift against a saved MappingRecipe and safely preserves surviving mapped columns', () => {
    const orderCsvPrev = parseCsvText(
      `Order ID,Total Amount,Order Date,Order Status\nO1,100.00,2026-11-01,Completed`,
      'nov_orders.csv',
      80,
      'order'
    );
    const payoutCsvPrev = parseCsvText(
      `Order ID,Settlement ID,Payout Date,Payout Amount,Platform Fee\nO1,STL-1,2026-11-05,90.00,-10.00`,
      'nov_payout.csv',
      100,
      'payout'
    );
    const prevMapping = autoDetectMapping(orderCsvPrev, payoutCsvPrev);

    const recipe: MappingRecipe = {
      id: 'rcp-monthly-1',
      name: 'Shopee Monthly Standard',
      mapping: prevMapping,
      toleranceSatang: 100,
      schemaSignature: {
        orderHeaders: orderCsvPrev.headers,
        payoutHeaders: payoutCsvPrev.headers,
        bankHeaders: [],
      },
      createdAt: 1000,
      updatedAt: 1000,
    };

    // Next month: Order renamed `Total Amount` -> `Buyer Paid`, Payout added `Live Commission` and removed `Platform Fee`
    const nextOrderHeaders = ['Order ID', 'Buyer Paid', 'Order Date', 'Order Status'];
    const nextPayoutHeaders = ['Order ID', 'Settlement ID', 'Payout Date', 'Payout Amount', 'Live Commission'];

    const drift = detectSchemaDrift(recipe, nextOrderHeaders, nextPayoutHeaders, []);
    expect(drift.hasDrift).toBe(true);
    expect(drift.missingMappedColumns.map((m) => m.expectedCol)).toContain('Total Amount');
    expect(drift.missingMappedColumns.map((m) => m.expectedCol)).toContain('Platform Fee');
    expect(drift.addedColumns.order).toEqual(['Buyer Paid']);
    expect(drift.removedColumns.order).toEqual(['Total Amount']);
    expect(drift.addedColumns.payout).toEqual(['Live Commission']);
    expect(drift.removedColumns.payout).toEqual(['Platform Fee']);

    const applied = applyRecipeToCurrentHeaders(recipe, nextOrderHeaders, nextPayoutHeaders, []);
    expect(applied.orderKeyCol).toBe('Order ID');
    expect(applied.orderAmountCol).toBe(''); // Disappeared column cleared cleanly
    expect(applied.payoutAmountCol).toBe('Payout Amount');
    expect(applied.breakdownCols.platformFeeSatang).toBe('');
  });

  it('generates accurate Cleaned Export, Error Report, Unmatched Report, and Claim Packet CSVs', () => {
    const { result } = runFixture(SHOPEE_GOLDEN_FIXTURE);

    // 1. Cleaned Export excludes invalid rows and matches valid summary totals
    const cleanedCsv = generateCleanedExportCsv(result);
    const cleanedTotals = sumExportedCsvColumns(cleanedCsv);
    expect(cleanedTotals.rowCount).toBe(result.validRecords.length);
    expect(cleanedTotals.invalidSatang).toBe(0);
    expect(cleanedTotals.orderSatang).toBe(result.summary.totalOrderSatang);
    expect(cleanedTotals.payoutSatang).toBe(result.summary.totalPayoutSatang);

    // 2. Error Report contains all quarantined invalid records
    const errorCsv = generateErrorReportCsv(result);
    const parsedErrors = parseCsvText(errorCsv, 'error-report.csv', errorCsv.length, 'order');
    expect(parsedErrors.fatalError).toBeUndefined();
    expect(parsedErrors.rows.length).toBeGreaterThanOrEqual(result.invalidRecords.length);

    // 3. Unmatched Report contains all non-matched valid records
    const unmatchedCsv = generateUnmatchedCsv(result);
    const parsedUnmatched = parseCsvText(unmatchedCsv, 'unmatched.csv', unmatchedCsv.length, 'order');
    const expectedUnmatchedCount = result.validRecords.filter((r) => r.status !== 'matched').length;
    expect(parsedUnmatched.rows).toHaveLength(expectedUnmatchedCount);

    // 4. Claim Packet contains claimable shortfalls, missing payouts & bank discrepancies
    const claimCsv = generateClaimPacketCsv(result);
    const parsedClaim = parseCsvText(claimCsv, 'claim-packet.csv', claimCsv.length, 'order');
    const claimableOrdersCount = result.validRecords.filter(
      (r) => r.status === 'missing_payout' || (r.status === 'mismatch' && r.diffSatang < 0)
    ).length;
    const bankDiscrepanciesCount = result.summary.hasBankStatement
      ? result.settlements.filter(
          (s) =>
            s.bankMatchStatus === 'partial_credit' ||
            s.bankMatchStatus === 'bank_mismatch' ||
            s.bankMatchStatus === 'ambiguous_amount_date' ||
            (s.bankMatchStatus === 'missing_in_bank' && s.netSettlementSatang > 0)
        ).length
      : 0;
    expect(parsedClaim.rows).toHaveLength(claimableOrdersCount + bankDiscrepanciesCount);
    expect(claimCsv).toContain('CLM-0001');
  });

  it('processes 12,000 rows cleanly via workerClient fallback without dropping or miscounting records', async () => {
    const orderLines = ['Order ID,Total Amount,Order Date'];
    const payoutLines = ['Order ID,Settlement ID,Payout Date,Payout Amount'];

    const totalOrders = 6000;
    for (let i = 1; i <= totalOrders; i++) {
      const id = `ORD-SCALE-${String(i).padStart(5, '0')}`;
      orderLines.push(`${id},100.00,2026-12-01`);
      if (i <= 5900) {
        // 5,900 matched, 100 pending payout
        const payoutAmt = i <= 5850 ? '100.00' : '85.00'; // 50 mismatches (-15.00 each)
        payoutLines.push(`${id},STL-BATCH-${Math.ceil(i / 500)},2026-12-05,${payoutAmt}`);
      }
    }

    const orderCsv = parseCsvText(orderLines.join('\n'), 'scale_orders.csv', 300000, 'order');
    const payoutCsv = parseCsvText(payoutLines.join('\n'), 'scale_payouts.csv', 300000, 'payout');
    const mapping = autoDetectMapping(orderCsv, payoutCsv);

    const result = await reconcileInWorker(orderCsv, payoutCsv, mapping, 0, null);
    expect(result.summary.totalRecords).toBe(6000);
    expect(result.summary.matchedCount).toBe(5850);
    expect(result.summary.mismatchCount).toBe(50);
    expect(result.summary.missingPayoutCount).toBe(100);
    expect(result.summary.totalOrderSatang).toBe(6000 * 10000);
    expect(result.summary.provenPayoutSatang).toBe(5850 * 10000 + 50 * 8500);
    expect(result.summary.estimatedOrderSatang).toBe(100 * 10000);
  });
});
