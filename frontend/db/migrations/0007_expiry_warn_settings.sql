-- BloodGasTrack migration 0007: จำนวนวันเตือนก่อนน้ำยาหมดอายุ (ค่าเดียวใช้ทุกหอ)
-- ไม่มีรหัสผ่านหรือ connection string ในไฟล์นี้
-- เลข 0005 ถูกจองโดยงานแจ้งเตือนไลน์ ไฟล์นี้ไม่ขึ้นกับ 0005 หรือ 0006
-- ลำดับ deploy: รันไฟล์นี้บนฐานก่อน แล้วจึง merge โค้ด (ถ้ายังไม่รัน การ์ดใช้ค่าเริ่มต้น และหน้าตั้งค่าจะขึ้นข้อผิดพลาด)
-- ย้อนกลับ: 0007_expiry_warn_settings_rollback.sql (ต้องรันก่อน 0001_init_rollback.sql)

-- เพิ่มอย่างเดียว: แถวล่าสุดคือค่าปัจจุบัน แถวเก่าเป็นประวัติ (ใครแก้ เมื่อไร)
CREATE TABLE expiry_warn_settings (
  seq           bigserial PRIMARY KEY,
  request_id    uuid NOT NULL UNIQUE,
  reagent_days  smallint NOT NULL CHECK (reagent_days BETWEEN 1 AND 90),
  wash_days     smallint NOT NULL CHECK (wash_days BETWEEN 1 AND 90),
  qc_days       smallint NOT NULL CHECK (qc_days BETWEEN 1 AND 90),
  actor_user_id bigint NOT NULL REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON expiry_warn_settings TO bgt_app;
GRANT USAGE ON SEQUENCE expiry_warn_settings_seq_seq TO bgt_app;
