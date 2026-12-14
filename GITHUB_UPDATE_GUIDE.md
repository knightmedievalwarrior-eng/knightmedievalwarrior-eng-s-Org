# คู่มือขั้นตอนการอัปเดตโค้ด PGR Order-to-Payout Reconciliation ขึ้น GitHub

เอกสารนี้สรุปขั้นตอนการนำชุดโค้ดล่าสุดทั้งหมด (P0 + P1 + P2) จาก Google AI Studio ไปอัปเดตลงใน GitHub repository ชื่อ **PGR** ให้เป็นปัจจุบันอย่างปลอดภัย

---

## ขั้นตอนที่ 1: ดาวน์โหลดชุดไฟล์ล่าสุดจาก Google AI Studio
1. เปิดหน้าโปรเจกต์ใน **Google AI Studio** แล้วมองหาแถบเครื่องมือมุมขวาบน
2. กดปุ่ม **Download app** เพื่อดาวน์โหลดโปรเจกต์ออกมาเป็นไฟล์ `.zip`
3. แตกไฟล์ `.zip` เอาไว้ในโฟลเดอร์ชั่วคราวบนเครื่อง เช่น `~/Downloads/pgr-aistudio-export`
4. ตรวจสอบว่าภายในมีไฟล์และโฟลเดอร์ครบถ้วน ได้แก่:
   - ไฟล์หลัก: `index.html`, `package.json`, `tsconfig.json`, `vite.config.ts`, `metadata.json`, `.gitignore`, `.env.example`
   - โฟลเดอร์ `src/` ทั้งหมด (`App.tsx`, `main.tsx`, `index.css`, `components/`, `data/`, `types/`, `utils/`, `workers/`)

> **หมายเหตุ:** หากต้องการสร้างเป็น repository ใหม่เลยโดยไม่เกี่ยวกับ repo เดิม สามารถกดปุ่ม **Save to GitHub** บนแถบเครื่องมือ AI Studio ได้โดยตรง แต่ถ้าต้องการอัปเดตลงใน repo `PGR` **ที่มีอยู่แล้ว** ให้ทำต่อในขั้นตอนที่ 2–6 ด้านล่าง

---

## ขั้นตอนที่ 2: เตรียม Repository `PGR` บนเครื่องและแยก Branch
เปิด Terminal (หรือ Git Bash / Command Prompt) แล้วรันคำสั่งตามลำดับ:

1. **Clone repo `PGR`** (ถ้ามีโฟลเดอร์อยู่บนเครื่องแล้ว ให้ข้ามไปข้อ 2 แล้ว `cd` เข้าโฟลเดอร์นั้น):
   ```bash
   git clone https://github.com/<USERNAME_ของคุณ>/PGR.git
   cd PGR
   ```
2. **อัปเดตโค้ดล่าสุดจาก `main` และสร้าง Branch ใหม่สำหรับงานนี้**:
   ```bash
   git checkout main
   git pull origin main
   git checkout -b update/reconciliation-p0-p1-p2
   ```

---

## ขั้นตอนที่ 3: นำไฟล์ใหม่เข้าไปอัปเดตในโฟลเดอร์ `PGR`
คัดลอกไฟล์จากโฟลเดอร์ที่แตกมาจาก ZIP (`pgr-aistudio-export`) มาวางในโฟลเดอร์ `PGR` โดยระวัง **3 จุดสำคัญ**:

1. **ห้ามลบหรือทับโฟลเดอร์ `.git/`** ของ repo `PGR` เด็ดขาด (หากใช้ macOS ให้เลือก **Merge / ผสาน** อย่ากด Replace ทั้งโฟลเดอร์)
2. **เก็บไฟล์เดิมเฉพาะของ repo ไว้** (ถ้ามีอยู่แล้ว) เช่น `README.md`, `LICENSE`, โฟลเดอร์ `docs/` หรือ `.github/`
3. **แทนที่ไฟล์ซอร์สโค้ดและค่าตั้งค่าให้เป็นเวอร์ชันล่าสุด**:
   - ลบโฟลเดอร์ `src/` เดิมใน repo ออกก่อน (ถ้ามี) แล้วคัดลอก `src/` ใหม่ทั้งหมดมาวางแทน เพื่อไม่ให้มีไฟล์เก่าตกค้าง
   - คัดลอก `package.json`, `index.html`, `tsconfig.json`, `vite.config.ts`, `metadata.json`, `.gitignore`, `.env.example` มาอัปเดตทับของเดิม
4. ตรวจสอบไฟล์ `.gitignore` ว่ามี `node_modules/`, `dist/`, `.env*` เพื่อป้องกันการเผลอส่งไฟล์ชั่วคราวหรือ secret ขึ้น GitHub

---

## ขั้นตอนที่ 4: ติดตั้ง Dependencies และทดสอบรันก่อน Push
รันคำสั่งภายในโฟลเดอร์ `PGR` เพื่อยืนยันว่าติดตั้งและทำงานได้สมบูรณ์:

1. **ติดตั้งแพ็กเกจตาม `package.json`**:
   ```bash
   npm install
   ```
2. **รันชุดทดสอบอัตโนมัติ (ต้องผ่านทั้ง 33 เคส)**:
   ```bash
   npm test
   ```
3. **ตรวจสอบ TypeScript**:
   ```bash
   npm run lint
   ```
4. **ทดสอบ Build สำหรับ Production**:
   ```bash
   npm run build
   ```
5. *(ไม่บังคับ)* ทดลองเปิดแอปในเบราว์เซอร์:
   ```bash
   npm run dev
   ```
   เปิด `http://localhost:3000` แล้วลองกดปุ่ม **"โหลดข้อมูลตัวอย่าง (Demo Dataset)"** เพื่อตรวจสอบหน้าจอและการคำนวณ

---

## ขั้นตอนที่ 5: ตรวจสอบความเปลี่ยนแปลงและ Commit
1. ตรวจดูรายการไฟล์ที่จะส่งขึ้น GitHub:
   ```bash
   git status
   ```
   *(ต้องไม่มี `node_modules/`, `dist/` หรือไฟล์ข้อมูลการขายจริงปะปนอยู่)*
2. เพิ่มไฟล์และ Commit:
   ```bash
   git add .
   git commit -m "feat: upgrade local-first order-to-payout reconciliation (P0-P2)"
   ```

---

## ขั้นตอนที่ 6: Push ขึ้น GitHub และ Merge เข้า `main`
1. Push branch ใหม่ขึ้น GitHub:
   ```bash
   git push -u origin update/reconciliation-p0-p1-p2
   ```
2. เข้าไปที่หน้า GitHub ของ repository `PGR`:
   - กดปุ่ม **Compare & pull request** เพื่อตรวจดูการเปลี่ยนแปลงทั้งหมดแล้วกด **Merge pull request** เข้า `main`
   - หรือหากต้องการรวมเข้า `main` จาก Terminal โดยตรง:
     ```bash
     git checkout main
     git merge update/reconciliation-p0-p1-p2
     git push origin main
     ```
