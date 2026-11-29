-- BloodGasTrack migration 0001: สคีมาแรกสำหรับย้ายข้อมูลจาก Google Sheets ไป Postgres (Neon)
-- ตาม schema-draft-v2 ของแผนย้าย (ข้อ 2) + แก้ตามผลตรวจของ Reviewer (CHECK ของ import_raw แบบ regex)
-- เวลา: timestamptz (เก็บเป็น UTC แสดงเป็น Asia/Bangkok) · วันที่ปฏิทิน (วันหมดอายุ): date
-- ไม่มีรหัสผ่าน แฮชรหัส หรือ connection string ในไฟล์นี้: role แอปเป็น NOLOGIN เจ้าของเพิ่ม LOGIN + รหัสเองในเครื่อง/Console
-- ย้อนกลับ: 0001_init_rollback.sql (ลบตารางและข้อมูลทั้งหมด ใช้บน branch ซ้อมหรือก่อนเปิดใช้เท่านั้น)

CREATE TABLE wards (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL CHECK (btrim(name) <> ''),
  name_key    text GENERATED ALWAYS AS (lower(btrim(name))) STORED,
  in_wards_sheet boolean NOT NULL DEFAULT true,      -- false = พบเฉพาะใน Records/Logs/Users ตอนนำเข้า
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE UNIQUE INDEX wards_name_active_uq ON wards (name_key) WHERE deleted_at IS NULL;

CREATE TABLE users (
  id             bigserial PRIMARY KEY,
  username       text NOT NULL CHECK (btrim(username) <> ''),
  username_key   text GENERATED ALWAYS AS (lower(btrim(username))) STORED,
  password_hash  text,                                 -- bcrypt ($2…) เท่านั้น
  legacy_sha256  text CHECK (legacy_sha256 ~ '^[0-9a-f]{64}$'),
  password_state text NOT NULL CHECK (password_state IN ('bcrypt','legacy_sha256','must_reset')),
  full_name      text NOT NULL DEFAULT '',
  role           text NOT NULL CHECK (role IN ('admin','technician','ward')),
  role_raw       text NOT NULL DEFAULT '',
  ward_id        bigint REFERENCES wards(id),
  company        text NOT NULL DEFAULT '',
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  -- (ต่างจากร่าง: เพิ่ม IS NOT NULL เพราะ NULL LIKE '$2%' เป็น NULL ซึ่ง CHECK ถือว่าผ่าน ทำให้สถานะ bcrypt ไม่มีแฮชหลุดได้)
  CHECK ((password_state = 'bcrypt' AND password_hash IS NOT NULL AND password_hash LIKE '$2%' AND legacy_sha256 IS NULL)
      OR (password_state = 'legacy_sha256' AND legacy_sha256 IS NOT NULL AND password_hash IS NULL)
      OR (password_state = 'must_reset' AND password_hash IS NULL AND legacy_sha256 IS NULL))
);
CREATE UNIQUE INDEX users_username_active_uq ON users (username_key) WHERE deleted_at IS NULL;

-- ชีต Records: สถานะล่าสุด หอละ 1 แถวพอดี
CREATE TABLE reagent_status (
  ward_id            bigint PRIMARY KEY REFERENCES wards(id),
  updated_at         timestamptz NOT NULL,
  worker             text NOT NULL DEFAULT '',
  reagent_pct        numeric(5,2) CHECK (reagent_pct BETWEEN 0 AND 100),
  reagent_expiry     date,
  reagent_lot        text NOT NULL DEFAULT '',
  reagent_changed_at timestamptz,
  wash_pct           numeric(5,2) CHECK (wash_pct BETWEEN 0 AND 100),
  wash_expiry        date,
  wash_lot           text NOT NULL DEFAULT '',
  wash_changed_at    timestamptz,
  qc_pct             numeric(5,2) CHECK (qc_pct BETWEEN 0 AND 100),
  qc_expiry          date,
  qc_lot             text NOT NULL DEFAULT '',
  qc_changed_at      timestamptz,
  comment            text NOT NULL DEFAULT '',
  deprotein          boolean NOT NULL DEFAULT false,
  condition          boolean NOT NULL DEFAULT false,
  waste              text NOT NULL DEFAULT 'ไม่ได้ทิ้ง Waste' CHECK (waste IN ('ทิ้ง Waste','ไม่ได้ทิ้ง Waste')),
  service_reagent_changed boolean NOT NULL DEFAULT false,
  service_wash_changed    boolean NOT NULL DEFAULT false,
  service_qc_changed      boolean NOT NULL DEFAULT false,
  service_visit      boolean NOT NULL DEFAULT false,
  service_company    text NOT NULL DEFAULT '',
  service_technician text NOT NULL DEFAULT '',
  service_work       text NOT NULL DEFAULT '',
  service_pm_performed boolean NOT NULL DEFAULT false,
  updated_by_user_id bigint REFERENCES users(id)
);

-- ชีต Logs: ประวัติ/ตรวจสอบ เพิ่มอย่างเดียว
CREATE TABLE audit_log (
  id                 text PRIMARY KEY CHECK (btrim(id) <> ''),  -- แถวเก่าใช้ 'legacy-<เลขแถว>' เหมือนที่เว็บเดิมสร้าง
  ward_id            bigint NOT NULL REFERENCES wards(id),
  occurred_at        timestamptz NOT NULL,
  worker             text NOT NULL DEFAULT '',
  actor_username     text NOT NULL DEFAULT '',
  actor_name         text NOT NULL DEFAULT '',
  actor_user_id      bigint REFERENCES users(id),
  event_types        text[] NOT NULL DEFAULT '{}',
  changes            jsonb NOT NULL DEFAULT '[]'::jsonb,
  schema_version     int NOT NULL DEFAULT 0,
  is_legacy          boolean NOT NULL DEFAULT false,
  source             text NOT NULL CHECK (source IN ('sheet_import','web','line')),
  sheet_row_number   int,
  reagent_pct numeric(5,2) CHECK (reagent_pct BETWEEN 0 AND 100), reagent_expiry date, reagent_lot text NOT NULL DEFAULT '', reagent_changed_at timestamptz,
  wash_pct    numeric(5,2) CHECK (wash_pct BETWEEN 0 AND 100),    wash_expiry date,    wash_lot text NOT NULL DEFAULT '',    wash_changed_at timestamptz,
  qc_pct      numeric(5,2) CHECK (qc_pct BETWEEN 0 AND 100),      qc_expiry date,      qc_lot text NOT NULL DEFAULT '',      qc_changed_at timestamptz,
  comment text NOT NULL DEFAULT '', deprotein boolean NOT NULL DEFAULT false, condition boolean NOT NULL DEFAULT false,
  waste text NOT NULL DEFAULT 'ไม่ได้ทิ้ง Waste' CHECK (waste IN ('ทิ้ง Waste','ไม่ได้ทิ้ง Waste')), -- กฎเดียวกับ reagent_status
  service_visit boolean NOT NULL DEFAULT false, service_company text NOT NULL DEFAULT '', service_technician text NOT NULL DEFAULT '',
  service_work text NOT NULL DEFAULT '', service_pm_performed boolean NOT NULL DEFAULT false,
  service_reagent_changed boolean NOT NULL DEFAULT false, service_wash_changed boolean NOT NULL DEFAULT false, service_qc_changed boolean NOT NULL DEFAULT false
);
CREATE INDEX audit_log_ward_time_idx ON audit_log (ward_id, occurred_at DESC);

-- ค่าดิบจากชีตเก็บไว้ตรวจย้อนหลัง (ไม่มีคอลัมน์ Password เด็ดขาด)
-- raw เก็บตาม "ชื่อหัวคอลัมน์ที่ตัดช่องว่างแล้ว" ไม่ใช้ตัวอักษรคอลัมน์ (A, B, …) เป็นคีย์
-- ด่านสำรอง (ตัวนำเข้าตัดคอลัมน์ Password ทิ้งก่อน และไฟล์ส่งออกไม่มีคอลัมน์นี้อยู่แล้ว):
--   1) คีย์ใดที่มีคำว่า password (ไม่สนตัวพิมพ์/ช่องว่าง/แท็บ) ที่ระดับใดก็ตามในอ็อบเจ็กต์ → ปฏิเสธ
--   2) คีย์ระดับบนที่เป็นตัวอักษรคอลัมน์ล้วน 1–3 ตัว (เช่น B) → ปฏิเสธ
CREATE TABLE import_raw (
  batch_id text NOT NULL,
  sheet text NOT NULL CHECK (sheet IN ('Records','Logs','Users','Wards')),
  row_number int NOT NULL,
  raw jsonb NOT NULL,
  flags text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (batch_id, sheet, row_number),
  CONSTRAINT import_raw_is_object CHECK (jsonb_typeof(raw) = 'object'),
  CONSTRAINT import_raw_no_password_key CHECK (
    NOT jsonb_path_exists(raw, 'lax $.** ? (@.type() == "object").keyvalue() ? (@.key like_regex "password" flag "i")')
  ),
  CONSTRAINT import_raw_no_column_letter_key CHECK (
    NOT jsonb_path_exists(raw, '$.keyvalue() ? (@.key like_regex "^[A-Za-z]{1,3}$")')
  )
);

CREATE TABLE sessions (
  token_sha256 text PRIMARY KEY CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),   -- เก็บแฮชของ token ไม่เก็บ token ดิบ
  user_id bigint NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE TABLE login_attempts (
  id bigserial PRIMARY KEY, username_key text NOT NULL, attempted_at timestamptz NOT NULL DEFAULT now(), success boolean NOT NULL
);
CREATE INDEX login_attempts_user_time_idx ON login_attempts (username_key, attempted_at DESC);

-- เตรียมไว้สำหรับบอท LINE
CREATE TABLE line_links (
  id bigserial PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id), line_user_id text NOT NULL,
  display_name text NOT NULL DEFAULT '', linked_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz
);
CREATE UNIQUE INDEX line_links_line_user_active_uq ON line_links (line_user_id) WHERE revoked_at IS NULL;
CREATE TABLE line_link_codes (
  code_sha256 text PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE TABLE line_webhook_events (
  webhook_event_id text PRIMARY KEY, received_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL, line_user_id text, message_id text, processed_at timestamptz, status text NOT NULL DEFAULT 'queued'
);
CREATE TABLE line_pending (
  id uuid PRIMARY KEY, nonce_sha256 text NOT NULL, line_user_id text NOT NULL, user_id bigint NOT NULL REFERENCES users(id),
  ward_id bigint REFERENCES wards(id), values jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL, consumed_at timestamptz
);
-- แอปต้องตั้ง consumed_at เมื่อรายการหมดเวลาหรือถูกแทนที่ "ก่อน" สร้างรายการใหม่ (รายการหมดเวลาแต่ยังไม่ตั้ง consumed_at ยังนับว่าเปิดอยู่)
CREATE UNIQUE INDEX line_pending_one_open_per_user ON line_pending (line_user_id) WHERE consumed_at IS NULL;
CREATE TABLE alert_digests (
  sent_on date PRIMARY KEY, sent_at timestamptz NOT NULL DEFAULT now(), recipients int NOT NULL, items int NOT NULL
);

-- role แอปสิทธิ์น้อย: ประวัติเพิ่ม/อ่านอย่างเดียว ไม่มี DELETE ในตารางใด
-- ไม่มีรหัสผ่านในไฟล์: เจ้าของเพิ่ม LOGIN + รหัสเองในเครื่อง/Console (ไม่ผ่านไฟล์นี้)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bgt_app') THEN
    CREATE ROLE bgt_app NOLOGIN;
  END IF;
END
$$;
GRANT SELECT, INSERT, UPDATE ON wards, users, reagent_status, sessions, line_links, line_link_codes, line_webhook_events, line_pending TO bgt_app;
GRANT SELECT, INSERT ON audit_log, login_attempts, alert_digests TO bgt_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO bgt_app;
