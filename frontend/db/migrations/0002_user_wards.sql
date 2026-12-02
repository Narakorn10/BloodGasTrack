-- BloodGasTrack migration 0002: ช่าง (technician) ดูแลได้หลายหอ
-- ช่างใช้ตารางนี้อย่างเดียว (ไม่ใช้ users.ward_id) · admin เห็นทุกหอ · role ward ใช้ users.ward_id หอเดียวเหมือนเดิม
-- ไม่มีรหัสผ่าน แฮชรหัส หรือ connection string ในไฟล์นี้
-- ย้อนกลับ: 0002_user_wards_rollback.sql (ต้องรันก่อน 0001_init_rollback.sql)

CREATE TABLE user_wards (
  user_id bigint NOT NULL REFERENCES users(id),
  ward_id bigint NOT NULL REFERENCES wards(id),
  PRIMARY KEY (user_id, ward_id)
);

-- role แอปอ่านอย่างเดียว: การผูกหอทำโดยเจ้าของ (ตัวนำเข้า/Console) ไม่ใช่โดยหน้าเว็บ
GRANT SELECT ON user_wards TO bgt_app;
