# Blood Gas Tracker Project

ระบบบันทึกสถานะน้ำยาเครื่อง Blood Gas สำหรับห้องปฏิบัติการ (ระบบใหม่: Next.js + Neon Postgres บน Vercel)

## โครงสร้างโปรเจค
- **frontend/**: เว็บแอป Next.js (มือถือก่อน ภาษาไทย) รันบน Vercel region `sin1`
  - `src/app`, `src/components`: หน้าจอ
  - `src/server`: API `/api/rpc` และกฎธุรกิจ (ล็อกอิน, บันทึก, ตั้งค่า)
  - `src/lib`: โค้ดฝั่งไคลเอนต์ที่ใช้ร่วมกัน
  - `db/migrations/`: migration ของ Postgres (0001–0004 พร้อมไฟล์ rollback)
- **index.html, guide.html (root)**: ไฟล์เหลือจากระบบเดิม ไม่ใช้งานแล้ว

## รายละเอียดทางเทคนิค
- **Database:** Neon Postgres (สิงคโปร์) เชื่อมด้วย role สิทธิ์น้อย (`audit_log` เพิ่ม/อ่านอย่างเดียว) ค่าเชื่อมต่ออยู่ใน `DATABASE_URL` บน Vercel เท่านั้น ห้ามใส่ในไฟล์ใด ๆ
- **เทสต์:** `cd frontend && npm test` (vitest + PGlite)
- **ข้อควรระวัง:** repo นี้เป็นสาธารณะ ห้ามมีข้อมูลจริง รหัสผ่าน แฮช หรือค่าลับ · merge เข้า `main` = deploy production บน Vercel ทันที ต้องผ่าน PR และ preview เสมอ

## ระบบเดิม
Google Apps Script / Google Sheet ปิดใช้งานแล้ว โค้ดเดิม (`Code.js` ฯลฯ) ดูได้จากประวัติ git ก่อน commit `5465ef3`
