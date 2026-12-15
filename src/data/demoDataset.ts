/**
 * Synthetic mock demo dataset (ข้อมูลสมมติสำหรับสาธิตการใช้งานในแอป — ไม่ใช่ข้อมูลจริงของร้านค้าหรือลูกค้า)
 */
export const DEMO_ORDER_FILENAME = 'demo_orders_shopee_tiktok_lazada.csv';
export const DEMO_PAYOUT_FILENAME = 'demo_payouts_dec_2026.csv';
export const DEMO_BANK_FILENAME = 'demo_bank_statement_dec_2026.csv';

export const DEMO_ORDER_CSV = `Order ID,Platform,Order Date,Order Status,Expected Payout Amount,SKU Summary
SP261201001A,Shopee,2026-12-01,Completed,1250.00,เซรั่มวิตามินซี x2
TT576890123456,TikTok Shop,2026-12-01,Completed,590.00,ครีมกันแดด SPF50 x1
LZ9088123401,Lazada,2026-12-02,Delivered,2490.00,เครื่องฟอกอากาศพกพา x1
SP261201004D,Shopee,2026-12-02,Completed,890.00,ชุดแปรงแต่งหน้า 12 ชิ้น
TT576890123499,TikTok Shop,2026-12-03,Completed,1450.00,หูฟังไร้สาย Pro x1
LZ9088123455,Lazada,2026-12-03,Delivered,420.00,เคสกันกระแทก x2
SP261201007G,Shopee,2026-12-04,Completed,3200.00,ลำโพงบลูทูธ Studio x1
TT576890123512,TikTok Shop,2026-12-04,Completed,640.00,กระเป๋าผ้าแคนวาส x2
SP261201009K,Shopee,2026-12-05,Completed,450.00,สายชาร์จ Type-C x3
SP261201009K,Shopee,2026-12-05,Completed,300.00,หัวชาร์จ 30W x1
LZ9088123488,Lazada,2026-11-25,Delivered,1180.00,แก้วเก็บความเย็น x4 (ออเดอร์ปลายเดือนก่อน)
SP261201010Z,Shopee,2026-12-05,Completed,0.00,สินค้าแถมโปรโมชัน (ยอด 0 บาท)
TT576890123999,TikTok Shop,2026-12-05,Completed,500.00,โคมไฟตั้งโต๊ะ LED`;

export const DEMO_PAYOUT_CSV = `Reference ID,Settlement ID,Channel,Payout Date,Payout Amount,Seller Discount,Platform Discount,Voucher Subsidy,Shipping Charged,Shipping Subsidy,Campaign Fee,Platform Fee,Ads,Refund,Return,Adjustment,Tax,Bank Payout,Note
SP261201001A,STL-20261205-01,Shopee,2026-12-05,1250.00,0,0,0,0,0,0,0,0,0,0,0,0,1250.00,โอนรอบปกติ
TT576890123456,STL-20261205-01,TikTok Shop,2026-12-05,590.00,0,0,0,0,0,0,0,0,0,0,0,0,590.00,โอนรอบปกติ
LZ9088123401,STL-20261206-02,Lazada,2026-12-06,2490.00,0,0,0,0,0,0,0,0,0,0,0,0,2490.00,โอนรอบปกติ
SP261201004D,STL-20261206-02,Shopee,2026-12-06,890.00,0,0,0,0,0,0,0,0,0,0,0,0,890.00,โอนรอบปกติ
TT576890123499,STL-20261206-02,TikTok Shop,2026-12-06,1380.00,0,0,0,0,0,-20.00,-45.00,0,0,0,0,-5.00,1380.00,หักค่าธรรมเนียมแคมเปญและภาษี
SP261201004D,STL-20261208-03,Shopee,2026-12-08,-124.50,0,0,0,0,0,0,0,0,-124.50,0,0,0,-124.50,หักคืนเงินบางส่วน (Partial Refund)
LZ9088123455,STL-20261208-03,Lazada,2026-12-08,450.00,0,0,30.00,0,0,0,0,0,0,0,0,0,450.00,ได้รับคูปองแพลตฟอร์มสนับสนุน +30 บาท
SP261201009K,STL-20261208-03,Shopee,2026-12-08,750.00,0,0,0,0,0,0,0,0,0,0,0,0,750.00,รวมยอด 2 รายการในออเดอร์เดียว
LZ9088123488,STL-20261208-03,Lazada,2026-12-08,1130.00,0,0,0,-30.00,0,0,0,-20.00,0,0,0,0,1130.00,โอนข้ามงวดและหักค่าส่ง/โฆษณา
SP261201010Z,STL-20261208-03,Shopee,2026-12-08,0.00,0,0,0,0,0,0,0,0,0,0,0,0,0.00,รายการยอดโอน 0.00 จริง
TT576890123999,STL-20261208-03,TikTok Shop,2026-12-08,440.00,0,0,0,0,0,0,0,0,0,0,0,0,440.00,ไม่มีคอลัมน์แจกแจงส่วนต่าง
ADJ261201999,STL-20261208-03,Shopee,2026-12-08,150.00,0,0,0,0,0,0,0,0,0,0,150.00,0,150.00,เงินชดเชยพัสดุสูญหาย (ไม่มีในไฟล์ออเดอร์)
SP261128881Z,STL-20261208-03,Shopee,2026-12-08,980.00,0,0,0,0,0,0,0,0,0,0,0,0,980.00,ยอดโอนจากออเดอร์รอบเดือนก่อน`;

// STL-20261205-01 = 1250 + 590 = 1840.00 (Matched via exact Settlement ID)
// STL-20261206-02 = 2490 + 890 + 1380 = 4760.00 (Matched via exact amount + date window)
// STL-20261208-03 = -124.50 + 450 + 750 + 1130 + 0 + 440 + 150 + 980 = 3775.50 (Bank shows 3725.50 -> bank_mismatch -50.00)
export const DEMO_BANK_STATEMENT_CSV = `Transaction Date,Reference / Description,Credit Amount
2026-12-05,TRF E-COMMERCE STL-20261205-01,1840.00
2026-12-07,2C2P PAYOUT BATCH TRANSFER,4760.00
2026-12-08,PLATFORM SETTLEMENT STL-20261208-03,3725.50
2026-12-09,OTHER TRANSFER UNKNOWN REF,320.00`;
