-- ย้อนกลับ migration 0005_line_notify.sql: ลบตารางแจ้งเตือนไลน์ทั้งหมด
-- คำเตือน: ลบการตั้งค่า/การผูกกลุ่ม และประวัติการส่งทั้งหมด (วาง Group ID ใหม่ได้ในเมนูตั้งค่า)
-- แถว admin_audit ที่ใช้ action ของเมนูนี้ "ไม่ถูกลบ": ใส่ CHECK เดิมกลับแบบ NOT VALID (บังคับเฉพาะแถวใหม่)
-- รันซ้ำได้ (ไม่ error ถ้าลบไปแล้ว) · ต้องรันก่อน 0004_prehash_rollback.sql · ไม่มีรหัสผ่านหรือความลับในไฟล์นี้

DROP TABLE IF EXISTS line_notify_sent;
DROP TABLE IF EXISTS ward_line_settings;

ALTER TABLE IF EXISTS admin_audit DROP CONSTRAINT IF EXISTS admin_audit_action_check;
ALTER TABLE IF EXISTS admin_audit ADD CONSTRAINT admin_audit_action_check CHECK (action IN (
  'user_create','user_update','user_deactivate','user_activate','user_reset_password',
  'ward_create','ward_rename','ward_close','ward_reopen','self_change_password'
)) NOT VALID;
