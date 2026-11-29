# คู่มืองาน 3.2 — ซ้อมย้ายข้อมูลบน Neon branch `rehearsal-1` (เจ้าของทำเอง)

> เอกสารนี้ไม่มีค่าลับ ค่าที่ต้องใส่เองเขียนเป็น `<...>` · **ห้ามแตะ Neon branch `main`** ทุกคำสั่งด้านล่างทำบน `rehearsal-1` เท่านั้น
> ใช้เวลาจริงที่จับได้ในข้อ 8 เป็นความยาวของช่วงหยุดเขียนตอนสลับจริง (ขั้น 5)

## ก่อนเริ่ม
- Node 24 และ `psql` ในเครื่อง · เครื่องต้องตั้งโซนเวลาเป็น `Asia/Bangkok` (ตัวนำเข้าจะหยุดเองถ้าไม่ใช่)
- โค้ดล่าสุดจาก `main` (มีงาน 3.1: ไฟล์ส่งออกมีคอลัมน์ `legacySha256`)
- ติดตั้งไดรเวอร์ฐานข้อมูลชั่วคราวในเครื่อง (ไม่แก้ `package.json`): `cd migration && npm install --no-save pg@8 && cd ..`

## 1. สร้าง Neon branch ซ้อม
Neon Console → โปรเจกต์ของระบบ → Branches → **Create branch** ชื่อ `rehearsal-1` ใช้ `main` เป็นต้นทาง (ตอนนี้ `main` ว่าง จึงได้ branch ว่าง)
จดว่าเลือกถูก branch: ชื่อบนหัวหน้า Console ต้องเป็น `rehearsal-1` ก่อนก๊อป connection string ทุกครั้ง

## 2. ตั้งค่าไฟล์ลับในเครื่อง (ไม่ขึ้น repo)
สร้าง `migration/.env.local` (ถูก `.gitignore` กันไว้ ตรวจด้วย `git check-ignore migration/.env.local` ต้องพิมพ์ชื่อไฟล์กลับมา):
```
MIGRATION_DATABASE_URL="<connection string ของเจ้าของ (owner) บน branch rehearsal-1 แบบ direct คือโฮสต์ที่ไม่มี -pooler>"
VERIFY_APP_DATABASE_URL="<connection string ของ role bgt_app บน rehearsal-1 แบบ direct — ใส่หลังทำข้อ 3>"
```
ใส่ค่าในเครื่องตัวเองเท่านั้น ห้ามส่งในแชท/PR/รายงาน

## 3. สร้างตารางและตั้ง role `bgt_app`
```
set -a; . migration/.env.local; set +a
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f frontend/db/migrations/0001_init.sql
```
ไฟล์นี้สร้าง role `bgt_app` แบบ `NOLOGIN` ให้ตั้งสิทธิ์ล็อกอินและรหัสเอง (พิมพ์รหัสในหน้าต่าง psql เพื่อไม่ให้ค้างใน history):
```
psql "$MIGRATION_DATABASE_URL"
=> ALTER ROLE bgt_app LOGIN;
=> \password bgt_app
=> \q
```
จากนั้นประกอบ connection string ของ `bgt_app` ใส่ใน `VERIFY_APP_DATABASE_URL` (ข้อ 2)

## 4. ส่งออกจากชีตจริง (อ่านอย่างเดียว)
ทำตามหัวไฟล์ `migration/export-sheets.gs` (โปรเจกต์ Apps Script ใหม่ ไม่ deploy, ตั้ง `SPREADSHEET_ID` ใน Script properties แล้ว Run `exportSheetsToPrivateDrive`)
ดาวน์โหลดโฟลเดอร์ `bloodgas-export-<เวลา>` ที่ได้ใน My Drive มาไว้ที่ `migration/exports/` ของเครื่องนี้
- ⚠ **`users.json` มีแฮชรหัสผ่านเดิมของผู้ใช้** (คอลัมน์ `legacySha256`) · อยู่ได้เฉพาะ `migration/exports/` (ถูก `.gitignore`) ห้ามแชร์ ห้ามส่งในแชท ห้ามอัปโหลดที่ไหน
- ตรวจก่อนไปต่อ: `git status` ต้องไม่เห็นไฟล์ในโฟลเดอร์ส่งออก และ `git check-ignore migration/exports/<โฟลเดอร์>/users.json` ต้องพิมพ์ชื่อไฟล์กลับมา
- ดูตัวเลขใน Logger / `manifest.json`: `usersLegacySha256` = จำนวนผู้ใช้ที่มีแฮช (`exported`) กับที่ไม่มี (`notExported` = ต้องตั้งรหัสใหม่)

## 5. ซ้อมแห้ง แล้วนำเข้าจริง
```
node migration/import.ts --input migration/exports/<โฟลเดอร์ส่งออก>
```
อ่านรายงาน (ไม่มีชื่อผู้ใช้/แฮช มีแต่จำนวน): จำนวนแถวต่อชีต, ธง, และบรรทัด `legacy_sha256 = N · must_reset = M` · ถ้าตัวนำเข้า `หยุด [...]` ให้แก้ตามข้อความก่อน ห้ามฝืน
ตัวเลขไหนแปลก (เช่น must_reset สูงผิดปกติ) ให้หยุดและปรึกษาก่อน แล้วค่อยเขียนจริง:
```
node --env-file=migration/.env.local migration/import.ts --input migration/exports/<โฟลเดอร์ส่งออก> --apply
```

## 6. ตรวจความครบถ้วน (ต้องผ่านทุกข้อ)
```
node --env-file=migration/.env.local migration/verify.ts --input migration/exports/<โฟลเดอร์ส่งออก> --rehearsal
```
ต้องได้ `pass` ทุกข้อ รวม `no_password_material` (legacy_sha256 ตรงกับไฟล์ส่งออก, ไม่มี bcrypt, ไม่มีแฮชใน `import_raw`) และ `app_role_privileges` (role แอปลบ/แก้ประวัติไม่ได้) ถ้ามีข้อ `fail` ให้เก็บข้อความ (ไม่มีข้อมูลส่วนตัว) ส่งต่อ ห้ามแก้ฐานเอง

## 7. ลองย้อนกลับและนำเข้าซ้ำ (ต้องได้ผลเหมือนเดิม)
⚠ คำสั่งนี้ **ลบข้อมูลทั้งหมดบน branch** ที่ต่ออยู่ ตรวจชื่อ branch ให้เป็น `rehearsal-1` ก่อนรันทุกครั้ง
```
set -a; . migration/.env.local; set +a
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f frontend/db/migrations/0001_init_rollback.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f frontend/db/migrations/0001_init.sql
```
rollback ลบ role `bgt_app` ด้วย → ต้องทำข้อ 3 ตอนตั้ง `LOGIN` + รหัสใหม่อีกครั้ง (ตั้งรหัสเดิมได้ connection string จะได้ไม่เปลี่ยน) แล้วทำข้อ 5 (`--apply`) และข้อ 6 ซ้ำ
ผลต้องเหมือนรอบแรก: จำนวนแถวต่อตาราง, ตัวเลข `legacy_sha256 / must_reset`, verify `pass`

## 8. จับเวลา
จดเวลาจริง (นาที:วินาที) ของ: ก) ส่งออก (ข้อ 4) · ข) นำเข้า `--apply` (ข้อ 5) · ค) verify (ข้อ 6) · ง) รวม ก+ข+ค
ใช้ `time <คำสั่ง>` ครอบข้อ ข และ ค; ข้อ ก ดูเวลาจาก Logger ของ Apps Script · ค่ารวม + 30 นาที = ช่วงหยุดเขียนที่ต้องแจ้งผู้ใช้ในวันสลับจริง

## 9. ลบไฟล์ส่งออก (ทำทันทีหลังข้อ 7 ผ่าน)
ไฟล์ส่งออกมีแฮชรหัสผ่าน ต้องไม่ค้างไว้:
- ในเครื่อง: `rm -rf migration/exports/<โฟลเดอร์ส่งออก>` (รวมไฟล์รายงาน `import-report.*`, `verify-report.json` ที่อยู่ในโฟลเดอร์เดียวกัน) และสำเนา/ไฟล์ zip ใน Downloads
- ใน Google Drive: ลบโฟลเดอร์ `bloodgas-export-<เวลา>` แล้ว **ล้างถังขยะ** ด้วย
- ปิด/ลบโปรเจกต์ Apps Script ส่งออก หรืออย่างน้อยลบ Script property `SPREADSHEET_ID` ถ้าไม่ใช้อีก (ขั้น 5 ต้องส่งออกใหม่อยู่ดี)
- ตรวจ: `ls migration/exports/` ว่างหรือไม่มีโฟลเดอร์นั้น

## รายงานกลับ (เฉพาะตัวเลข ห้ามมีชื่อผู้ใช้/แฮช/ข้อมูลผู้ป่วย)
- ตารางจำนวนแถว (wards / users / reagent_status / audit_log / import_raw), `legacy_sha256` กี่คน / `must_reset` กี่คน
- ผล verify (pass/fail ต่อข้อ) ของรอบแรกและรอบหลังย้อนกลับ
- เวลาที่ใช้ทั้งหมดตามข้อ 8
- ยืนยันว่าลบไฟล์ส่งออกแล้ว (ข้อ 9)
