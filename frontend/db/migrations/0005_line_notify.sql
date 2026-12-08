-- BloodGasTrack migration 0005: แจ้งเตือนผ่านไลน์บอท (กลุ่มไลน์ของแต่ละหอ)
-- ไม่มี token, channel secret หรือ connection string ในไฟล์นี้ (ค่าลับอยู่ใน env ของ Vercel เท่านั้น)
-- ระบบนี้ "ส่งออกอย่างเดียว" (push): ไม่มี webhook ไม่รับข้อความใดจากไลน์ · แอดมินวาง LINE group id ของแต่ละหอเอง
-- LINE group id เป็นตัวระบุกลุ่ม ไม่ใช่ความลับ แต่ไม่แสดงเต็มบนหน้าเว็บ (แสดงแค่ท้าย 4 ตัว)
-- ลำดับ deploy: รันไฟล์นี้บนฐานก่อน แล้วจึง merge โค้ดที่อ่านตารางใหม่ (ไม่งั้นเมนูตั้งค่า LINE ล้ม)
-- ย้อนกลับ: 0005_line_notify_rollback.sql (ต้องรันก่อน 0004_prehash_rollback.sql)

-- การตั้งค่าแจ้งเตือนต่อหอ (หอละ 1 แถว) · line_group_id ว่าง = ยังไม่ได้ผูกกลุ่ม
CREATE TABLE ward_line_settings (
  ward_id           bigint PRIMARY KEY REFERENCES wards(id),
  line_group_id     text CHECK (line_group_id IS NULL OR line_group_id ~ '^C[0-9a-f]{32}$'),
  linked_at         timestamptz,
  enabled           boolean NOT NULL DEFAULT false,
  notify_expiry     boolean NOT NULL DEFAULT true,
  expiry_days_before int NOT NULL DEFAULT 14 CHECK (expiry_days_before BETWEEN 1 AND 90),
  notify_low        boolean NOT NULL DEFAULT true,
  low_threshold_pct int NOT NULL DEFAULT 20 CHECK (low_threshold_pct BETWEEN 1 AND 99),
  notify_record     boolean NOT NULL DEFAULT false,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by_user_id bigint REFERENCES users(id)
);
-- กลุ่มไลน์หนึ่งกลุ่มใช้ได้กับหอเดียว (กันส่งข้อมูลของหอหนึ่งไปโผล่ในกลุ่มของอีกหอ)
CREATE UNIQUE INDEX ward_line_settings_group_uq ON ward_line_settings (line_group_id) WHERE line_group_id IS NOT NULL;

-- กันส่งซ้ำ: ข้อความแต่ละเรื่อง (kind + ref) ต่อหอ ส่งสำเร็จได้ครั้งเดียวตลอดไป (บันทึกหลังส่งสำเร็จเท่านั้น)
-- ref เช่น 'reagent:2026-12-20:m7' (น้ำยา + วันหมดอายุ + ช่วงเตือน), 'wash:<log id>' (ค่าต่ำ), หรือ '<log id>' (บันทึกใหม่)
CREATE TABLE line_notify_sent (
  ward_id bigint NOT NULL REFERENCES wards(id),
  kind    text NOT NULL CHECK (kind IN ('expiry','low','record')),
  ref     text NOT NULL CHECK (btrim(ref) <> ''),
  sent_on date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ward_id, kind, ref)
);

-- บันทึกการกระทำของแอดมินในเมนูนี้ลง admin_audit เดิม: ขยายรายการ action ที่ CHECK รับ
ALTER TABLE admin_audit DROP CONSTRAINT IF EXISTS admin_audit_action_check;
ALTER TABLE admin_audit ADD CONSTRAINT admin_audit_action_check CHECK (action IN (
  'user_create','user_update','user_deactivate','user_activate','user_reset_password',
  'ward_create','ward_rename','ward_close','ward_reopen','self_change_password',
  'line_settings_update','line_group_set','line_unlink'
));

GRANT SELECT, INSERT, UPDATE ON ward_line_settings TO bgt_app;
-- ตารางกันส่งซ้ำ: เพิ่ม/อ่านอย่างเดียว (ไม่ลบ ไม่แก้) เหมือน audit_log
GRANT SELECT, INSERT ON line_notify_sent TO bgt_app;
