-- 0009: กลุ่มไลน์ของเจ้าหน้าที่ Lab กลุ่มเดียว รับแจ้งเตือนของทุกหอ (แทนการตั้งกลุ่มรายหอใน 0005)
-- เพิ่มตารางอย่างเดียว: ward_line_settings ของ 0005 เก็บไว้ แต่ระบบไม่อ่านแล้ว
-- detected_* = กลุ่มล่าสุดที่ LINE ส่ง event มาที่ webhook · ใช้งานจริงเมื่อแอดมินกดยืนยันเท่านั้น
CREATE TABLE line_lab_group (
  id                 smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  group_id           text CHECK (group_id IS NULL OR group_id ~ '^C[0-9a-f]{32}$'),
  linked_at          timestamptz,
  detected_group_id  text CHECK (detected_group_id IS NULL OR detected_group_id ~ '^C[0-9a-f]{32}$'),
  detected_at        timestamptz,
  enabled            boolean NOT NULL DEFAULT false,
  notify_expiry      boolean NOT NULL DEFAULT true,
  notify_low         boolean NOT NULL DEFAULT true,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  updated_by_user_id bigint REFERENCES users(id)
);
GRANT SELECT, INSERT, UPDATE ON line_lab_group TO bgt_app;
