import { describe, expect, it } from 'vitest';
import { generateSettlementCsv, parseCsvText } from '../csvParser';
import { generateClaimPacketCsv } from '../exportGenerators';
import { autoDetectMapping, reconcileData } from '../reconcileEngine';

describe('Step 5: Safe Bank-to-Settlement Matching Rules (Rules 1-8)', () => {
  it('Rule 1: matches exact settlement reference first with token boundary safety (STL-1 does not match STL-10)', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nO1,100.00\nO2,100.00`,
      'orders.csv',
      60,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Settlement ID,Payout Date,Payout Amount\nO1,STL-1,2026-12-05,100.00\nO2,STL-10,2026-12-15,100.00`,
      'payouts.csv',
      120,
      'payout'
    );
    const bankCsv = parseCsvText(
      `Date,Reference,Credit\n2026-12-16,BANK TRANSFER STL-10,100.00`,
      'bank.csv',
      80,
      'bank'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0, bankCsv);

    const stl1 = result.settlements.find((s) => s.settlementId === 'STL-1')!;
    const stl10 = result.settlements.find((s) => s.settlementId === 'STL-10')!;

    expect(stl1.bankMatchStatus).toBe('missing_in_bank');
    expect(stl1.bankMatchedSatang).toBe(0);
    expect(stl10.bankMatchStatus).toBe('matched_exact_ref');
    expect(stl10.bankMatchedSatang).toBe(10000);
  });

  it('Rules 2 & 3: matches heuristically by amount + ±3 day window ONLY when 1-to-1 unique', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nO1,500.00\nO2,500.00`,
      'orders.csv',
      60,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Settlement ID,Payout Date,Payout Amount\nO1,STL-W1,2026-12-01,500.00\nO2,STL-W2,2026-12-20,500.00`,
      'payouts.csv',
      120,
      'payout'
    );
    // Same amount (500.00), non-overlapping ±3 day date windows
    const bankCsv = parseCsvText(
      `Date,Reference,Credit\n2026-12-02,2C2P BATCH PAYOUT,500.00\n2026-12-21,2C2P BATCH PAYOUT,500.00`,
      'bank.csv',
      120,
      'bank'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0, bankCsv);

    expect(result.summary.bankMatchedCount).toBe(2);
    expect(result.summary.bankAmbiguousCount).toBe(0);
    expect(result.settlements[0].bankMatchStatus).toBe('matched_amount_date');
    expect(result.settlements[1].bankMatchStatus).toBe('matched_amount_date');
    expect(result.settlements[0].bankPostingDate).toBe('2026-12-02');
    expect(result.settlements[1].bankPostingDate).toBe('2026-12-21');
  });

  it('Rule 4 (1 settlement -> N bank candidates): marks ambiguous_amount_date and refuses to auto-pick the first bank row', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nO1,500.00`,
      'orders.csv',
      40,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Settlement ID,Payout Date,Payout Amount\nO1,STL-ONE,2026-12-05,500.00`,
      'payouts.csv',
      80,
      'payout'
    );
    const bankCsv = parseCsvText(
      `Date,Reference,Credit\n2026-12-05,BATCH TRANSFER A,500.00\n2026-12-06,BATCH TRANSFER B,500.00`,
      'bank.csv',
      120,
      'bank'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0, bankCsv);

    const stl = result.settlements[0];
    expect(stl.bankMatchStatus).toBe('ambiguous_amount_date');
    expect(stl.matchedBankLines).toHaveLength(0);
    expect(stl.candidateBankLines).toHaveLength(2);
    expect(stl.bankMatchedSatang).toBe(0);
    expect(stl.bankDiffSatang).toBe(-50000);
    expect(stl.bankPostingDate).toBeUndefined();
    expect(result.summary.bankMatchedCount).toBe(0);
    expect(result.summary.bankAmbiguousCount).toBe(1);
    expect(result.unmatchedBankLines).toHaveLength(2);

    const claimCsv = generateClaimPacketCsv(result);
    expect(claimCsv).toContain('BANK_AMBIGUOUS_MATCH');
    expect(claimCsv).toContain('STL-ONE');
  });

  it('Rule 5: distinguishes partial_credit (bank < settlement) from bank_mismatch (bank > settlement)', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nO1,1000.00\nO2,1000.00`,
      'orders.csv',
      60,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Settlement ID,Payout Date,Payout Amount\nO1,STL-PARTIAL,2026-12-05,1000.00\nO2,STL-OVER,2026-12-06,1000.00`,
      'payouts.csv',
      120,
      'payout'
    );
    const bankCsv = parseCsvText(
      `Date,Reference,Credit\n2026-12-05,TRANSFER STL-PARTIAL,750.00\n2026-12-06,TRANSFER STL-OVER,1120.00`,
      'bank.csv',
      120,
      'bank'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0, bankCsv);

    const partial = result.settlements.find((s) => s.settlementId === 'STL-PARTIAL')!;
    const over = result.settlements.find((s) => s.settlementId === 'STL-OVER')!;

    expect(partial.bankMatchStatus).toBe('partial_credit');
    expect(partial.bankMatchedSatang).toBe(75000);
    expect(partial.bankDiffSatang).toBe(-25000);

    expect(over.bankMatchStatus).toBe('bank_mismatch');
    expect(over.bankMatchedSatang).toBe(112000);
    expect(over.bankDiffSatang).toBe(12000);

    expect(result.summary.bankPartialCreditCount).toBe(1);
    expect(result.summary.bankMismatchCount).toBe(1);
    expect(result.summary.bankMatchedCount).toBe(0);

    const claimCsv = generateClaimPacketCsv(result);
    expect(claimCsv).toContain('BANK_PARTIAL_CREDIT');
    expect(claimCsv).toContain('BANK_SETTLEMENT_MISMATCH');
  });

  it('Rule 6: treats settlements outside the ±3 day bank posting window (without ref) as missing_in_bank', () => {
    const orderCsv = parseCsvText(`Order ID,Total Amount\nO1,500.00`, 'orders.csv', 40, 'order');
    const payoutCsv = parseCsvText(
      `Order ID,Settlement ID,Payout Date,Payout Amount\nO1,STL-LATE,2026-12-01,500.00`,
      'payouts.csv',
      80,
      'payout'
    );
    // Bank transfer happened 5 days later without Settlement ID
    const bankCsv = parseCsvText(
      `Date,Reference,Credit\n2026-12-06,2C2P TRANSFER,500.00`,
      'bank.csv',
      60,
      'bank'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0, bankCsv);

    expect(result.settlements[0].bankMatchStatus).toBe('missing_in_bank');
    expect(result.summary.bankMissingCount).toBe(1);
    expect(result.unmatchedBankLines).toHaveLength(1);
  });

  it('Rules 7 & 8: never reuses a single bank line across multiple settlements and stores Payout Date & Bank Posting Date separately', () => {
    const orderCsv = parseCsvText(
      `Order ID,Total Amount\nO1,800.00\nO2,800.00`,
      'orders.csv',
      60,
      'order'
    );
    const payoutCsv = parseCsvText(
      `Order ID,Settlement ID,Payout Date,Payout Amount\nO1,STL-NOV1,2026-11-30,800.00\nO2,STL-NOV2,2026-11-30,800.00`,
      'payouts.csv',
      120,
      'payout'
    );
    // Single bank line referencing STL-NOV1 AND posting across month boundary on 2026-12-02
    const bankCsv = parseCsvText(
      `Date,Reference,Credit\n2026-12-02,CROSS-PERIOD STL-NOV1 STL-NOV2,800.00`,
      'bank.csv',
      80,
      'bank'
    );

    const mapping = autoDetectMapping(orderCsv, payoutCsv, bankCsv);
    const result = reconcileData(orderCsv, payoutCsv, mapping, 0, bankCsv);

    const stl1 = result.settlements.find((s) => s.settlementId === 'STL-NOV1')!;
    const stl2 = result.settlements.find((s) => s.settlementId === 'STL-NOV2')!;

    expect(stl1.bankMatchStatus).toBe('matched_exact_ref');
    expect(stl1.payoutDate).toBe('2026-11-30');
    expect(stl1.bankPostingDate).toBe('2026-12-02');
    expect(stl1.bankPostingDates).toEqual(['2026-12-02']);

    // STL-NOV2 cannot reuse the bank line already bound to STL-NOV1
    expect(stl2.bankMatchStatus).toBe('missing_in_bank');
    expect(stl2.matchedBankLines).toHaveLength(0);
    expect(stl2.bankPostingDate).toBeUndefined();
    expect(result.unmatchedBankLines).toHaveLength(0);

    // Exported Settlement CSV keeps both date columns distinct
    const stlCsv = generateSettlementCsv(result.settlements);
    const parsedExport = parseCsvText(stlCsv, 'stl.csv', stlCsv.length, 'payout');
    const row1 = parsedExport.rows.find((r) => r.data['Settlement ID'] === 'STL-NOV1')!;
    expect(row1.data['วันที่โอน (Payout Date)']).toBe('2026-11-30');
    expect(row1.data['วันที่เงินเข้าบัญชี (Bank Posting Date)']).toBe('2026-12-02');
  });
});
