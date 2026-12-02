-- BloodGasTrack migration 0003: เมนูตั้งค่า (รหัสชั่วคราว, บันทึกการกระทำของแอดมิน, สิทธิ์เขียน user_wards)
-- ไม่มีรหัสผ่าน แฮชรหัส หรือ connection string ในไฟล์นี้
-- ลำดับ deploy: รันไฟล์นี้บนฐานก่อน แล้วจึง merge โค้ดที่อ่านคอลัมน์ใหม่ (ไม่งั้นล็อกอินล้มทุกคน)
-- ย้อนกลับ: 0003_settings_rollback.sql (ต้องรันก่อน 0002_user_wards_rollback.sql)

-- รหัสชั่วคราว: เก็บเป็น bcrypt ปกติ + ธงบังคับเปลี่ยน + เวลาหมดอายุ (ไม่ใช้ must_reset เพราะ CHECK ของ 0001 ห้ามมีแฮช)
ALTER TABLE users
  ADD COLUMN password_must_change boolean NOT NULL DEFAULT false,
  ADD COLUMN password_temp_expires_at timestamptz,
  ADD CONSTRAINT users_temp_requires_bcrypt CHECK (NOT password_must_change OR (password_state = 'bcrypt' AND password_temp_expires_at IS NOT NULL));

-- บันทึกการกระทำของแอดมิน/การเปลี่ยนรหัสตัวเอง (แยกจาก audit_log ที่ผูกกับหอ)
CREATE TABLE admin_audit (
  id            uuid PRIMARY KEY,                 -- = requestId
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  actor_user_id bigint NOT NULL REFERENCES users(id),
  action        text NOT NULL CHECK (action IN ('user_create','user_update','user_deactivate','user_activate','user_reset_password','ward_create','ward_rename','ward_close','ward_reopen','self_change_password')),
  target_user_id bigint REFERENCES users(id),
  target_ward_id bigint REFERENCES wards(id),
  changes       jsonb NOT NULL DEFAULT '[]'::jsonb
                CHECK (NOT jsonb_path_exists(changes, 'lax $.** ? (@.type() == "object").keyvalue() ? (@.key like_regex "password|hash|token" flag "i")'))
);
CREATE INDEX admin_audit_time_idx ON admin_audit (occurred_at DESC);

GRANT SELECT, INSERT ON admin_audit TO bgt_app;
-- 0002 ให้แค่ SELECT; ตารางเชื่อมนี้เป็นตารางเดียวที่ให้ DELETE (ไม่ใช่ประวัติ)
GRANT INSERT, DELETE ON user_wards TO bgt_app;
