-- ย้อนกลับ migration 0003_settings.sql: ลบ admin_audit, คอลัมน์รหัสชั่วคราวของ users และสิทธิ์เขียน user_wards
-- คำเตือน: ลบประวัติ admin_audit ทั้งหมด และการตั้งรหัสชั่วคราวค้างอยู่ (ผู้ใช้เหล่านั้นยังใช้รหัสชั่วคราวล็อกอินได้แบบปกติ)
-- รันซ้ำได้ (ไม่ error ถ้าลบไปแล้ว) · ต้องรันก่อน 0002_user_wards_rollback.sql · ไม่มีรหัสผ่านหรือความลับในไฟล์นี้

DROP TABLE IF EXISTS admin_audit;

ALTER TABLE IF EXISTS users DROP CONSTRAINT IF EXISTS users_temp_requires_bcrypt;
ALTER TABLE IF EXISTS users DROP COLUMN IF EXISTS password_must_change;
ALTER TABLE IF EXISTS users DROP COLUMN IF EXISTS password_temp_expires_at;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bgt_app') AND to_regclass('public.user_wards') IS NOT NULL THEN
    REVOKE INSERT, DELETE ON user_wards FROM bgt_app;
  END IF;
END
$$;
