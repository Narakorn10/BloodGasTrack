-- ย้อนกลับ migration 0001_init.sql: ลบตารางทั้งหมดและ role แอป
-- คำเตือน: ลบข้อมูลในตารางเหล่านี้ทั้งหมด ใช้บน branch ซ้อมหรือก่อนเปิดใช้งานจริงเท่านั้น
-- รันซ้ำได้ (ไม่ error ถ้าลบไปแล้ว) · ไม่มีรหัสผ่านหรือความลับในไฟล์นี้
-- ลำดับ: ตารางที่อ้างตารางอื่นก่อน

DROP TABLE IF EXISTS alert_digests;
DROP TABLE IF EXISTS line_pending;
DROP TABLE IF EXISTS line_webhook_events;
DROP TABLE IF EXISTS line_link_codes;
DROP TABLE IF EXISTS line_links;
DROP TABLE IF EXISTS login_attempts;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS import_raw;
DROP TABLE IF EXISTS audit_log;
DROP TABLE IF EXISTS reagent_status;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS wards;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bgt_app') THEN
    DROP ROLE bgt_app;
  END IF;
END
$$;
