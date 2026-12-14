# Financial Contract & Sign Convention

เอกสารฉบับนี้กำหนดนิยามทางการเงิน กฎเครื่องหมาย (Sign Convention) โครงสร้าง `ObservedDeduction` และกติกาการจำแนกหลักฐาน (Evidence Tiers) ของระบบกระทบยอด Order-to-Payout-to-Bank

> **หลักการสำคัญ**: ระบบไม่ใช้ยอดโอนสุทธิเป็นรายได้โดยอัตโนมัติ, ไม่รวมยอดรออนุมัติโอนเข้าในยอดโอนจริง, และเมื่อไม่พบหลักฐานแจกแจงในไฟล์ต้นทาง ระบบจะระบุเป็น `unknown` หรือ `missing` เท่านั้น **ห้ามเดาสาเหตุจากขนาดส่วนต่าง**

---

## 1. หน่วยเงินและการแปลงค่า (Monetary Unit & Exact Parsing)

- ค่าเงินภายในทั้งหมดเก็บเป็น **จำนวนเต็มสตางค์ (`satang`, `1 บาท = 100 สตางค์`)** เพื่อป้องกันความคลาดเคลื่อนของเลขทศนิยมแบบ IEEE-754 floating-point
- `parseMoneyToSatang` แปลงสตริงทศนิยมเป็นจำนวนเต็มสตางค์โดยตรงจากหลักเลข (ปัด half-away-from-zero ที่หลักที่ 3):
  - `"1,250.00"` -> `125000`
  - `"(124.50)"` หรือ `"-฿124.50"` -> `-12450`
  - `"1.005"` -> `101`
  - `"0.00"` -> `0` (ถือเป็นรายการถูกต้อง)
  - ค่าว่าง, `"-"`, `"N/A"` -> `satang: null` (แถวหลักถูกคัดเป็น `invalid_row` ด้วยเหตุผล `invalid_amount`)

---

## 2. ความหมายของยอดหลัก (Core Amounts)

### 2.1 Order Amount (`expectedSatang`)
ไฟล์ Order จากแต่ละแพลตฟอร์มอาจส่งออกคอลัมน์ยอดเงินในความหมายต่างกัน:
- **Gross / Order Total / Grand Total**: ราคาสินค้ารวมก่อนหักส่วนลดร้านค้าหรือค่าธรรมเนียมแพลตฟอร์ม
- **Buyer Paid / Paid Price**: ยอดที่ผู้ซื้อชำระหลังหักส่วนลด/คูปองบางส่วนแล้ว
- **Subtotal After Seller Discounts**: ยอดหลังหักส่วนลดฝั่งร้านค้าแล้ว
- **Expected Payout**: ยอดคาดหวังหลังหักส่วนลดฝั่งร้าน (หรือสุทธิเบื้องต้น) ตามที่ร้านตั้งใจเทียบ

**กติกาของระบบ**:
1. ระบบใช้คอลัมน์ที่ผู้ใช้ยืนยันใน `mapping.orderAmountCol` เป็น **ฐานเปรียบเทียบ (`expectedSatang`)** โดยตรง ไม่สมมติสูตร Gross-to-Net แทนแพลตฟอร์ม
2. กรณี 1 ออเดอร์มีหลายแถว SKU (`orderMultiRowMode`):
   - `dedupe_order_total`: คอลัมน์ระดับออเดอร์ (เช่น `Total Amount`, `Order Amount`, `Grand Total`, `Buyer Paid`) ที่มียอดซ้ำเท่ากันทุกแถว SKU จะนับเพียง **1 ครั้ง**
   - `sum`: คอลัมน์ระดับรายการสินค้า (เช่น `SKU Subtotal After Discount`, `Paid Price` ต่อ SKU) จะ **รวมยอดทุกแถว** ของ Order ID เดียวกัน
   - `auto`: ถ้ายอดทุกแถวเท่ากันและชื่อหัวคอลัมน์อยู่ในกลุ่ม Order-level total จะ dedupe อัตโนมัติ มิฉะนั้นจะ sum

### 2.2 Payout Amount (`actualSatang`)
ไฟล์ Payout จากแพลตฟอร์มมี 2 รูปแบบหลัก:
1. **Wide Summary (1 แถวต่อออเดอร์)**: `Payout Amount` คือยอดโอนสุทธิระดับออเดอร์ และมีคอลัมน์แจกแจงค่าธรรมเนียม/ส่วนลด/ภาษีแยกด้านข้าง
2. **Long Ledger (หลายแถวต่อออเดอร์ — per-transaction)**: เช่นแถว `Order Income` (`+590.00`), `Commission Fee` (`-45.00`), `Partial Refund` (`-300.00`)

**กติกาของระบบ**:
- `actualSatang = Σ payoutLeg.amountSatang` สำหรับทุกแถว valid ที่มี `sourceRef` ตรงกัน
- แถวที่ทุกคอลัมน์ซ้ำกัน 100% (`duplicate_payout`) จะถูกคัดออกไปยัง `invalid_row` เพื่อไม่ให้นับซ้ำ แต่รายการต่างประเภทหรือต่างงวด/ต่างยอดของออเดอร์เดียวกัน (เช่น โอนรอบแรก `+1,000.00` และหักคืนเงินบางส่วน `-300.00`) จะถูกรวมเป็น `700.00` และติดธง `hasPartialRefund = true`
- **Net Settlement (`SettlementGroup.netSettlementSatang`)**: ผลรวม `Payout Amount` ของทุกแถวที่อยู่ใน `Settlement ID` (หรือวันโอน) เดียวกัน เพื่อเทียบกับ Bank Statement

### 2.3 สูตรกระทบยอดหลัก
$$\text{diffSatang} = \text{actualSatang} - \text{expectedSatang}$$
- `diffSatang < 0`: ยอดโอนจริง **น้อยกว่า** ยอดคาดหวัง (ขาด/ถูกหัก)
- `diffSatang > 0`: ยอดโอนจริง **มากกว่า** ยอดคาดหวัง (ได้รับชดเชย/คูปองสนับสนุนเพิ่ม)
- `|diffSatang| <= toleranceSatang`: สถานะ `matched`

---

## 3. กฎเครื่องหมายและการแยกชั้นข้อมูล (`ObservedDeduction` & Sign Convention)

### 3.1 ทิศทางกระแสเงินสุทธิ (`normalizedSatang`)
ทุกค่าใน `ObservedDeduction.normalizedSatang` และ `FinancialBreakdown` ใช้มาตรฐานเดียวกับ `diffSatang` คือ **ผลกระทบสุทธิต่อเงินโอนเข้าบัญชีผู้ขาย**:
- **รายการหัก / ต้นทุนฝั่งร้าน (`<= 0`)**: ลดยอดโอน (`-`)
- **รายการสนับสนุน / เงินชดเชยเข้า (`>= 0`)**: เพิ่มยอดโอน (`+`)
- **รายการปรับยอด (`Adjustment`)**: เป็นได้ทั้ง `+` (ชดเชยเข้า) และ `-` (เรียกคืน/หักย้อนหลัง)

### 3.2 `signRule: 'raw' | 'normalized'`
| แหล่งที่มา | ค่าดิบตัวอย่าง (`rawValue`) | `rawSatang` | `signRule` | `normalizedSatang` | เหตุผล |
| --- | --- | ---: | --- | ---: | --- |
| Wide column ที่ติดลบอยู่แล้ว (เช่น `Commission Fee = -45.00`) | `"-45.00"` | `-4500` | `'raw'` | `-4500` | ต้นทางระบุเครื่องหมายหักเงินมาแล้ว |
| Wide column ที่ส่งออกเป็นค่าบวกในคอลัมน์หัก (เช่น `Commission Fee = 45.00`, `Tax = 5.00`) | `"45.00"` | `4500` | `'normalized'` | `-4500` | คอลัมน์ค่าธรรมเนียม/ส่วนลด/ภาษี/คืนเงินแบบ wide เป็น magnitude จึงต้องกลับเครื่องหมายเป็นลบเพื่อให้หักล้างกับ `diffSatang` |
| Long ledger row (`Transaction Type = Commission Fee`, `Payout Amount = -45.00` หรือ `+45.00` reversal) | `"-45.00"` | `-4500` | `'raw'` | `-4500` | ใช้เครื่องหมายกระแสเงินจริงของคอลัมน์ `Payout Amount` โดยตรง ห้ามกลับเครื่องหมาย |
| Subsidy / Credit column (`Voucher Subsidy = 30.00`) | `"30.00"` | `3000` | `'raw'` | `3000` | เงินสนับสนุนจากแพลตฟอร์มเพิ่มยอดโอน (หากติดลบถือเป็น clawback) |
| `Adjustment` (`+150.00` หรือ `-150.00`) | `"150.00"` | `15000` | `'raw'` | `15000` | คงเครื่องหมายตามต้นทาง (`+` ชดเชย, `-` หักคืน) |
| `Bank Payout` ใน Payout CSV (`720.00`) | `"720.00"` | `72000` | `'raw'` | `72000` | ยอดโอนที่แพลตฟอร์มรายงาน ไม่ใช่ตัวอธิบายส่วนต่าง `diffSatang` |

---

## 4. นิยามแต่ละประเภทรายการและตารางตรวจสอบย้อนกลับ

### 4.1 กลุ่มค่าธรรมเนียม (แยก `DeductionType` ละเอียดใน `ObservedDeduction`)
แม้ว่ารวมสรุปลง `FinancialBreakdown.platformFeeSatang` เพื่อความเข้ากันได้ของหน้าจอ/Export แต่ในชั้น `ObservedDeduction` ระบบแยกประเภทชัดเจนตามคอลัมน์/ประเภทธุรกรรม:
- **`commission_fee`**: ค่าคอมมิชชั่นแพลตฟอร์มตามหมวดสินค้า/Mall
- **`transaction_fee`**: ค่าธรรมเนียมการทำรายการ
- **`payment_fee`**: ค่าธรรมเนียมช่องทางชำระเงิน / ผ่อนชำระ
- **`platform_fee`**: ค่าธรรมเนียมแพลตฟอร์มทั่วไปที่ไม่ระบุกลุ่มย่อยข้างต้น
- **`campaign_fee`** (`campaignFeeSatang`): ค่าธรรมเนียมแคมเปญ / Flash Sale / Service & Growth Program
- **`ads`** (`adsSatang`): ค่าโฆษณา / Sponsored Ads ที่หักจากยอดโอน
- **`tax`** (`taxSatang`): ภาษีหัก ณ ที่จ่าย (WHT) หรือ VAT บนค่าธรรมเนียมที่หักจากรอบโอน

### 4.2 Refund vs Return
- **`refund` (`refundSatang <= 0`)**: เงินคืนผู้ซื้อ (คืนเต็มจำนวน, คืนบางส่วน/Partial Refund, ยกเลิกหลังชำระเงิน) ที่หักจากยอดโอนร้านค้า
- **`return` (`returnSatang <= 0`)**: ค่าใช้จ่ายจากการคืนสินค้า (เช่น ค่าจัดส่งขากลับ, ค่าชดเชยการตีกลับสินค้า, หักคืนสินค้า)
- ทั้ง `refund` และ `return` ทำให้ `hasPartialRefund = true` และจัดสาเหตุเป็น `partial_refund` เมื่อพบหลักฐานในแถวหรือคอลัมน์

### 4.3 Seller Discount vs Platform Discount vs Voucher Subsidy
- **`seller_discount` (`sellerDiscountSatang <= 0`)**: ส่วนลดร้านค้า/คูปองร้านค้าที่ **ผู้ขายรับภาระ** (ใช้ลดทอนเมื่อฐาน `Order Amount` เป็นยอดก่อนหักส่วนลดร้าน)
- **`platform_discount` (`platformDiscountSatang <= 0`)**: ส่วนลดฝั่งแพลตฟอร์มที่ถูกหักออกจากฐานยอดออเดอร์หากไฟล์ Order ใช้ยอด Gross ก่อนลดแพลตฟอร์ม
- **`voucher_subsidy` (`voucherSubsidySatang >= 0`)**: **เงินคูปองสนับสนุนที่แพลตฟอร์มจ่ายคืนให้ร้านค้า** (ผู้ขายได้เงินเพิ่มเมื่อฐาน Order เป็น Buyer Paid) — ไม่ใช่ส่วนลดที่หักจากร้าน

### 4.4 Shipping Charged vs Shipping Subsidy
- **`shipping_charged` (`shippingChargedSatang <= 0`)**: ค่าขนส่งที่ **ผู้ขายรับภาระ / ถูกหัก** (เช่น น้ำหนักเกิน, ค่าส่งส่วนต่างที่ร้านต้องจ่าย)
- **`shipping_subsidy` (`shippingSubsidySatang >= 0`)**: ค่าขนส่งชดเชยที่ **แพลตฟอร์มจ่ายสนับสนุนให้ร้าน** (เช่น โปรส่งฟรีที่แพลตฟอร์มออกให้)

### 4.5 Adjustment (`adjustmentSatang`)
- **`+` (บวก)**: เงินชดเชยพัสดุสูญหาย/เสียหาย, เงินคืนค่าธรรมเนียม, ปรับยอดเพิ่มให้ร้าน
- **`-` (ลบ)**: รายการหักย้อนหลัง (clawback), ค่าปรับ, การกลับรายการที่เคยจ่ายเกิน

### 4.6 Bank Payout (`bankPayoutSatang` vs `bankMatchedSatang`)
- **`bankPayoutSatang` (ใน Payout CSV)**: เป็น **ยอดที่แพลตฟอร์มรายงานว่าส่งคำสั่งโอนเข้าธนาคาร** (`reportedBankPayoutSatang`) — ใช้เป็นเป้าหมายเทียบกับ Bank Statement แต่ไม่ถือเป็นหลักฐานว่าเงินเข้าบัญชีจริงแล้ว
- **`bankMatchedSatang` (ใน `SettlementGroup`)**: เป็น **ยอดเงินเข้าจริงจาก Bank Statement** ที่จับคู่ได้ (`matched_exact_ref`, `matched_amount_date`, `bank_mismatch`, `missing_in_bank`) โดยคำนวณ `bankDiffSatang = bankMatchedSatang - expectedBankPayout`

### 4.7 ตารางตัวอย่าง Raw -> Normalized และสูตรตรวจสอบ

| Field (`FinancialBreakdown`) | `DeductionType` | Raw Value (CSV) | `signRule` | `normalizedSatang` | สูตรอธิบาย `diffSatang` |
| --- | --- | --- | --- | ---: | --- |
| `platformFeeSatang` | `commission_fee` | `"-45.00"` | `'raw'` | `-4500` | `expected 100000 + (-4500) = 95500` |
| `platformFeeSatang` | `payment_fee` | `"15.00"` | `'normalized'` | `-1500` | `expected 100000 + (-1500) = 98500` |
| `campaignFeeSatang` | `campaign_fee` | `"20.00"` | `'normalized'` | `-2000` | `expected 100000 + (-2000) = 98000` |
| `taxSatang` | `tax` | `"-5.00"` | `'raw'` | `-500` | `expected 100000 + (-500) = 99500` |
| `voucherSubsidySatang` | `voucher_subsidy` | `"30.00"` | `'raw'` | `+3000` | `expected 42000 + 3000 = 45000` |
| `shippingChargedSatang` | `shipping_charged` | `"-30.00"` | `'raw'` | `-3000` | `expected 118000 + (-3000) = 115000` |
| `shippingSubsidySatang` | `shipping_subsidy` | `"25.00"` | `'raw'` | `+2500` | `expected 50000 + 2500 = 52500` |
| `refundSatang` | `refund` | `"-124.50"` | `'raw'` | `-12450` | `expected 89000 + (-12450) = 76550` |
| `returnSatang` | `return` | `"10.00"` | `'normalized'` | `-1000` | `expected 100000 + (-1000) = 99000` |
| `adjustmentSatang` | `adjustment` | `"150.00"` / `"-50.00"` | `'raw'` | `+15000` / `-5000` | บวก/ลบตามกระแสเงินจริง |

**สมการตรวจสอบ `unexplainedSatang` สำหรับรายการ `mismatch`**:
$$\text{explainedSatang} = \sum_{d \in \text{observedDeductions},\ d.\text{breakdownField} \neq \text{bankPayoutSatang}} d.\text{normalizedSatang}$$
$$\text{unexplainedSatang} = \text{diffSatang} - \text{explainedSatang}$$
(หาก `|unexplainedSatang| <= 1` สตางค์ ปัดเป็น `0` และ `FinancialBreakdown[field] === Σ d.normalizedSatang` เสมอ)

---

## 5. 4 ระดับหลักฐาน (Evidence Tiers) และการจัดการ `unknown` / `missing`

| Tier | สถานะ (`ReconcileStatus`) | ความหมายทางการเงิน | ยอดที่นับเข้า Tier | นับเป็นเงินรับจริง (`proven`) หรือไม่ |
| --- | --- | --- | --- | --- |
| **`proven`** (Realized) | `matched`, `mismatch` | มีทั้ง Order และ Payout จับคู่กันได้ | `provenSatang = actualSatang` | **ใช่** |
| **`estimated`** (Pending) | `missing_payout` | มี Order แต่ยังไม่พบการโอนเงิน | `estimatedSatang = expectedSatang`, `missingSatang = expectedSatang` | **ไม่** (`actualSatang = 0`, `provenSatang = 0`) |
| **`missing`** (Orphan / Shortfall) | `missing_order` และส่วนต่างขาดฝั่ง `mismatch` | เงินโอนไม่มีออเดอร์อ้างอิง หรือยอดโอนขาดจากออเดอร์ | `missingOrder`: `missingSatang = actualSatang`; `mismatch` (`diff < 0`): `missingSatang = expectedSatang - actualSatang` | **ไม่** (`missing_order` มี `provenSatang = 0`) |
| **`invalid`** (Quarantined) | `invalid_row` | ขาด `sourceRef`, เลข `E+`, ค่าเงินผิดรูปแบบ หรือแถวโอนซ้ำ 100% | `invalidSatang = parsedOptionalAmount ?? 0` | **ไม่** (คัดออกจากยอด Order, Payout, Proven, Estimated, Missing ทั้งหมด) |

### กฎห้ามเดาสาเหตุ (Strict Evidence-Only Rule)
- หาก `status === 'mismatch'` และไม่มีทั้ง `ObservedDeduction`, ไม่มี `hasPartialRefund`, และไม่ใช่ `cross_period`:
  - `exception.code` **ต้องเป็น `'unknown'`**
  - `exception.unexplainedSatang = diffSatang`
  - ระบบ **ห้ามเดา** ว่าเกิดจากค่าธรรมเนียม กี่ % หรือค่าส่ง จากขนาดตัวเลขส่วนต่างโดยเด็ดขาด
- หากเป็น `missing_payout` -> `pending_settlement_cycle` (ไม่เดาว่าถูกยกเลิก)
- หากเป็น `missing_order` -> `orphan_payout_no_order` (หรือ `cross_period_adjustment` เมื่อมีหลักฐานคำสำคัญงวดก่อนในหมายเหตุ)

---

## 6. โครงสร้าง `ObservedDeduction` และความสัมพันธ์กับ `FinancialBreakdown`

```ts
export interface ObservedDeduction {
  type: DeductionType;            // แยก commission_fee, payment_fee, transaction_fee, platform_fee, ฯลฯ
  breakdownField: BreakdownFieldKey;
  rawLabel: string;               // ชื่อคอลัมน์ต้นทาง หรือข้อความ Transaction Type / Note
  sourceFile?: string;            // ชื่อไฟล์ต้นทาง
  sheetName?: string;             // ชื่อชีต (กรณี .xlsx)
  rowNumber: number;              // เลขแถวในไฟล์ต้นทาง (originalRowNumber)
  columnName: string;             // คอลัมน์ที่อ่านค่านี้มา
  rawValue: string;               // ค่าสตริงดิบก่อน normalize
  rawSatang: number;              // ค่าสตางค์ก่อนกลับเครื่องหมาย
  normalizedSatang: number;       // ค่าสตางค์สุทธิหลัง normalize ตาม signRule
  signRule: 'raw' | 'normalized'; // ระบุว่าคงเครื่องหมายเดิมหรือ normalize จากค่าบวก
  evidenceTier: EvidenceTier;     // proven | estimated | missing | invalid
}
```

`FinancialBreakdown` คำนวณจาก `summarizeObservedDeductions(observedDeductions)` โดยตรง ไม่ใช่ตัวเลขที่แก้ไขแยกต่างหาก ทำให้ทุกยอดในสรุปสามารถสืบย้อนกลับไปยัง `sourceFile`, `sheetName`, `rowNumber`, `columnName`, `rawValue` และ `signRule` ได้ 100%
