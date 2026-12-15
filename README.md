# PGR — Order-to-Payout Reconciliation

เครื่องมือกระทบยอดคำสั่งซื้อกับยอดโอนเงิน (Order-to-Payout & Bank Settlement Reconciliation) สำหรับผู้ขาย Shopee, TikTok Shop และ Lazada

> **ขอบเขตการทำงานจริง (Privacy & Offline Scope):**
> ประมวลผลไฟล์ใน browser ระหว่างใช้งาน ข้อมูลที่อัปโหลดจะไม่ถูกส่งไป server โดย flow ปัจจุบัน
> *(ยังไม่มี PWA / Service Worker offline cache — การรีโหลดหน้าเว็บยังต้องใช้อินเทอร์เน็ต)*

> **หมายเหตุเกี่ยวกับข้อมูลตัวอย่างและ Fixtures:**
> ชุดข้อมูลทั้งหมดใน `src/data/demoDataset.ts`, `src/data/goldenFixtures.ts` และ `src/data/fixtures/` เป็น **ข้อมูลสมมติ (Synthetic Mock Data)** ที่สร้างขึ้นเพื่อจำลองโครงสร้างหัวคอลัมน์ (Column Schemas) ของ Shopee, TikTok Shop และ Lazada Seller Center สำหรับการทดสอบและสาธิตเท่านั้น — **ไม่ใช่ข้อมูลจริงของร้านค้าหรือผู้ซื้อที่นำมาลบ PII**

---

## คำสั่งหลักในการพัฒนาและตรวจสอบ

```bash
npm install
npm run lint        # ตรวจ TypeScript (tsc --noEmit)
npm test            # รันชุดทดสอบ Vitest
npm run build       # สร้าง production build ใน dist/
npm run preview     # ทดสอบเสิร์ฟ production build
npm run benchmark   # รันชุดทดสอบสเกลและหน่วยความจำ 10k–200k แถว
```

---

## Step 9: Scale & Memory Benchmark (10,000 – 200,000 Rows/Side)

### เหตุผลที่ต้องทดสอบและใส่ Guard
- `workerClient.ts` อ่านไฟล์ทั้งหมดเป็น `ArrayBuffer` ผ่าน `file.arrayBuffer()` ก่อนส่งเข้า Web Worker
- Web Worker ช่วยไม่ให้ UI main thread ค้าง **แต่ไม่ใช่ streaming parser** และไม่ได้ทำให้ใช้หน่วยความจำต่ำ เพราะทุกแถวถูกสร้างเป็น object (`CsvRow`, `NormalizedRow`, `ReconciledRecord`, `EvidenceItem`) และถูก clone/serialize ระหว่าง Worker ↔ Main Thread ↔ IndexedDB

### สภาพแวดล้อมที่ใช้ทดสอบ Benchmark (`npm run benchmark`)
- **Runner**: `scripts/benchmark.ts` รันแต่ละ tier ใน isolated subprocess (`--max-old-space-size=2048 --expose-gc`, timeout 65 วินาทีต่อ tier) เพื่อจำลองขีดจำกัดหน่วยความจำต่อแท็บของ Chromium/V8 และเก็บ failure mode ได้โดยไม่ทำให้ระบบหลักค้าง
- **Runtime**: Node `v22.24.0` (V8 `12.4.254.21-node.57`), Linux `x64`, Host RAM `4,096 MB`
- **Browser target note**: ในเบราว์เซอร์จริง (เช่น Chrome / Edge Chromium Desktop) ค่า IndexedDB persistence จะช้ากว่าตัวเลข `saveIdbSim` ของ Node เนื่องจากมี disk transaction I/O และ Storage Quota ของเบราว์เซอร์เพิ่มเข้ามา และยังไม่มีการรัน headless Chromium automated test ใน container นี้ (container ไม่มี binary ของ Chrome/Playwright ติดตั้งอยู่)

### ผลลัพธ์ Benchmark (ทำซ้ำได้ด้วย `npm run benchmark`)

#### 1. Synthetic Multi-Platform Dataset (มีคอลัมน์ Breakdown 6 ฟิลด์ + Bank Statement)
| Rows / Side | Total Input Rows | Raw CSV | Read (`arrayBuffer`) | Parse | Merge | Dry-Run | Reconcile | Save IDB Sim (`structuredClone` + `v8.serialize`) | Session Size | Result Object Size | Heap Delta | RSS | Status / Failure Mode |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| 10,000 | 19,520 | 1.35 MB | 6 ms | 125 ms | 49 ms | 368 ms | 4,570 ms | 197 ms | 5.22 MB | 67.40 MB | 105.07 MB | 389.16 MB | **OK** |
| 50,000 | 97,600 | 6.75 MB | 27 ms | 427 ms | 129 ms | 1,614 ms | 23,218 ms | 744 ms | 26.23 MB | 338.26 MB | 510.02 MB | 1,254.73 MB | **OK** |
| 100,000 | 195,200 | 13.49 MB | 61 ms | 867 ms | 231 ms | 2,956 ms | 45,328 ms | 1,592 ms | 52.69 MB | 679.58 MB | 1,013.38 MB | 2,303.30 MB | **OK (Heavy)** |
| 200,000 | 400,000 | ~27 MB | — | — | — | — | — | — | — | ~1.35 GB (est.) | — | >4,096 MB | **TIMEOUT / OOM** (เกิน 65s GC thrash ที่ heap cap 2 GB และเกิน 4 GB RAM ในรอบรันเต็ม) |

#### 2. Synthetic Seller-Schema Mock Dataset (ข้อมูลสมมติจำลองหัวคอลัมน์จาก `src/data/goldenFixtures.ts` ของ Shopee + TikTok + Lazada — ไม่ใช่ข้อมูลจริง)
| Rows / Side | Total Input Rows | Raw CSV | Read (`arrayBuffer`) | Parse | Merge | Dry-Run | Reconcile | Save IDB Sim | Session Size | Result Object Size | Heap Delta | RSS | Status / Failure Mode |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| 10,000 | 19,757 | 1.26 MB | 6 ms | 124 ms | 82 ms | 311 ms | 2,449 ms | 123 ms | 4.83 MB | 37.52 MB | 63.22 MB | 305.53 MB | **OK** |
| 50,000 | 98,785 | 6.29 MB | 30 ms | 386 ms | 212 ms | 1,322 ms | 11,745 ms | 716 ms | 24.26 MB | 188.22 MB | 217.02 MB | 862.16 MB | **OK** |
| 100,000 | 197,570 | 12.58 MB | 62 ms | 966 ms | 352 ms | 2,434 ms | 23,602 ms | 1,368 ms | 48.80 MB | 378.21 MB | 675.50 MB | 1,500.63 MB | **OK** |
| 200,000 *(1.5GB single run)* | 395,140 | 25.17 MB | 142 ms | 1,990 ms | 845 ms | 5,652 ms | 50,747 ms | 5,008 ms | 97.68 MB | 757.20 MB | 708.36 MB | 2,294.92 MB | **TIMEOUT (>65s)** ใน isolated 65s cap / ใช้ ~50.7s reconcile + 2.29 GB RSS เมื่อเพิ่ม timeout เป็น 90s |

### Guard & UX Failure Modes ที่เพิ่มในแอป (`src/utils/memoryGuards.ts`, `src/App.tsx`)
1. **Pre-read File Size Guard** (ทำงานก่อน `file.arrayBuffer()`):
   - จำกัดขนาดต่อไฟล์: CSV ≤ **20 MB**, Excel (`.xlsx/.xls`) ≤ **10 MB** (เนื่องจากไฟล์ XLSX บีบอัดข้อมูล 5–10 เท่าเมื่อแตกใน SheetJS)
   - จำกัดขนาดรวมทั้ง Session ≤ **30 MB**
   - หากเกิน ระบบจะหยุดทันทีก่อนจองหน่วยความจำ พร้อมแจ้งเตือนและแนะนำให้แบ่งไฟล์รายสัปดาห์/รายเดือน/รายแพลตฟอร์ม
2. **Post-parse Row Threshold Guard**:
   - เกิน **50,000 แถวรวม**: แสดงแบนเนอร์เตือนปริมาณข้อมูลสูงและแนะนำแบ่งไฟล์
   - เกิน **60,000 แถวรวม**: ข้ามการบันทึกข้อมูลแถวดิบลง IndexedDB อัตโนมัติเพื่อลดความเสี่ยง `QuotaExceededError` หรือเบราว์เซอร์ค้างระหว่าง `structuredClone`
   - เกิน **150,000 แถวรวม**: บล็อกการรัน Reconcile เพื่อป้องกันแท็บเบราว์เซอร์ค้าง/crash พร้อมแนะนำแบ่งไฟล์
3. **Stage Progress, Cancel Request และ Duplicate-Run Lock**:
   - แสดงสถานะแยกตามขั้นตอน: `1. Parse` → `2. Merge` → `3. Reconcile` → `4. Save IndexedDB`
   - ปุ่ม **"ยกเลิกคำสั่ง"** ยกเลิก `AbortController` และ terminate Web Worker ทันทีเพื่อคืน CPU/RAM
   - ปิดปุ่มอัปโหลด/Demo/ยืนยัน Mapping ระหว่างมีงานกำลังทำงาน ป้องกันการกดรันซ้ำซ้อน

---

## Step 10: Local-First, Offline & Privacy Audit (Production Build)

ผลการตรวจสอบ `npm run build` (`dist/`) และเสิร์ฟผ่าน `vite preview`:

| รายการตรวจ | ผลที่พบจริง | หมายเหตุ |
| --- | --- | --- |
| 1. Service Worker / PWA | **ไม่มี** | `dist/` มีเฉพาะ `index.html`, `assets/index-*.js`, `assets/index-*.css`, `assets/reconcile.worker-*.js` ไม่มี `sw.js` หรือ `manifest.webmanifest` (`/sw.js` และ `/manifest.webmanifest` คืนค่า HTML fallback) |
| 2. Network-off Reload Test | **ไม่ผ่านเมื่อรีโหลดหน้าเว็บ** | `vite preview` ตอบ `Cache-Control: no-cache` และไม่มี Service Worker จึงไม่สามารถเปิด/รีโหลดหน้าเว็บใหม่ได้เมื่อปิดอินเทอร์เน็ต (หน้าเว็บที่เปิดค้างไว้แล้วสามารถประมวลผลไฟล์ใน RAM/Worker ต่อได้) |
| 3. Network Requests ใน Production | **Same-origin เท่านั้น (0 external requests)** | `dist/index.html` โหลดเฉพาะ `/assets/index-*.js`, `/assets/index-*.css`, `/assets/reconcile.worker-*.js` และฟอนต์ self-hosted (`@fontsource/ibm-plex-sans-thai`, `@fontsource/plus-jakarta-sans`, `@fontsource/ibm-plex-mono`) จาก origin เดียวกัน — **ไม่มี** Google Fonts CDN, analytics, remote API, หรือ source map (`*.map` = 0 ไฟล์) |
| 4. AI / Server Dependencies | **ไม่มีการเรียกใช้งาน** | `package.json` มีเพียง `react`, `react-dom`, `lucide-react`, `xlsx` — ไม่มี SDK หรือ API ของ AI/LLM ใด ๆ ในโค้ด (`metadata.json` คงฟิลด์ `majorCapabilities` ตามข้อกำหนดแพลตฟอร์ม AI Studio เท่านั้น) |
| 5. การลบข้อมูล IndexedDB และ Reset Session | **มีครบทั้งสองระดับ** | ปุ่ม **"ล้าง Session ปัจจุบัน"** (`clearSessionWithResult`) ลบไฟล์ใน Session ปัจจุบัน, ลบ Recipe รายตัวได้ และปุ่ม **"ลบข้อมูล IndexedDB ทั้งหมด"** (`clearAllLocalDataWithResult`) ล้างทั้ง `sessions` และ `recipes` ออกจาก IndexedDB |
| 6. การ Export ไฟล์ | **ดาวน์โหลดในเครื่อง 100%** | Export CSV และ ZIP (`claim-evidence-bundle.zip`) สร้างผ่าน `new Blob(...)` + `URL.createObjectURL(blob)` ในเบราว์เซอร์โดยไม่ส่งออกไปยัง server |
