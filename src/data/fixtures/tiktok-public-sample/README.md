# Public-source TikTok scenario fixture

แหล่งที่มา: [PayoutLedger: TikTok Shop and Shopify settlement CSV with a cross-month refund example](https://gist.github.com/lichen881128-ui/1f7a199c840b246c19a712bd3f6a8ed8)

วันที่ตรวจแหล่งที่มา: 2026-12-19

ไฟล์ต้นทางระบุชัดว่าเป็น **fictional events** และเป็น common working format ไม่ใช่ native TikTok Shop Seller Center export ดังนั้นชุดนี้มีสถานะเป็น `public-source-scenario` ไม่ใช่ `real-anonymized-production-export` และห้ามใช้ยืนยันว่า parser รองรับ export จริงของ TikTok ได้แล้ว

ชุดนี้ใช้ทดสอบกรณีที่สำคัญต่อระบบ:

- order เดิมมี sale ในเดือนมกราคมและ partial refund ในเดือนกุมภาพันธ์
- payout/statement ใช้ settlement date ไม่ใช่ checkout date
- fees และ refunds เป็นค่าติดลบ
- ยอด bank/payout ต้องแยกจาก contribution calculation

ไฟล์ `source.csv` เก็บข้อมูลตามตัวอย่างสาธารณะโดยไม่เพิ่มข้อมูลส่วนตัว ส่วน `order.csv` และ `payout.csv` เป็นการแยกข้อมูลจาก source เพื่อให้ใช้กับ reconciliation engine ของ repository นี้ได้ โดยคงจำนวนเงินและ event เดิมไว้

โครงสร้างของ TikTok native export ที่ควรใช้เมื่อมีไฟล์จริง อ้างอิงได้จาก [TikTok Shop Seller University](https://seller-us.tiktok.com/university/essay?knowledge_id=2163045977507636) ซึ่งระบุ `Order details`, `Statements`, `Payments` และ `Reserve` เป็นคนละส่วนของรายงาน
