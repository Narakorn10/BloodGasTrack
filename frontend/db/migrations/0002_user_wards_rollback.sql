-- ย้อนกลับ migration 0002_user_wards.sql: ลบเฉพาะตาราง user_wards (0001 ไม่ถูกแตะ)
-- คำเตือน: ลบการผูกช่างกับหอทั้งหมด · รันซ้ำได้ (ไม่ error ถ้าลบไปแล้ว) · ไม่มีรหัสผ่านหรือความลับในไฟล์นี้
-- ต้องรันก่อน 0001_init_rollback.sql เสมอ (ตารางนี้อ้างอิง users และ wards)

DROP TABLE IF EXISTS user_wards;
