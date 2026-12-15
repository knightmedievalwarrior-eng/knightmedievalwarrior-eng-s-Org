/**
 * Synthetic mock fixture contract tests (ข้อมูลสมมติสำหรับทดสอบ — ไม่ใช่ข้อมูลจริงของร้านค้าหรือลูกค้า).
 */
import { describe, expect, it } from 'vitest';
import shopeeBankRaw from '../../data/fixtures/shopee/bank.csv?raw';
import shopeeExpected from '../../data/fixtures/shopee/expected.json';
import shopeeOrderRaw from '../../data/fixtures/shopee/order.csv?raw';
import shopeePayoutRaw from '../../data/fixtures/shopee/payout.csv?raw';
import tiktokExpected from '../../data/fixtures/tiktok/expected.json';
import tiktokOrderRaw from '../../data/fixtures/tiktok/order.csv?raw';
import tiktokPayoutRaw from '../../data/fixtures/tiktok/payout.csv?raw';
import lazadaExpected from '../../data/fixtures/lazada/expected.json';
import lazadaOrderRaw from '../../data/fixtures/lazada/order.csv?raw';
import lazadaPayoutRaw from '../../data/fixtures/lazada/payout.csv?raw';
import type {
  BreakdownFieldKey,
  DeductionType,
  InvalidReason,
  ReconcileResult,
} from '../../types/reconciliation';
import {
  generateReconciliationCsv,
  generateSettlementCsv,
  parseCsvText,
  parseMoneyToSatang,
} from '../csvParser';
import { generateCleanedExportCsv } from '../exportGenerators';
import {
  autoDetectMapping,
  reconcileData,
  summarizeObservedDeductions,
} from '../reconcileEngine';

interface ExpectedSettlement {
  settlementId: string;
  orderCount: number;
  payoutRowCount: number;
  netSettlementSatang: number;
  bankMatchStatus: string;
  bankMatchedSatang: number;
  bankDiffSatang: number;
}

interface ExpectedFixtureContract {
  platform: string;
  validOrderCount: number;
  validRecordCount: number;
  totalValidPayoutLegs: number;
  invalidRowCount: number;
  duplicatePayoutCount: number;
  totalOrderSatang: number;
  provenOrderSatang: number;
  estimatedOrderSatang: number;
  totalPayoutSatang: number;
  provenPayoutSatang: number;
  missingOrderPayoutSatang: number;
  mismatchShortfallSatang: number;
  missingExposureSatang: number;
  invalidOrderSatang: number;
  invalidPayoutSatang: number;
  invalidTotalSatang: number;
  matchedCount: number;
  mismatchCount: number;
  missingPayoutCount: number;
  missingOrderCount: number;
  partialRefundCount: number;
  unknownExceptionCount: number;
  unknownExceptionKeys: string[];
  breakdownSatang: Record<Exclude<BreakdownFieldKey, 'observedFields'>, number>;
  granularDeductionsSatang: Partial<Record<DeductionType, number>>;
  hasBankStatement: boolean;
  bankMatchedCount: number;
  bankPartialCreditCount: number;
  bankAmbiguousCount: number;
  bankMismatchCount: number;
  bankMissingCount: number;
  totalBankMatchedSatang: number;
  unmatchedBankLineCount: number;
  unmatchedBankSatang: number;
  settlements: ExpectedSettlement[];
  invalidReasonCounts: Partial<Record<InvalidReason, number>>;
}

interface LoadedFixtureCase {
  name: string;
  orderCsvText: string;
  payoutCsvText: string;
  bankCsvText?: string;
  expected: ExpectedFixtureContract;
}

const FIXTURE_CASES: LoadedFixtureCase[] = [
  {
    name: 'shopee',
    orderCsvText: shopeeOrderRaw,
    payoutCsvText: shopeePayoutRaw,
    bankCsvText: shopeeBankRaw,
    expected: shopeeExpected as ExpectedFixtureContract,
  },
  {
    name: 'tiktok',
    orderCsvText: tiktokOrderRaw,
    payoutCsvText: tiktokPayoutRaw,
    expected: tiktokExpected as ExpectedFixtureContract,
  },
  {
    name: 'lazada',
    orderCsvText: lazadaOrderRaw,
    payoutCsvText: lazadaPayoutRaw,
    expected: lazadaExpected as ExpectedFixtureContract,
  },
];

function executeFixtureCase(item: LoadedFixtureCase): {
  result: ReconcileResult;
  validOrderCount: number;
} {
  const orderCsv = parseCsvText(
    item.orderCsvText,
    `${item.name}/order.csv`,
    item.orderCsvText.length,
    'order'
  );
  const payoutCsv = parseCsvText(
    item.payoutCsvText,
    `${item.name}/payout.csv`,
    item.payoutCsvText.length,
    'payout'
  );
  const bankCsv = item.bankCsvText
    ? parseCsvText(
        item.bankCsvText,
        `${item.name}/bank.csv`,
        item.bankCsvText.length,
        'bank'
      )
    : null;

  expect(orderCsv.fatalError).toBeUndefined();
  expect(payoutCsv.fatalError).toBeUndefined();
  if (bankCsv) expect(bankCsv.fatalError).toBeUndefined();

  const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
  const result = reconcileData(orderCsv, payoutCsv, mapping, 1, bankCsv);
  const validOrderCount = result.validRecords.filter(
    (r) => r.orderRowNumbers.length > 0
  ).length;

  return { result, validOrderCount };
}

function sumExportedCsv(csvText: string) {
  const parsed = parseCsvText(csvText, 'exported.csv', csvText.length, 'order');
  expect(parsed.fatalError).toBeUndefined();
  let orderSatang = 0;
  let payoutSatang = 0;
  let diffSatang = 0;
  let provenSatang = 0;
  let estimatedSatang = 0;
  let missingSatang = 0;
  let invalidSatang = 0;

  for (const row of parsed.rows) {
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
  };
}

describe('Step 4: Synthetic Seller-Schema Golden Fixtures (ข้อมูลสมมติ) & Expected Contracts', () => {
  it.each(FIXTURE_CASES)(
    '[$expected.platform] matches all expected.json metrics, granular fees, settlements, bank statuses, unknowns & invalid reasons',
    (item) => {
      const { expected } = item;
      const { result, validOrderCount } = executeFixtureCase(item);
      const s = result.summary;

      expect(validOrderCount).toBe(expected.validOrderCount);
      expect(s.totalRecords).toBe(expected.validRecordCount);
      expect(s.invalidRowCount).toBe(expected.invalidRowCount);
      expect(s.duplicatePayoutCount).toBe(expected.duplicatePayoutCount);

      const totalValidPayoutLegs = result.validRecords.reduce(
        (sum, r) => sum + r.payoutLegs.length,
        0
      );
      expect(totalValidPayoutLegs).toBe(expected.totalValidPayoutLegs);

      // Monetary contract assertions
      expect(s.totalOrderSatang).toBe(expected.totalOrderSatang);
      expect(s.provenOrderSatang).toBe(expected.provenOrderSatang);
      expect(s.estimatedOrderSatang).toBe(expected.estimatedOrderSatang);
      expect(s.totalPayoutSatang).toBe(expected.totalPayoutSatang);
      expect(s.provenPayoutSatang).toBe(expected.provenPayoutSatang);
      expect(s.missingOrderPayoutSatang).toBe(expected.missingOrderPayoutSatang);
      expect(s.mismatchShortfallSatang).toBe(expected.mismatchShortfallSatang);
      expect(s.missingExposureSatang).toBe(expected.missingExposureSatang);
      expect(s.invalidOrderSatang).toBe(expected.invalidOrderSatang);
      expect(s.invalidPayoutSatang).toBe(expected.invalidPayoutSatang);
      expect(s.invalidTotalSatang).toBe(expected.invalidTotalSatang);

      // Status counts & unknown keys
      expect(s.matchedCount).toBe(expected.matchedCount);
      expect(s.mismatchCount).toBe(expected.mismatchCount);
      expect(s.missingPayoutCount).toBe(expected.missingPayoutCount);
      expect(s.missingOrderCount).toBe(expected.missingOrderCount);
      expect(s.partialRefundCount).toBe(expected.partialRefundCount);
      expect(s.unknownExceptionCount).toBe(expected.unknownExceptionCount);

      const actualUnknownKeys = result.validRecords
        .filter((r) => r.exception.code === 'unknown')
        .map((r) => r.displayKey)
        .sort();
      expect(actualUnknownKeys).toEqual([...expected.unknownExceptionKeys].sort());

      // Breakdown totals (13 fields)
      for (const [field, expVal] of Object.entries(expected.breakdownSatang)) {
        expect(s.breakdownTotals[field as BreakdownFieldKey]).toBe(expVal);
      }

      // Granular deduction totals rolled up from ObservedDeduction[]
      const granularTotals: Partial<Record<DeductionType, number>> = {};
      for (const rec of result.validRecords) {
        for (const d of rec.observedDeductions) {
          granularTotals[d.type] = (granularTotals[d.type] ?? 0) + d.normalizedSatang;
        }
      }
      expect(granularTotals).toEqual(expected.granularDeductionsSatang);

      // Settlement groups & bank match statuses
      expect(s.hasBankStatement).toBe(expected.hasBankStatement);
      expect(s.bankMatchedCount).toBe(expected.bankMatchedCount);
      expect(s.bankPartialCreditCount).toBe(expected.bankPartialCreditCount);
      expect(s.bankAmbiguousCount).toBe(expected.bankAmbiguousCount);
      expect(s.bankMismatchCount).toBe(expected.bankMismatchCount);
      expect(s.bankMissingCount).toBe(expected.bankMissingCount);
      expect(s.totalBankMatchedSatang).toBe(expected.totalBankMatchedSatang);
      expect(s.unmatchedBankLineCount).toBe(expected.unmatchedBankLineCount);
      expect(s.unmatchedBankSatang).toBe(expected.unmatchedBankSatang);

      const actualSettlements = result.settlements.map((stl) => ({
        settlementId: stl.settlementId,
        orderCount: stl.orderCount,
        payoutRowCount: stl.payoutRowCount,
        netSettlementSatang: stl.netSettlementSatang,
        bankMatchStatus: stl.bankMatchStatus,
        bankMatchedSatang: stl.bankMatchedSatang,
        bankDiffSatang: stl.bankDiffSatang,
      }));
      expect(actualSettlements).toEqual(expected.settlements);

      // Invalid reason breakdown
      const reasonCounts: Partial<Record<InvalidReason, number>> = {};
      for (const inv of result.invalidRecords) {
        const reason = inv.invalidReason;
        if (reason) reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
      }
      expect(reasonCounts).toEqual(expected.invalidReasonCounts);
    }
  );
});

describe('Step 4: Scenario Matrix & Core Accounting Invariants', () => {
  it.each(FIXTURE_CASES)(
    '[$expected.platform] invariant: no payout row is double-counted and no bank line matches multiple settlements',
    (item) => {
      const { result } = executeFixtureCase(item);

      // 1. Every valid payout leg is counted once across records AND once across settlements
      const recordPayoutLegs = result.validRecords.reduce(
        (sum, r) => sum + r.payoutLegs.length,
        0
      );
      const settlementPayoutRows = result.settlements.reduce(
        (sum, stl) => sum + stl.payoutRowCount,
        0
      );
      expect(settlementPayoutRows).toBe(recordPayoutLegs);

      const sumSettlementNet = result.settlements.reduce(
        (sum, stl) => sum + stl.netSettlementSatang,
        0
      );
      expect(sumSettlementNet).toBe(result.summary.totalPayoutSatang);

      // Check each valid payout (side, rowNumber) appears in exactly one settlement & one record
      const seenRecordRows = new Set<number>();
      for (const r of result.validRecords) {
        for (const rowNum of r.payoutRowNumbers) {
          expect(seenRecordRows.has(rowNum)).toBe(false);
          seenRecordRows.add(rowNum);
        }
      }

      // 2. Every matched bank line rowNumber is assigned to at most ONE settlement
      const seenBankRowNumbers = new Set<number>();
      for (const stl of result.settlements) {
        for (const bl of stl.matchedBankLines) {
          expect(seenBankRowNumbers.has(bl.rowNumber)).toBe(false);
          seenBankRowNumbers.add(bl.rowNumber);
        }
      }
      for (const ubl of result.unmatchedBankLines) {
        expect(seenBankRowNumbers.has(ubl.rowNumber)).toBe(false);
      }
    }
  );

  it.each(FIXTURE_CASES)(
    '[$expected.platform] invariant: pending orders never count as realized payout & export matches screen summary',
    (item) => {
      const { result } = executeFixtureCase(item);
      const pending = result.validRecords.filter((r) => r.status === 'missing_payout');
      expect(pending.length).toBeGreaterThan(0);

      for (const p of pending) {
        expect(p.evidenceTier).toBe('estimated');
        expect(p.provenSatang).toBe(0);
        expect(p.actualSatang).toBe(0);
        expect(p.estimatedSatang).toBe(p.expectedSatang);
      }
      expect(result.summary.provenPayoutSatang).toBe(
        result.summary.totalPayoutSatang - result.summary.missingOrderPayoutSatang
      );

      // Export parity: Full CSV === summary, Cleaned CSV === valid summary
      const fullExport = sumExportedCsv(generateReconciliationCsv(result.records));
      expect(fullExport.rowCount).toBe(result.summary.totalExportRecords);
      expect(fullExport.orderSatang).toBe(result.summary.totalOrderSatang);
      expect(fullExport.payoutSatang).toBe(result.summary.totalPayoutSatang);
      expect(fullExport.diffSatang).toBe(result.summary.totalDiffSatang);
      expect(fullExport.provenSatang).toBe(result.summary.provenPayoutSatang);
      expect(fullExport.estimatedSatang).toBe(result.summary.estimatedOrderSatang);
      expect(fullExport.missingSatang).toBe(result.summary.missingExposureSatang);
      expect(fullExport.invalidSatang).toBe(result.summary.invalidTotalSatang);

      const cleanedExport = sumExportedCsv(generateCleanedExportCsv(result));
      expect(cleanedExport.rowCount).toBe(result.summary.totalRecords);
      expect(cleanedExport.invalidSatang).toBe(0);
      expect(cleanedExport.orderSatang).toBe(result.summary.totalOrderSatang);
      expect(cleanedExport.payoutSatang).toBe(result.summary.totalPayoutSatang);

      // Settlement CSV parity
      const stlCsv = generateSettlementCsv(result.settlements);
      const parsedStl = parseCsvText(stlCsv, 'stl.csv', stlCsv.length, 'payout');
      expect(parsedStl.rows).toHaveLength(result.settlements.length);
    }
  );

  it.each(FIXTURE_CASES)(
    '[$expected.platform] invariant: breakdown + residual equals diffSatang per financial contract',
    (item) => {
      const { result } = executeFixtureCase(item);

      for (const rec of result.validRecords) {
        // Breakdown must strictly equal rollup of observedDeductions
        const rollup = summarizeObservedDeductions(rec.observedDeductions);
        for (const key of Object.keys(rollup) as Array<keyof typeof rollup>) {
          if (key === 'observedFields') continue;
          expect(rec.breakdown[key as BreakdownFieldKey]).toBe(
            rollup[key as BreakdownFieldKey]
          );
        }

        if (rec.status === 'matched' || rec.status === 'mismatch') {
          const breakdownSignedSum =
            rec.breakdown.sellerDiscountSatang +
            rec.breakdown.platformDiscountSatang +
            rec.breakdown.voucherSubsidySatang +
            rec.breakdown.shippingChargedSatang +
            rec.breakdown.shippingSubsidySatang +
            rec.breakdown.campaignFeeSatang +
            rec.breakdown.platformFeeSatang +
            rec.breakdown.adsSatang +
            rec.breakdown.refundSatang +
            rec.breakdown.returnSatang +
            rec.breakdown.adjustmentSatang +
            rec.breakdown.taxSatang;

          // Partial refund legs without separate deduction rows still explain diffSatang via negative legs
          const hasOnlyLegExplanation =
            rec.exception.code === 'partial_refund' &&
            breakdownSignedSum === 0 &&
            rec.payoutLegs.some((l) => l.amountSatang < 0);

          if (!hasOnlyLegExplanation) {
            expect(breakdownSignedSum + rec.exception.unexplainedSatang).toBe(rec.diffSatang);
          }
        } else if (rec.status === 'missing_payout') {
          expect(rec.exception.unexplainedSatang).toBe(rec.expectedSatang);
        } else if (rec.status === 'missing_order') {
          expect(rec.exception.unexplainedSatang).toBe(rec.actualSatang);
        }
      }
    }
  );

  it('invariant: invalid/blank/text amount is NEVER silently treated as 0.00 even when order is 0.00', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nORD-GENUINE-ZERO,0.00\nORD-BLANK-PAYOUT,0.00\nORD-TEXT-PAYOUT,0.00`,
      'orders.csv',
      120,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Payout Amount\nORD-GENUINE-ZERO,0.00\nORD-BLANK-PAYOUT,\nORD-TEXT-PAYOUT,N/A`,
      'payouts.csv',
      120,
      'payout'
    );
    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0);

    // Only ORD-GENUINE-ZERO may be matched at 0.00
    const zeroRec = result.validRecords.find((r) => r.displayKey === 'ORD-GENUINE-ZERO');
    expect(zeroRec?.status).toBe('matched');
    expect(zeroRec?.actualSatang).toBe(0);

    // ORD-BLANK-PAYOUT and ORD-TEXT-PAYOUT remain missing_payout on order side + quarantined as invalid_amount on payout side
    expect(result.summary.matchedCount).toBe(1);
    expect(result.summary.missingPayoutCount).toBe(2);
    expect(result.invalidRecords).toHaveLength(2);
    expect(result.invalidRecords.map((r) => r.invalidReason)).toEqual([
      'invalid_amount',
      'invalid_amount',
    ]);
  });

  it('invariant: 1 bank deposit line cannot satisfy 2 equal-amount settlements without Settlement IDs (marked ambiguous instead of guessing)', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nO1,500.00\nO2,500.00`,
      'orders.csv',
      60,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Settlement ID,Payout Date,Payout Amount\nO1,STL-E1,2026-12-05,500.00\nO2,STL-E2,2026-12-06,500.00`,
      'payouts.csv',
      120,
      'payout'
    );
    const bankCsv = parseCsvText(
      `Date,Description,Credit\n2026-12-06,GENERIC BANK BATCH TRANSFER,500.00`,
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
    expect(result.settlements.every((s) => s.bankMatchStatus === 'ambiguous_amount_date')).toBe(
      true
    );
  });

  it('invariant: changing mapping produces explainable changes across multi-SKU mode, amount column & fee evidence', () => {
    const orderCsv = parseCsvText(shopeeOrderRaw, 'shopee/order.csv', shopeeOrderRaw.length, 'order');
    const payoutCsv = parseCsvText(shopeePayoutRaw, 'shopee/payout.csv', shopeePayoutRaw.length, 'payout');
    const bankCsv = parseCsvText(shopeeBankRaw, 'shopee/bank.csv', shopeeBankRaw.length, 'bank');

    const baseMapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
    const baseResult = reconcileData(orderCsv, payoutCsv, baseMapping, 1, bankCsv);

    // 1) Switching orderMultiRowMode from 'auto' (dedupe 850.00) to 'sum' (850 + 850 = 1,700.00)
    const sumMapping = { ...baseMapping, orderMultiRowMode: 'sum' as const };
    const sumResult = reconcileData(orderCsv, payoutCsv, sumMapping, 1, bankCsv);

    const baseShp2 = baseResult.validRecords.find((r) => r.displayKey === '261201SHP0002')!;
    const sumShp2 = sumResult.validRecords.find((r) => r.displayKey === '261201SHP0002')!;
    expect(baseShp2.expectedSatang).toBe(85000);
    expect(baseShp2.multiSkuDeduped).toBe(true);
    expect(sumShp2.expectedSatang).toBe(170000);
    expect(sumShp2.multiSkuDeduped).toBe(false);
    expect(sumResult.summary.totalOrderSatang - baseResult.summary.totalOrderSatang).toBe(85000);

    // 2) Removing fee breakdown columns shifts explained fees into unexplained 'unknown' contractually
    const noBreakdownMapping = {
      ...baseMapping,
      breakdownCols: {
        ...baseMapping.breakdownCols,
        platformFeeSatang: '',
        campaignFeeSatang: '',
        taxSatang: '',
      },
    };
    const noBreakdownResult = reconcileData(orderCsv, payoutCsv, noBreakdownMapping, 1, bankCsv);
    const noFeeShp2 = noBreakdownResult.validRecords.find((r) => r.displayKey === '261201SHP0002')!;
    expect(baseShp2.exception.code).toBe('fee_and_commission_deduction');
    expect(baseShp2.exception.unexplainedSatang).toBe(0);
    expect(noFeeShp2.exception.code).toBe('unknown');
    expect(noFeeShp2.exception.unexplainedSatang).toBe(-6200);
    expect(noBreakdownResult.summary.unknownExceptionCount).toBe(
      baseResult.summary.unknownExceptionCount + 1
    );

    // 3) Switching TikTok orderAmountCol between Order Amount (750 deduped) and SKU Subtotal After Discount
    const ttOrderCsv = parseCsvText(tiktokOrderRaw, 'tiktok/order.csv', tiktokOrderRaw.length, 'order');
    const ttPayoutCsv = parseCsvText(tiktokPayoutRaw, 'tiktok/payout.csv', tiktokPayoutRaw.length, 'payout');
    const ttBaseMapping = autoDetectMapping(ttOrderCsv, ttPayoutCsv);
    const ttAltMapping = { ...ttBaseMapping, orderAmountCol: 'SKU Subtotal After Discount' };
    const ttBaseRes = reconcileData(ttOrderCsv, ttPayoutCsv, ttBaseMapping, 1);
    const ttAltRes = reconcileData(ttOrderCsv, ttPayoutCsv, ttAltMapping, 1);

    const ttBase002 = ttBaseRes.validRecords.find((r) => r.displayKey === '576890123456789002')!;
    const ttAlt002 = ttAltRes.validRecords.find((r) => r.displayKey === '576890123456789002')!;
    expect(ttBase002.multiSkuDeduped).toBe(true);
    expect(ttBase002.expectedSatang).toBe(75000);
    // SKU Subtotal sums 500.00 + 250.00 = 750.00 without order-total deduplication
    expect(ttAlt002.multiSkuDeduped).toBe(false);
    expect(ttAlt002.expectedSatang).toBe(75000);
  });
});
