/**
 * Synthetic mock CSV fixtures (ข้อมูลสมมติสำหรับทดสอบ — ไม่ใช่ข้อมูลจริงของร้านค้าหรือลูกค้า)
 * Modeled after Shopee, TikTok Shop, and Lazada Seller Center export column schemas.
 */

export interface GoldenFixture {
  platform: 'Shopee' | 'TikTok Shop' | 'Lazada';
  orderFileName: string;
  payoutFileName: string;
  orderCsv: string;
  payoutCsv: string;
  bankFileName?: string;
  bankCsv?: string;
}

export const SHOPEE_GOLDEN_FIXTURE: GoldenFixture = {
  platform: 'Shopee',
  orderFileName: 'shopee_orders_synthetic_mock.csv',
  payoutFileName: 'shopee_income_synthetic_mock.csv',
  orderCsv: `\uFEFFOrder ID,Order Status,Order Creation Date,SKU Reference No.,Product Name,Quantity,Total Amount
261201SHP0001,Completed,2026-12-01 09:15,SKU-SERUM-01,Face Serum 30ml,1,590.00
261201SHP0002,Completed,2026-12-01 10:20,SKU-TONER-01,Facial Toner 150ml,1,850.00
261201SHP0002,Completed,2026-12-01 10:20,SKU-COTTON-02,Cotton Pads 100pcs,2,850.00
261201SHP0003,Completed,2026-12-02 11:00,SKU-CREAM-01,Night Cream 50g,1,1200.00
261201SHP0004,Completed,2026-12-02 14:30,SKU-GIFT-00,Promotional Sample Pack,1,0.00
261201SHP0005,Completed,2026-12-03 16:45,SKU-MASK-05,Sheet Mask Box,1,490.00
,Completed,2026-12-03 17:00,SKU-BAD-01,Corrupt Export Row Missing ID,1,299.00`,
  payoutCsv: `\uFEFFOrder ID,Settlement ID,Payout Completed Date,Total Released Amount,Transaction Type
261201SHP0001,SHP-STL-01,2026-12-06,590.00,Order Income
261201SHP0001,SHP-STL-01,2026-12-06,590.00,Order Income
261201SHP0002,SHP-STL-01,2026-12-06,850.00,Order Income
261201SHP0003,SHP-STL-01,2026-12-06,1200.00,Order Income
261201SHP0003,SHP-STL-02,2026-12-08,-300.00,Partial Refund Deduction
261201SHP0004,SHP-STL-02,2026-12-08,0.00,Zero Net Settlement
261201SHP9999,SHP-STL-02,2026-12-08,180.00,Lost Parcel Compensation (Orphan)`,
  bankFileName: 'shopee_bank_synthetic_mock.csv',
  // SHP-STL-01 = 590 + 850 + 1200 = 2640.00
  // SHP-STL-02 = -300 + 0 + 180 = -120.00 (no positive bank transfer)
  bankCsv: `Date,Reference,Credit
2026-12-06,SHOPEE TRANSFER SHP-STL-01,2640.00`,
};

export const TIKTOK_GOLDEN_FIXTURE: GoldenFixture = {
  platform: 'TikTok Shop',
  orderFileName: 'tiktok_orders_synthetic_mock.csv',
  payoutFileName: 'tiktok_settlement_synthetic_mock.csv',
  orderCsv: `Order ID,Order Status,Created Time,Seller SKU,SKU Subtotal After Discount,Order Amount
576890123456789001,Completed,2026-12-01 08:12:00,TT-LIP-01,390.00,390.00
576890123456789002,Completed,2026-12-01 12:40:00,TT-BAG-01,500.00,750.00
576890123456789002,Completed,2026-12-01 12:40:00,TT-STRAP-02,250.00,750.00
576890123456789003,Completed,2026-12-02 15:10:00,TT-HEADSET-09,1500.00,1500.00
576890123456789004,Completed,2026-12-03 09:05:00,TT-FREE-00,0.00,0.00
576890123456789005,Completed,2026-12-04 18:20:00,TT-WATCH-03,2100.00,2100.00
5.7689E+17,Completed,2026-12-04 19:00:00,TT-ERR-99,450.00,450.00`,
  payoutCsv: `Order/adjustment ID,Settlement ID,Settlement Time,Total settlement amount,Type
576890123456789001,TT-STL-101,2026-12-05,390.00,Order
576890123456789002,TT-STL-101,2026-12-05,750.00,Order
576890123456789003,TT-STL-102,2026-12-06,1500.00,Order
576890123456789003,TT-STL-103,2026-12-07,-450.00,Partial Refund
576890123456789004,TT-STL-103,2026-12-07,0.00,Order
576890123456789999,TT-STL-103,2026-12-08,240.00,Shipping Fee Adjustment (Orphan)`,
};

export const LAZADA_GOLDEN_FIXTURE: GoldenFixture = {
  platform: 'Lazada',
  orderFileName: 'lazada_orders_synthetic_mock.csv',
  payoutFileName: 'lazada_statement_synthetic_mock.csv',
  orderCsv: `Order Number,Status,Create Time,Seller SKU,Paid Price
LAZ9088123401,delivered,2026-12-01 10:00:00,LZ-BOTTLE-1,350.00
LAZ9088123401,delivered,2026-12-01 10:00:00,LZ-CAP-2,250.00
LAZ9088123402,delivered,2026-12-02 11:30:00,LZ-LAMP-1,990.00
LAZ9088123403,delivered,2026-12-03 13:15:00,LZ-SAMPLE-0,0.00
LAZ9088123404,delivered,2026-12-04 16:40:00,LZ-DESK-4,1850.00
LAZ9088123405,delivered,2026-12-04 17:05:00,LZ-BAD-AMT,NOT_A_NUMBER`,
  payoutCsv: `Order No.,Statement Number,Transaction Date,Amount,Fee Name
LAZ9088123401,LAZ-STMT-01,2026-12-06,600.00,Item Price Credit
LAZ9088123402,LAZ-STMT-01,2026-12-06,990.00,Item Price Credit
LAZ9088123402,LAZ-STMT-02,2026-12-07,-190.00,Partial Return Deduction
LAZ9088123403,LAZ-STMT-02,2026-12-07,0.00,Item Price Credit
LAZ9088123403,LAZ-STMT-02,2026-12-07,0.00,Item Price Credit
LAZ9088129999,LAZ-STMT-02,2026-12-08,125.00,Reversal Fee Credit (Orphan)`,
};
