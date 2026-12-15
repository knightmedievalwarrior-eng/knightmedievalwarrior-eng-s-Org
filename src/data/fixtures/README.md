# Synthetic Test Fixtures (`src/data/fixtures`)

ไฟล์ CSV และ `expected.json` ทั้งหมดในโฟลเดอร์นี้ (`shopee/`, `tiktok/`, `lazada/`) เป็น **ข้อมูลสมมติ (Synthetic Mock Data)** ที่สร้างขึ้นเพื่อจำลองโครงสร้างหัวคอลัมน์ (Column Schemas) และกรณีขอบ (Edge Cases) ของรายงาน Seller Center และรายการเดินบัญชีธนาคารเท่านั้น

- **ไม่ใช่ข้อมูลจริงจากร้านค้าหรือผู้ซื้อ** และไม่ได้นำข้อมูลจริงมาตัดทอน/ลบตัวตน (Not real anonymized production exports)
- เลขคำสั่งซื้อ รหัส SKU ชื่อสินค้า ยอดเงิน และเลข Settlement ID ทั้งหมดเป็นค่าที่แต่งขึ้นเพื่อใช้เป็นชุดทดสอบอัตโนมัติ (Golden Contract Tests)
