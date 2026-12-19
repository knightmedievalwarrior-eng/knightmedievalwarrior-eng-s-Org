# Test Fixtures (`src/data/fixtures`)

โฟลเดอร์ `shopee/`, `tiktok/` และ `lazada/` เป็น **ข้อมูลสมมติ (Synthetic Mock Data)** ที่สร้างขึ้นเพื่อจำลองโครงสร้างหัวคอลัมน์ (Column Schemas) และกรณีขอบ (Edge Cases) ของรายงาน Seller Center และรายการเดินบัญชีธนาคารเท่านั้น

- **ไม่ใช่ข้อมูลจริงจากร้านค้าหรือผู้ซื้อ** และไม่ได้นำข้อมูลจริงมาตัดทอน/ลบตัวตน (Not real anonymized production exports)
- เลขคำสั่งซื้อ รหัส SKU ชื่อสินค้า ยอดเงิน และเลข Settlement ID ทั้งหมดเป็นค่าที่แต่งขึ้นเพื่อใช้เป็นชุดทดสอบอัตโนมัติ (Golden Contract Tests)

โฟลเดอร์ `tiktok-public-sample/` เป็น **public-source scenario** ที่แยกข้อมูลจาก Gist สาธารณะเพื่อทดสอบกรณี sale กับ partial refund ข้ามเดือน ดู provenance และข้อจำกัดใน README ภายในโฟลเดอร์นั้น ชุดนี้เป็น fictional example ตามที่แหล่งที่มาระบุ ไม่ใช่ native Seller Center export และไม่ใช่ข้อมูล production ที่ anonymize แล้ว
