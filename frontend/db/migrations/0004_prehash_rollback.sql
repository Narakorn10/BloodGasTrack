-- ย้อนกลับ migration 0004_prehash.sql
-- คำเตือน: ผู้ใช้ที่ตั้งรหัสแบบ pre-hash แล้ว (password_prehash = true) จะตรวจรหัสแบบเดิมไม่ได้ จึงถูกตั้งเป็น must_reset
--   (ลบแฮชของคนเหล่านั้น ต้องให้แอดมินรีเซ็ตรหัสใหม่) ผู้ใช้ที่เป็น bcrypt ตรง ๆ ไม่ถูกแตะ
-- รันซ้ำได้ (ไม่ error และไม่ทำอะไรถ้าย้อนกลับไปแล้ว) · ต้องรันก่อน 0003_settings_rollback.sql · ไม่มีรหัสผ่านหรือความลับในไฟล์นี้

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'password_prehash') THEN
    EXECUTE $q$UPDATE users SET password_state = 'must_reset', password_hash = NULL, legacy_sha256 = NULL,
                               password_prehash = false, password_must_change = false, password_temp_expires_at = NULL, updated_at = now()
                 WHERE password_prehash$q$;
  END IF;
END
$$;

ALTER TABLE IF EXISTS users DROP CONSTRAINT IF EXISTS users_prehash_requires_bcrypt;
ALTER TABLE IF EXISTS users DROP COLUMN IF EXISTS password_prehash;
