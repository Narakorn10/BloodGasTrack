-- ย้อนกลับ migration 0008_notifications.sql
-- คำเตือน: ลบการลงทะเบียนเครื่องและประวัติการส่งทั้งหมด · รันซ้ำได้ · ไม่มีรหัสผ่านหรือความลับในไฟล์นี้
DROP TABLE IF EXISTS notify_sent;
DROP TABLE IF EXISTS push_subscriptions;
