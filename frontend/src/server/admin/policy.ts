// ค่ากำหนดของเมนูตั้งค่าอยู่ที่ไฟล์นี้ไฟล์เดียว: แก้ที่นี่ที่เดียว โค้ดและเทสต์อ้างค่าเหล่านี้ ไม่ฮาร์ดโค้ดซ้ำ
// (เจ้าของตัดสิน 2026-11-30: รหัสผ่านใหม่อย่างน้อย 4 ตัวอักษร · ค่าอื่นเป็นค่าเริ่มต้นจนกว่าจะแจ้งเปลี่ยน)

// รหัสผ่านใหม่ที่ผู้ใช้ตั้งเอง (ความเสี่ยงเดาสุ่มถูกจำกัดด้วย MAX_FAILED_ATTEMPTS ใน actions/login.ts อีกชั้น ห้ามลด/ข้าม)
export const PASSWORD_MIN_LENGTH = 4;
export const PASSWORD_MAX_LENGTH = 128;

// รหัสชั่วคราวที่ระบบสุ่มให้ตอนสร้างผู้ใช้/รีเซ็ต
export const TEMP_PASSWORD_LENGTH = 12;
// ตัดตัวที่อ่านสับสน: 0 O o 1 l I i
export const TEMP_PASSWORD_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
export const TEMP_PASSWORD_TTL_HOURS = 24;

// ชื่อผู้ใช้ใหม่ (ผู้ใช้เดิมที่นำเข้าไม่ถูกบังคับ): ตัวเล็ก ตัวเลข . _ - เท่านั้น เปลี่ยนไม่ได้หลังสร้าง
export const USERNAME_PATTERN = /^[a-z0-9._-]+$/;
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 32;

// กุญแจ advisory lock ตัวเดียวที่ทุก action แอดมินใช้ร่วมกัน (กันแอดมิน 2 คนแก้พร้อมกันจนเหลือแอดมิน 0 คน)
export const ADMIN_LOCK_KEY = [2001, 0] as const;

// อักขระควบคุม (NUL, ขึ้นบรรทัดใหม่, แท็บ, DEL ฯลฯ) ไม่รับในช่องข้อความที่แอดมินกรอก (ชื่อ, บริษัท, ชื่อหอ): NUL ทำให้ Postgres ล้ม
export const CONTROL_CHARS = /\p{Cc}/u;
