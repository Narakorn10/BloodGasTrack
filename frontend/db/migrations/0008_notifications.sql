-- BloodGasTrack migration 0008: เครื่องที่รับแจ้งเตือน (PWA) และประวัติการส่งแจ้งเตือนทุกช่องทาง
-- ไม่มีกุญแจ VAPID, token หรือ connection string ในไฟล์นี้
-- ลำดับ deploy: รันหลัง 0005 และก่อน merge โค้ด
-- ย้อนกลับ: 0008_notifications_rollback.sql (ต้องรันก่อน 0001_init_rollback.sql)

-- หนึ่งแถว = เครื่องหนึ่งรับของหอหนึ่ง · ปิด = active false (ไม่ลบ)
CREATE TABLE push_subscriptions (
  id         bigserial PRIMARY KEY,
  endpoint   text NOT NULL CHECK (endpoint ~ '^https://'),
  p256dh     text NOT NULL CHECK (btrim(p256dh) <> ''),
  auth       text NOT NULL CHECK (btrim(auth) <> ''),
  ward_id    bigint NOT NULL REFERENCES wards(id),
  user_id    bigint NOT NULL REFERENCES users(id),
  active     boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (endpoint, ward_id)
);

-- กันส่งซ้ำ: target = 'line:<ward_id>' หรือ 'push:<subscription id>' · บันทึกหลังส่งสำเร็จเท่านั้น
CREATE TABLE notify_sent (
  target  text NOT NULL,
  kind    text NOT NULL CHECK (kind IN ('summary','qc7','maintenance')),
  ref     text NOT NULL CHECK (btrim(ref) <> ''),
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (target, kind, ref)
);

GRANT SELECT, INSERT, UPDATE ON push_subscriptions TO bgt_app;
GRANT USAGE ON SEQUENCE push_subscriptions_id_seq TO bgt_app;
GRANT SELECT, INSERT ON notify_sent TO bgt_app;
