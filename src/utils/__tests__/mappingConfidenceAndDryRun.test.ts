import { describe, expect, it } from 'vitest';
import shopeeBankRaw from '../../data/fixtures/shopee/bank.csv?raw';
import shopeeOrderRaw from '../../data/fixtures/shopee/order.csv?raw';
import shopeePayoutRaw from '../../data/fixtures/shopee/payout.csv?raw';
import tiktokOrderRaw from '../../data/fixtures/tiktok/order.csv?raw';
import tiktokPayoutRaw from '../../data/fixtures/tiktok/payout.csv?raw';
import lazadaOrderRaw from '../../data/fixtures/lazada/order.csv?raw';
import lazadaPayoutRaw from '../../data/fixtures/lazada/payout.csv?raw';
import {
  DEMO_BANK_STATEMENT_CSV,
  DEMO_ORDER_CSV,
  DEMO_PAYOUT_CSV,
} from '../../data/demoDataset';
import { parseCsvText } from '../csvParser';
import {
  assessColumnMapping,
  autoDetectMapping,
  reconcileData,
  runDryRunValidation,
} from '../reconcileEngine';
import type { ColumnMapping } from '../../types/reconciliation';

function makeBaseCsvs(
  orderText: string,
  payoutText: string,
  bankText?: string
) {
  const orderCsv = parseCsvText(orderText, 'order.csv', orderText.length, 'order');
  const payoutCsv = parseCsvText(
    payoutText,
    'payout.csv',
    payoutText.length,
    'payout'
  );
  const bankCsv = bankText
    ? parseCsvText(bankText, 'bank.csv', bankText.length, 'bank')
    : null;
  return { orderCsv, payoutCsv, bankCsv };
}

describe('Step 7: Mapping Confidence & Dry-Run Validation', () => {
  it('scores high confidence when exact strong aliases exist without competing candidates and >=90% rows parse cleanly', () => {
    const { orderCsv, payoutCsv } = makeBaseCsvs(
      [
        'Order ID,Total Amount,Order Date,Order Status',
        'ORD-1001,1500.00,2026-03-01,Completed',
        'ORD-1001,1500.00,2026-03-01,Completed',
        'ORD-1002,890.50,2026-03-02,Completed',
      ].join('\n'),
      [
        'Order ID,Total Released Amount,Payout Date,Settlement ID',
        'ORD-1001,1350.00,2026-03-05,STL-01',
        'ORD-1002,800.00,2026-03-05,STL-01',
      ].join('\n')
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, null);
    const assessments = assessColumnMapping(orderCsv, payoutCsv, null, mapping);

    const byField = Object.fromEntries(assessments.map((a) => [a.field, a]));
    expect(byField.orderKeyCol.confidence).toBe('high');
    expect(byField.orderKeyCol.parseRate).toBe(1);
    expect(byField.orderKeyCol.duplicateRate).toBeCloseTo(1 / 3, 2);
    expect(byField.orderKeyCol.sampleValues).toEqual(['ORD-1001', 'ORD-1002']);

    expect(byField.orderAmountCol.confidence).toBe('high');
    expect(byField.orderAmountCol.parseRate).toBe(1);
    expect(byField.orderAmountCol.sampleValues).toEqual(['1500.00', '890.50']);

    expect(byField.payoutKeyCol.confidence).toBe('high');
    expect(byField.payoutAmountCol.confidence).toBe('high');
    expect(byField.payoutSettlementIdCol.confidence).toBe('high');
  });

  it('scores medium confidence for partial alias, competing strong columns, or incomplete parseRate (0.3..0.89)', () => {
    // Case A: partial strong alias + competing strong alias + partial parseRate
    const { orderCsv, payoutCsv } = makeBaseCsvs(
      [
        'Channel Order ID,Reference ID,Order Amount,Order Date',
        'ORD-1,REF-1,100.00,2026-03-01',
        'ORD-2,REF-2,N/A,2026-03-02',
        'ORD-3,REF-3,300.00,2026-03-03',
        'ORD-4,REF-4,INVALID,2026-03-04',
      ].join('\n'),
      [
        'Order ID,Total Released Amount',
        'ORD-1,95.00',
        'ORD-3,280.00',
      ].join('\n')
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, null);
    const forcedPartialMapping: ColumnMapping = {
      ...mapping,
      orderKeyCol: 'Channel Order ID',
      orderAmountCol: 'Order Amount',
    };

    const assessments = assessColumnMapping(
      orderCsv,
      payoutCsv,
      null,
      forcedPartialMapping
    );
    const byField = Object.fromEntries(assessments.map((a) => [a.field, a]));

    // Partial strong alias ('channel order id' contains 'order id') + competing 'Reference ID'
    expect(byField.orderKeyCol.confidence).toBe('medium');
    expect(byField.orderKeyCol.reasons.some((r) => r.includes('Reference ID'))).toBe(
      true
    );

    // Exact strong alias 'Order Amount' but parseRate = 2/4 = 0.5 (< 0.9, >= 0.3) -> medium
    expect(byField.orderAmountCol.confidence).toBe('medium');
    expect(byField.orderAmountCol.parseRate).toBe(0.5);
    // Surfaces invalid sample value alongside valid amounts so user catches bad rows visually
    expect(byField.orderAmountCol.sampleValues).toContain('N/A');
    expect(byField.orderAmountCol.sampleValues).toContain('100.00');
  });

  it('scores low confidence for broad keyword headers or manual non-alias headers that still parse', () => {
    const { orderCsv, payoutCsv } = makeBaseCsvs(
      [
        'Ref,Col_Custom_Num',
        'A-101,500.00',
        'A-102,600.00',
      ].join('\n'),
      [
        'ID,Amount',
        'A-101,450.00',
        'A-102,550.00',
      ].join('\n')
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, null);
    const manualMapping: ColumnMapping = {
      ...mapping,
      orderKeyCol: 'Ref',
      orderAmountCol: 'Col_Custom_Num',
      payoutKeyCol: 'ID',
      payoutAmountCol: 'Amount',
    };

    const assessments = assessColumnMapping(
      orderCsv,
      payoutCsv,
      null,
      manualMapping
    );
    const byField = Object.fromEntries(assessments.map((a) => [a.field, a]));

    expect(byField.orderKeyCol.confidence).toBe('low');
    expect(byField.orderAmountCol.confidence).toBe('low');
    expect(byField.payoutKeyCol.confidence).toBe('low');
    expect(byField.payoutAmountCol.confidence).toBe('low');
  });

  it('blocks reconciliation when required column is missing, nonexistent, or mapped to unparseable text (<30% parseRate)', () => {
    const { orderCsv, payoutCsv } = makeBaseCsvs(
      [
        'Order ID,Total Amount,Order Status',
        'ORD-1,1000.00,Completed',
        'ORD-2,1200.00,Completed',
        'ORD-3,800.00,Cancelled',
        'ORD-4,950.00,Completed',
      ].join('\n'),
      [
        'Order ID,Total Released Amount',
        'ORD-1,900.00',
        'ORD-2,1080.00',
      ].join('\n')
    );

    const baseMapping = autoDetectMapping(orderCsv, payoutCsv, null);

    // 1) Text status column mapped to orderAmountCol -> parseRate = 0% -> blocked
    const wrongTypeReport = runDryRunValidation(orderCsv, payoutCsv, {
      ...baseMapping,
      orderAmountCol: 'Order Status',
    });
    expect(wrongTypeReport.canReconcile).toBe(false);
    expect(
      wrongTypeReport.assessments.find((a) => a.field === 'orderAmountCol')
        ?.confidence
    ).toBe('blocked');
    expect(wrongTypeReport.blockingReasons.length).toBeGreaterThan(0);

    // 2) Missing column name not in headers -> blocked
    const missingHeaderReport = runDryRunValidation(orderCsv, payoutCsv, {
      ...baseMapping,
      payoutAmountCol: 'Column That Does Not Exist',
    });
    expect(missingHeaderReport.canReconcile).toBe(false);
    expect(
      missingHeaderReport.assessments.find((a) => a.field === 'payoutAmountCol')
        ?.confidence
    ).toBe('blocked');

    // 3) Empty required field -> blocked
    const emptyFieldReport = runDryRunValidation(orderCsv, payoutCsv, {
      ...baseMapping,
      orderKeyCol: '',
    });
    expect(emptyFieldReport.canReconcile).toBe(false);
    expect(
      emptyFieldReport.assessments.find((a) => a.field === 'orderKeyCol')
        ?.confidence
    ).toBe('blocked');
  });

  it('blocks reconciliation when all rows on one side are quarantined (e.g. scientific notation keys or invalid amounts)', () => {
    const { orderCsv, payoutCsv } = makeBaseCsvs(
      [
        'Order ID,Total Amount',
        '2.50E+15,1000.00',
        '2.51E+15,1200.00',
      ].join('\n'),
      [
        'Order ID,Total Released Amount',
        'ORD-1,900.00',
      ].join('\n')
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, null);
    const report = runDryRunValidation(orderCsv, payoutCsv, mapping);

    expect(report.order.quarantinedRowCount).toBe(2);
    expect(report.order.keyReadableRate).toBe(0);
    expect(report.canReconcile).toBe(false);
    expect(
      report.blockingReasons.some((r) => r.includes('Quarantine') || r.includes('30%'))
    ).toBe(true);
  });

  it('computes accurate dry-run metrics, duplicate keys, negatives/zeros, quarantined rows, sample pairs, and bank summary', () => {
    const { orderCsv, payoutCsv, bankCsv } = makeBaseCsvs(
      [
        'Order ID,Total Amount,Order Date',
        'ORD-001,1000.00,2026-03-01',
        'ORD-001,500.00,2026-03-01',
        'ORD-002,0.00,2026-03-02',
        'ORD-003,750.00,2026-03-03',
        ',200.00,2026-03-04',
      ].join('\n'),
      [
        'Order ID,Total Released Amount,Payout Date,Settlement ID',
        'ORD-001,1400.00,2026-03-05,STL-A',
        'ORD-002,-50.00,2026-03-05,STL-A',
        'ORD-999,300.00,2026-03-05,STL-A',
        'ORD-BAD,BAD_NUM,2026-03-05,STL-A',
      ].join('\n'),
      [
        'Transaction Date,Credit Amount,Reference / Description',
        '2026-03-06,1350.00,STL-A',
        '2026-03-07,0.00,FEE-ADJ',
      ].join('\n')
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
    const report = runDryRunValidation(orderCsv, payoutCsv, mapping, bankCsv);

    expect(report.canReconcile).toBe(true);

    // Order side: 5 rows, 4 readable keys, 5 valid amounts, 1 duplicate key (ORD-001 -> 2 rows), 1 zero, 1 quarantined (blank key)
    expect(report.order.totalRows).toBe(5);
    expect(report.order.keyReadableRate).toBe(0.8);
    expect(report.order.amountParseRate).toBe(1);
    expect(report.order.duplicateKeyCount).toBe(1);
    expect(report.order.duplicateKeyRowCount).toBe(2);
    expect(report.order.zeroAmountCount).toBe(1);
    expect(report.order.negativeAmountCount).toBe(0);
    expect(report.order.quarantinedRowCount).toBe(1);

    // Payout side: 4 rows, 4 readable keys, 3 valid amounts, 1 negative (-50.00), 1 quarantined (BAD_NUM)
    expect(report.payout.totalRows).toBe(4);
    expect(report.payout.keyReadableRate).toBe(1);
    expect(report.payout.amountParseRate).toBe(0.75);
    expect(report.payout.negativeAmountCount).toBe(1);
    expect(report.payout.zeroAmountCount).toBe(0);
    expect(report.payout.quarantinedRowCount).toBe(1);

    // Key cross-check: matched = ORD-001, ORD-002 (2); orders without payout = ORD-003 (1); orphan payout = ORD-999 (1)
    expect(report.estimatedMatchedKeyCount).toBe(2);
    expect(report.estimatedOrdersWithoutPayoutCount).toBe(1);
    expect(report.estimatedOrphanPayoutKeyCount).toBe(1);

    // Sample row pairs
    expect(report.sampleRowPairs.length).toBe(5);
    expect(report.sampleRowPairs[0]).toMatchObject({
      orderKey: 'ORD-001',
      orderAmount: '1000.00',
      payoutMatchedKey: 'ORD-001',
      payoutAmount: '1400.00',
    });
    expect(report.sampleRowPairs[3]).toMatchObject({
      orderKey: 'ORD-003',
      payoutMatchedKey: 'ไม่พบคู่ใน Payout',
      payoutAmount: '-',
    });

    // Bank side
    expect(report.bank).toEqual({
      totalRows: 2,
      amountParseRate: 1,
      dateParseRate: 1,
      refReadableRate: 1,
      negativeAmountCount: 0,
      zeroAmountCount: 1,
    });
  });

  it('passes dry-run checks across demo and synthetic seller-schema golden fixtures (ข้อมูลสมมติ) and stays consistent with reconcileData()', () => {
    const cases = [
      {
        name: 'demo',
        order: DEMO_ORDER_CSV,
        payout: DEMO_PAYOUT_CSV,
        bank: DEMO_BANK_STATEMENT_CSV,
      },
      {
        name: 'shopee',
        order: shopeeOrderRaw,
        payout: shopeePayoutRaw,
        bank: shopeeBankRaw,
      },
      {
        name: 'tiktok',
        order: tiktokOrderRaw,
        payout: tiktokPayoutRaw,
      },
      {
        name: 'lazada',
        order: lazadaOrderRaw,
        payout: lazadaPayoutRaw,
      },
    ];

    for (const c of cases) {
      const { orderCsv, payoutCsv, bankCsv } = makeBaseCsvs(
        c.order,
        c.payout,
        c.bank
      );
      const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
      const report = runDryRunValidation(orderCsv, payoutCsv, mapping, bankCsv);
      const result = reconcileData(orderCsv, payoutCsv, mapping, 100, bankCsv);

      expect(report.canReconcile, `${c.name} should pass dry-run`).toBe(true);
      expect(report.blockingReasons, `${c.name} should have no blockers`).toEqual([]);

      const orderAssessment = report.assessments.find(
        (a) => a.field === 'orderKeyCol'
      );
      const payoutAssessment = report.assessments.find(
        (a) => a.field === 'payoutAmountCol'
      );
      expect(orderAssessment?.sampleValues.length).toBeGreaterThan(0);
      expect(payoutAssessment?.sampleValues.length).toBeGreaterThan(0);

      // Dry-run estimates must align cleanly with full reconciliation output
      expect(report.estimatedOrdersWithoutPayoutCount).toBe(
        result.summary.missingPayoutCount
      );
      expect(report.estimatedOrphanPayoutKeyCount).toBe(
        result.summary.missingOrderCount
      );
      expect(
        report.order.quarantinedRowCount + report.payout.quarantinedRowCount
      ).toBe(result.summary.invalidRowCount);
    }
  });
});
