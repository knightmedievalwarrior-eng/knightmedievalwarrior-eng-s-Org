import { describe, expect, it } from 'vitest';
import orderRaw from '../../data/fixtures/tiktok-public-sample/order.csv?raw';
import payoutRaw from '../../data/fixtures/tiktok-public-sample/payout.csv?raw';
import { autoDetectMapping, reconcileData } from '../reconcileEngine';
import { parseCsvText } from '../csvParser';

describe('Public-source TikTok scenario fixture', () => {
  it('keeps the cross-month sale, fee and partial refund explainable', () => {
    const order = parseCsvText(
      orderRaw,
      'tiktok-public-sample/order.csv',
      orderRaw.length,
      'order'
    );
    const payout = parseCsvText(
      payoutRaw,
      'tiktok-public-sample/payout.csv',
      payoutRaw.length,
      'payout'
    );

    expect(order.fatalError).toBeUndefined();
    expect(payout.fatalError).toBeUndefined();

    const autoMapping = autoDetectMapping(order, payout);
    const autoResult = reconcileData(order, payout, autoMapping, 1);
    const mapping = {
      ...autoMapping,
      breakdownCols: {
        ...autoMapping.breakdownCols,
        platformFeeSatang: 'Total Fees',
      },
    };
    const result = reconcileData(order, payout, mapping, 1);
    const record = result.validRecords.find((item) => item.displayKey === '1001');
    const autoRecord = autoResult.validRecords.find((item) => item.displayKey === '1001');

    expect(record).toBeDefined();
    expect(autoRecord?.breakdown.platformFeeSatang).toBe(0);
    expect(autoRecord?.exception.unexplainedSatang).toBe(-400);
    expect(record?.expectedSatang).toBe(4800);
    expect(record?.actualSatang).toBe(2800);
    expect(record?.diffSatang).toBe(-2000);
    expect(record?.status).toBe('mismatch');
    expect(record?.exception.code).toBe('partial_refund');
    expect(record?.payoutLegs).toHaveLength(2);
    expect(record?.payoutLegs.map((leg) => leg.amountSatang)).toEqual([4400, -1600]);
    expect(record?.breakdown.platformFeeSatang).toBe(-400);
    expect(record?.breakdown.refundSatang).toBe(-1600);
  });
});
