-- BloodGasTrack migration 0004: รหัสผ่านที่ตั้งใหม่ใช้ pre-hash (SHA-256 → base64) ก่อน bcrypt
-- เหตุผล: bcrypt ตัดรหัสที่เกิน 72 ไบต์เงียบ ๆ; pre-hash ทำให้ทุกตัวอักษรถูกใช้ตรวจจริง (รหัสไทยยาว/ASCII ยาวได้)
-- password_prehash = false: password_hash เป็น bcrypt ของรหัสตรง ๆ (ผู้ใช้เดิมทั้งหมด ล็อกอินต่อได้ ไม่ถูกแตะ)
-- password_prehash = true:  password_hash เป็น bcrypt ของ base64(sha256(รหัส)) (รหัสที่ตั้งผ่านเว็บตั้งแต่ 0004)
-- ไม่แตะ CHECK ของ 0001 และ users_temp_requires_bcrypt ของ 0003 (prehash ใช้ได้เฉพาะสถานะ bcrypt)
-- ไม่มีรหัสผ่าน แฮชรหัส หรือ connection string ในไฟล์นี้
-- ลำดับ deploy: รันไฟล์นี้บนฐานก่อน แล้วจึง merge โค้ดที่อ่านคอลัมน์ใหม่ (ไม่งั้นล็อกอินล้มทุกคน)
-- ย้อนกลับ: 0004_prehash_rollback.sql (ต้องรันก่อน 0003_settings_rollback.sql)

ALTER TABLE users
  ADD COLUMN password_prehash boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT users_prehash_requires_bcrypt CHECK (NOT password_prehash OR password_state = 'bcrypt');
