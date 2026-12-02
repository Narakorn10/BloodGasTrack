# คู่มือนำเข้าผู้ใช้และหอ (โหมด `--sheets Wards,Users`) — เจ้าของทำเอง

> เอกสารนี้ไม่มีข้อมูลจริงและไม่มีค่าลับ ค่าที่ต้องใส่เองเขียนเป็น `<...>`
> ใช้แทน `REHEARSAL.md` สำหรับระบบใหม่: นำเข้าเฉพาะ **ผู้ใช้** กับ **หอ** (ไม่นำเข้า Records/Logs ไม่ย้ายประวัติเดิม)
> ใช้ซ้ำได้สองรอบ: (ก) ซ้อมบน Neon branch `preview` ก่อน (ข) นำเข้าจริงบน branch `main` ของโปรเจกต์ใหม่ เมื่อเจ้าของอนุมัติ

## สิ่งที่โหมดนี้ทำและไม่ทำ
- อ่านเฉพาะ `wards.json` และ `users.json` — **ไม่เปิดอ่าน** `records.json` / `logs.json` แม้มีอยู่ในโฟลเดอร์
- เขียน `wards`, `users`, `user_wards` (การผูกหอของช่าง), `import_raw` · **ไม่เขียน** `reagent_status` และ `audit_log`
- กฎของหอและ role (ผิดกฎ = หยุดทั้งหมดก่อนแตะฐาน รายงานเลขแถวให้ ไม่แสดงชื่อ):
  - **admin**: ไม่ผูกหอ (เห็นทุกหอ) ช่อง Ward จะถูกข้ามและขึ้นธง `admin_ward_ignored` (ไม่สร้างหอเพิ่ม)
  - **user** (ชื่อ role เดิมในชีต) = ผู้ใช้ประจำหอ (`ward`) · role อื่นที่ไม่รู้จักยังขึ้นธง `role_unrecognized` เหมือนเดิม
  - **ผู้ใช้ประจำหอ**: ช่อง Ward ต้องตรงกับชื่อหอในแท็บ Wards (ไม่สนตัวพิมพ์/ช่องว่างหัวท้าย) ไม่ตรงหรือว่าง = หยุด `ward_unknown_for_user`
  - **ช่าง (technician)**: ช่อง Ward แยกหลายหอด้วย `,` `;` `/` หรือขึ้นบรรทัดใหม่ แต่ละชื่อต้องตรงกับหอในแท็บ Wards (ไม่ตรง = หยุด `ward_unknown_for_user`) · ช่องว่าง = หยุด `technician_no_ward` (ไม่ตีความว่าเข้าได้ทุกหอ)
  - ชื่อหอที่มีตัวคั่นข้างบนอยู่ในชื่อเอง (เช่น `A/B`) แยกให้ช่างไม่ได้ จะหยุดด้วย `ward_unknown_for_user` ให้ตั้งชื่อหอใหม่ในแท็บ Wards
- ผู้ใช้ที่ไฟล์ส่งออกมีแฮช SHA-256 เดิม (คอลัมน์ `legacySha256`) ล็อกอินด้วยรหัสเดิมได้แล้วระบบเปลี่ยนเป็น bcrypt เอง · ที่ไม่มีแฮชเป็น `must_reset`

## ก่อนเริ่ม
- Node 24 · เครื่องตั้งโซนเวลาเป็น `Asia/Bangkok` (ตัวนำเข้าหยุดเองถ้าไม่ใช่) · `psql` ในเครื่อง
- ตัวนำเข้าอ่านชื่อหัวคอลัมน์จาก `migration/legacy/Code.js` (สำเนาอ่านอย่างเดียวของ Code.js เดิม เก็บไว้หลัง PR 25 ลบ Code.js ที่ root)
- ติดตั้งไดรเวอร์ชั่วคราว (ไม่แก้ `package.json`): `cd migration && npm install --no-save pg@8 && cd ..`
- ไฟล์ส่งออกเป็นรูปแบบเดียวกับ `migration/export-sheets.gs` (`manifest.json`, `wards.json`, `users.json`; `spreadsheetTimeZone` ต้องเป็น `Asia/Bangkok`) ถ้าแปลงจาก xlsx ให้แปลงในเครื่องนี้เท่านั้น แล้ววางที่ `migration/exports/<โฟลเดอร์>/` (โฟลเดอร์นี้ถูก `.gitignore` กันไว้)

## 1. ตั้งค่าไฟล์ลับในเครื่อง (ไม่ขึ้น repo)
`migration/.env.local` (ตรวจด้วย `git check-ignore migration/.env.local` ต้องพิมพ์ชื่อไฟล์กลับมา):
```
MIGRATION_DATABASE_URL="<connection string ของเจ้าของ (owner) บน branch ที่จะนำเข้า แบบ direct คือโฮสต์ที่ไม่มี -pooler>"
```
ก่อนก๊อป ตรวจชื่อ branch บนหัว Console ให้ตรง (`preview` หรือ `main` ตามรอบ) และโฮสต์เป็น `ap-southeast-1` · ห้ามส่งค่าในแชท/PR/รายงาน บอกแค่ "ตรง/ไม่ตรง"

## 2. สร้างตาราง (ถ้ายังไม่มี) — ต้องรันทั้งสองไฟล์ตามลำดับ
```
set -a; . migration/.env.local; set +a
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f frontend/db/migrations/0001_init.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f frontend/db/migrations/0002_user_wards.sql
```
`0002` สร้างตาราง `user_wards` (ช่างหลายหอ) ถ้าไม่ได้รัน ตัวนำเข้าโหมดนี้จะล้มแล้วย้อนทั้งหมด · role `bgt_app` ตั้ง `LOGIN` + รหัสเองตามข้อ 3 ของ `REHEARSAL.md`

## 3. ซ้อมแห้ง (ไม่เขียนฐาน)
```
node migration/import.ts --input migration/exports/<โฟลเดอร์ส่งออก> --sheets Wards,Users
```
อ่านรายงาน (มีแต่ตัวเลข/เลขแถว): ต้องมีบรรทัด `โหมด --sheets: ข้าม Records, Logs` · จำนวนหอและผู้ใช้ตรงที่คาด · `user_wards = <จำนวนการผูกหอของช่างทุกคนรวมกัน>` · ธงที่ไม่ใช่ `admin_ward_ignored` ให้หยุดแล้วส่งรหัสธงมาดู
ถ้าตัวนำเข้าหยุด (`ward_unknown_for_user`, `technician_no_ward`) → แก้ชีตตามเลขแถวที่บอก แล้วส่งออกใหม่

## 4. นำเข้าจริง
```
node --env-file=migration/.env.local migration/import.ts --input migration/exports/<โฟลเดอร์ส่งออก> --sheets Wards,Users --apply
```
เขียนทั้งหมดใน transaction เดียว (ล้ม = ไม่เหลืออะไร) · รันซ้ำด้วยไฟล์เดิมจะตอบว่านำเข้าไปแล้ว ไม่ซ้ำข้อมูล · ตารางปลายทางต้องว่าง (มีข้อมูลอยู่แล้ว = หยุด ไม่เขียนทับ)

## 5. ตรวจความครบถ้วน (ต้องผ่านทุกข้อที่ตรวจ)
```
node --env-file=migration/.env.local migration/verify.ts --input migration/exports/<โฟลเดอร์ส่งออก> --sheets Wards,Users
```
ต้องได้ `pass` ทุกข้อ รวม `no_password_material` และ `field_by_field` (รวมการผูกหอของช่าง) · ข้อ `records_logs` จะขึ้น "ข้าม" เสมอ (ไม่ได้นำเข้า ไม่ใช่ผ่าน)
ตัวเลขที่ควรได้ (ตามแผนระยะ 1): wards = 3 · users = 11 · `legacy_sha256` + `must_reset` = 11 · admin ที่ `ward_id IS NULL` = จำนวนแอดมิน · ช่างแต่ละคนมีแถวใน `user_wards` ตามหอที่ดูแล

## 6. ลบไฟล์ส่งออก (ทำทันทีหลังข้อ 5 ผ่าน)
ไฟล์ส่งออกมีแฮชรหัสผ่าน ต้องไม่ค้างไว้:
- `rm -rf migration/exports/<โฟลเดอร์ส่งออก>` (รวม `import-report.*` และ `verify-report.*` ในโฟลเดอร์เดียวกัน)
- ลบไฟล์ xlsx ต้นทางและไฟล์แปลงชั่วคราวที่อื่นในเครื่อง (ถ้ามี) · ตรวจ `ls migration/exports/` ว่างหรือไม่มีโฟลเดอร์นั้น

## ล้างเพื่อซ้อมใหม่ (เฉพาะ branch `preview`)
⚠ **ลบข้อมูลทั้งหมดบน branch ที่ต่ออยู่** ตรวจชื่อ branch ก่อนรันทุกครั้ง · ต้องรัน rollback ของ 0002 ก่อน 0001
```
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f frontend/db/migrations/0002_user_wards_rollback.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f frontend/db/migrations/0001_init_rollback.sql
```
แล้วทำข้อ 2 ใหม่ (rollback ลบ role `bgt_app` ด้วย ต้องตั้ง `LOGIN` + รหัสใหม่)

## รายงานกลับ (เฉพาะตัวเลข ห้ามมีชื่อผู้ใช้/ชื่อหอจริง/แฮช)
- ตารางจำนวนแถว (wards / users / user_wards / import_raw) และ `legacy_sha256` กี่คน / `must_reset` กี่คน
- รหัสธงที่ขึ้น (ถ้ามี) พร้อมจำนวน
- ผล verify (pass/fail ต่อข้อ)
- ยืนยันว่าลบไฟล์ส่งออกแล้ว (ข้อ 6)
