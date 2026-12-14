import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import type { BreakdownFieldKey } from '../../types/reconciliation';
import { parseCsvText, parseMoneyToSatang, parseSpreadsheetBuffer } from '../csvParser';
import {
  autoDetectMapping,
  normalizeDeductionSign,
  reconcileData,
  summarizeObservedDeductions,
} from '../reconcileEngine';

describe('Step 3: Financial Contract, Sign Normalization & ObservedDeduction Audit Layer', () => {
  it('parses decimal money strings to exact integer satang without IEEE-754 float rounding bugs', () => {
    expect(parseMoneyToSatang('1.005').satang).toBe(101);
    expect(parseMoneyToSatang('-1.005').satang).toBe(-101);
    expect(parseMoneyToSatang('19.995').satang).toBe(2000);
    expect(parseMoneyToSatang('35.855').satang).toBe(3586);
    expect(parseMoneyToSatang('(฿1,250.50)').satang).toBe(-125050);
    expect(parseMoneyToSatang('THB 0.00').satang).toBe(0);
    expect(parseMoneyToSatang('-0.00').satang).toBe(0);
    expect(parseMoneyToSatang('-').satang).toBeNull();
  });

  it('normalizes unsigned positive wide-column deduction fees while preserving signed raw values and long-row signs', () => {
    expect(normalizeDeductionSign('platformFeeSatang', 4500, 'wide_column')).toEqual({
      normalizedSatang: -4500,
      signRule: 'normalized',
    });
    expect(normalizeDeductionSign('platformFeeSatang', -4500, 'wide_column')).toEqual({
      normalizedSatang: -4500,
      signRule: 'raw',
    });
    expect(normalizeDeductionSign('voucherSubsidySatang', 3000, 'wide_column')).toEqual({
      normalizedSatang: 3000,
      signRule: 'raw',
    });
    expect(normalizeDeductionSign('adjustmentSatang', 15000, 'wide_column')).toEqual({
      normalizedSatang: 15000,
      signRule: 'raw',
    });
    // Long-row ledger fee reversal (+45.00 in Payout Amount) must stay raw (+4500)
    expect(normalizeDeductionSign('platformFeeSatang', 4500, 'long_row')).toEqual({
      normalizedSatang: 4500,
      signRule: 'raw',
    });
  });

  it('reconciles unsigned wide-column fees (Commission Fee + Tax positive magnitudes) with zero unexplained gap', () => {
    // Fixture modeled after Seller Center export reporting fee/tax columns as positive magnitudes
    const orderCsv = parseCsvText(
      `Order ID,Order Date,Total Amount\nSHP-POS-01,2026-12-01,1000.00`,
      'orders_unsigned.csv',
      100,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Settlement ID,Payout Date,Payout Amount,Platform Fee,Campaign Fee,Tax,Voucher Subsidy\nSHP-POS-01,STL-POS-1,2026-12-05,945.00,50.00,20.00,5.00,20.00`,
      'payouts_unsigned.csv',
      200,
      'payout'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0);

    const rec = result.validRecords[0];
    // diff = 945 - 1000 = -55.00 (-5500 satang)
    // explained = -50.00 (platform fee) - 20.00 (campaign) - 5.00 (tax) + 20.00 (voucher subsidy) = -55.00 (-5500 satang)
    expect(rec.diffSatang).toBe(-5500);
    expect(rec.breakdown.platformFeeSatang).toBe(-5000);
    expect(rec.breakdown.campaignFeeSatang).toBe(-2000);
    expect(rec.breakdown.taxSatang).toBe(-500);
    expect(rec.breakdown.voucherSubsidySatang).toBe(2000);
    expect(rec.exception.code).toBe('fee_and_commission_deduction');
    expect(rec.exception.unexplainedSatang).toBe(0);

    const feeEntry = rec.observedDeductions.find(
      (d) => d.breakdownField === 'platformFeeSatang'
    );
    expect(feeEntry).toMatchObject({
      type: 'platform_fee',
      signRule: 'normalized',
      rawSatang: 5000,
      normalizedSatang: -5000,
      rawValue: '50.00',
      rowNumber: 2,
      evidenceTier: 'proven',
    });

    const voucherEntry = rec.observedDeductions.find(
      (d) => d.breakdownField === 'voucherSubsidySatang'
    );
    expect(voucherEntry).toMatchObject({
      type: 'voucher_subsidy',
      signRule: 'raw',
      rawSatang: 2000,
      normalizedSatang: 2000,
    });
  });

  it('distinguishes commission_fee, payment_fee, and transaction_fee in ObservedDeduction and preserves sheetName metadata', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nTT-LEDGER-01,1000.00`,
      'orders.csv',
      60,
      'order'
    );

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Order ID', 'Settlement ID', 'Payout Date', 'Payout Amount', 'Transaction Type'],
      ['TT-LEDGER-01', 'STL-TT-1', '2026-12-05', '1000.00', 'Order Income'],
      ['TT-LEDGER-01', 'STL-TT-1', '2026-12-05', '-45.00', 'Commission Fee'],
      ['TT-LEDGER-01', 'STL-TT-1', '2026-12-05', '-20.00', 'Payment Fee'],
      ['TT-LEDGER-01', 'STL-TT-1', '2026-12-05', '-10.00', 'Transaction Fee'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Settlement_Dec');
    const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const payoutCsv = parseSpreadsheetBuffer(
      xlsxBuf,
      'tiktok_ledger.xlsx',
      xlsxBuf.byteLength,
      'payout'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0);
    const rec = result.validRecords[0];

    expect(rec.diffSatang).toBe(-7500);
    expect(rec.breakdown.platformFeeSatang).toBe(-7500);
    expect(rec.exception.unexplainedSatang).toBe(0);
    expect(rec.exception.evidenceSummary).toContain('Commission Fee');
    expect(rec.exception.evidenceSummary).toContain('Payment Fee');
    expect(rec.exception.evidenceSummary).toContain('Transaction Fee');

    const types = rec.observedDeductions.map((d) => d.type);
    expect(types).toEqual(['commission_fee', 'payment_fee', 'transaction_fee']);
    for (const d of rec.observedDeductions) {
      expect(d.sourceFile).toBe('tiktok_ledger.xlsx');
      expect(d.sheetName).toBe('Settlement_Dec');
      expect(d.columnName).toBe('Payout Amount');
      expect(d.signRule).toBe('raw');
      expect(d.evidenceTier).toBe('proven');
    }

    // Verify FinancialBreakdown is an exact rollup of ObservedDeduction[]
    const recomputed = summarizeObservedDeductions(rec.observedDeductions);
    for (const field of Object.keys(recomputed) as Array<keyof typeof recomputed>) {
      if (field === 'observedFields') continue;
      expect(rec.breakdown[field as BreakdownFieldKey]).toBe(recomputed[field as BreakdownFieldKey]);
    }
  });
});
