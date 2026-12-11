-- BloodGasTrack migration 0006: ตารางบำรุงรักษาประจำสัปดาห์ (วันไหนต้องทำที่หอไหน)
-- ไม่มีรหัสผ่านหรือ connection string ในไฟล์นี้
-- เลข 0005 ถูกจองโดยงานแจ้งเตือนไลน์ ไฟล์นี้ไม่ขึ้นกับ 0005 รันก่อนหรือหลังก็ได้
-- ลำดับ deploy: รันไฟล์นี้บนฐานก่อน แล้วจึง merge โค้ด (ถ้ายังไม่รัน การ์ดบนหน้าภาพรวมจะไม่แสดง และหน้าตั้งค่าตารางจะขึ้นข้อผิดพลาด)
-- ย้อนกลับ: 0006_maintenance_schedule_rollback.sql (ต้องรันก่อน 0001_init_rollback.sql)

-- เพิ่มอย่างเดียว: แก้ตารางของหอ = เพิ่มแถวใหม่ แถวล่าสุดของหอคือตารางปัจจุบัน แถวเก่าเป็นประวัติ (ใครแก้ เมื่อไร)
CREATE TABLE maintenance_schedule (
  seq           bigserial PRIMARY KEY,
  request_id    uuid NOT NULL UNIQUE,
  ward_id       bigint NOT NULL REFERENCES wards(id),
  weekdays      smallint[] NOT NULL CHECK (weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),  -- 1 = จันทร์ … 7 = อาทิตย์ · ว่าง = ไม่มีนัด
  actor_user_id bigint NOT NULL REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX maintenance_schedule_ward_idx ON maintenance_schedule (ward_id, seq DESC);

GRANT SELECT, INSERT ON maintenance_schedule TO bgt_app;
GRANT USAGE ON SEQUENCE maintenance_schedule_seq_seq TO bgt_app;
