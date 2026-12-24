import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH } from "@/server/admin/policy";

// แปลงข้อความ error ของ API (อังกฤษ/รหัส) เป็นภาษาไทยที่คนในหอเข้าใจ
const FIELD_LABEL: Record<string, string> = { reagent: "Reagent", wash: "Wash", qc: "QC" };

const EXACT: Record<string, string> = {
  "Invalid credentials": "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง",
  "User account is inactive": "บัญชีนี้ถูกปิดใช้งาน",
  "Too many login attempts, please try again later": "ลองใหม่อีกครั้งใน 15 นาที",
  "Password reset required": "บัญชีนี้ต้องตั้งรหัสผ่านใหม่ กรุณาติดต่อผู้ดูแลระบบ",
  NETWORK_ERROR: "เชื่อมต่อไม่ได้ ตรวจสัญญาณอินเทอร์เน็ตแล้วลองอีกครั้ง",
  Unauthorized: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง",
  "Forbidden ward": "ไม่มีสิทธิ์ใช้งานหอนี้",
  "Ward is required": "กรุณาเลือกหอ",
  "Service work is required": "กรุณาระบุงานที่ทำ",
  "Technician users cannot view reagent records": "บัญชีช่างดูข้อมูลน้ำยาไม่ได้ ใช้ได้เฉพาะรายงานงานช่าง",
  "Technician users can only submit service reports": "บัญชีช่างบันทึกได้เฉพาะรายงานงานช่าง",
  "Only technician users can submit service reports": "เฉพาะบัญชีช่างที่ส่งรายงานงานช่างได้",
  "Invalid waste value": "ค่า Waste ไม่ถูกต้อง",
  "Invalid requestId": "คำขอไม่ถูกต้อง กรุณาลองอีกครั้ง",

  // เปลี่ยนรหัสผ่าน (changePassword)
  "Password change required": "ต้องเปลี่ยนรหัสผ่านก่อนใช้งาน",
  "Temporary password expired": "รหัสชั่วคราวหมดอายุ กรุณาติดต่อผู้ดูแลระบบให้รีเซ็ตรหัสใหม่",
  "Invalid password": "รหัสผ่านใหม่ไม่ถูกต้อง",
  "Password must not be blank": "รหัสผ่านใหม่ต้องไม่ว่าง",
  "Password must not be the same as the username": "รหัสผ่านใหม่ต้องไม่เหมือนชื่อผู้ใช้",
  "New password must be different from the current password": "รหัสผ่านใหม่ต้องไม่ซ้ำรหัสเดิม",

  // จัดการผู้ใช้/หอ (เฉพาะผู้ดูแลระบบ)
  Forbidden: "เฉพาะผู้ดูแลระบบ",
  "Cannot remove the last admin": "ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน",
  "Cannot change your own role or status": "แก้บทบาทหรือปิดใช้งานบัญชีของตัวเองไม่ได้",
  "Username already exists": "ชื่อผู้ใช้นี้มีอยู่แล้ว",
  "User not found": "ไม่พบผู้ใช้นี้",
  "Invalid userId": "ไม่พบผู้ใช้นี้",
  "Invalid role": "บทบาทไม่ถูกต้อง",
  "Invalid active value": "คำขอไม่ถูกต้อง กรุณาลองอีกครั้ง",
  "Full name is required": "กรุณากรอกชื่อ-นามสกุล",
  "Full name is too long": "ชื่อ-นามสกุลยาวเกินไป",
  "Full name contains invalid characters": "ชื่อ-นามสกุลมีอักขระที่ใช้ไม่ได้",
  "Company is too long": "ชื่อบริษัทยาวเกินไป",
  "Company contains invalid characters": "ชื่อบริษัทมีอักขระที่ใช้ไม่ได้",
  "Invalid ward": "หอที่เลือกไม่ถูกต้อง",
  "Ward not found": "ไม่พบหอที่เลือก (อาจถูกปิดไปแล้ว)",
  "Admins are not assigned to wards": "ผู้ดูแลระบบไม่ต้องผูกกับหอ",
  "Ward users have exactly one ward": "ผู้ใช้หอต้องมีหอเดียว",
  "Technicians use wards, not ward": "ช่างเลือกได้หลายหอ",
  "Technicians need at least one ward": "ช่างต้องเลือกอย่างน้อย 1 หอ",
  "Invalid wardId": "ไม่พบหอนี้",
  "Ward name is required": "กรุณากรอกชื่อหอ",
  "Ward name is too long": "ชื่อหอยาวเกินไป",
  "Ward name contains invalid characters": "ชื่อหอมีอักขระที่ใช้ไม่ได้",
  "Ward name already exists": "มีหอชื่อนี้ที่เปิดอยู่แล้ว",
  "Ward has active users": "ปิดหอนี้ไม่ได้ เพราะยังมีผู้ใช้หอที่ใช้งานอยู่",
  "Invalid warn days": "กรอกจำนวนวันเป็นเลขเต็ม 1–90",
  "Invalid weekdays": "วันที่เลือกไม่ถูกต้อง",
  "Ward is closed": "หอนี้ถูกปิดอยู่ เปิดหอกลับก่อนจึงจะเปลี่ยนชื่อได้",

  // แจ้งเตือนผ่านไลน์บอท
  "Line group not linked": "หอนี้ยังไม่ได้ใส่ Group ID ของกลุ่มไลน์",
  "Invalid line group id": "Group ID ไม่ถูกต้อง (ขึ้นต้นด้วย C ตามด้วยตัวอักษร a-f/ตัวเลข 32 ตัว)",
  "Line group already used": "Group ID นี้ถูกใช้กับหออื่นอยู่แล้ว",
  "Invalid setting value": "ค่าที่ตั้งไม่ถูกต้อง กรุณาตรวจตัวเลขอีกครั้ง",
  "Line is not configured": "เซิร์ฟเวอร์ยังไม่ได้ตั้งค่าบอทไลน์ (ต้องตั้ง LINE_CHANNEL_ACCESS_TOKEN)",
  "Invalid subscription": "เครื่องนี้ลงทะเบียนรับแจ้งเตือนไม่ได้ ลองเปิดใหม่อีกครั้ง",
  "Push not enabled": "เครื่องนี้ยังไม่ได้เปิดรับแจ้งเตือนของหอนี้",
  "Push is not configured": "เซิร์ฟเวอร์ยังไม่ได้ตั้งกุญแจแจ้งเตือน",
  "Push send failed": "ส่งแจ้งเตือนไม่สำเร็จ ลองอีกครั้ง",
  "Line send failed": "ส่งข้อความไปไลน์ไม่สำเร็จ ลองอีกครั้งภายหลัง หรือตรวจว่าบอทยังอยู่ในกลุ่ม",
};

/** ข้อกำหนดรหัสผ่านใหม่ (ตัวเลขมาจาก server/admin/policy.ts ที่เดียว) */
export function passwordRuleText(): string {
  return `รหัสผ่านใหม่ต้องยาว ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} ตัวอักษร`;
}

const GENERIC = "เกิดข้อผิดพลาด กรุณาลองอีกครั้ง";

export function thaiError(message: unknown): string {
  const m = typeof message === "string" ? message.trim() : "";
  if (m === "") return GENERIC;
  if (m in EXACT) return EXACT[m];
  const len = /^Password must be at (least|most) \d+ characters$/.exec(m);
  if (len) return passwordRuleText();
  if (/^Username must be \d+-\d+ characters/.test(m)) return `ชื่อผู้ใช้ยาว ${USERNAME_MIN_LENGTH}–${USERNAME_MAX_LENGTH} ตัว ใช้ a–z 0–9 . _ - เท่านั้น`;
  const pct = /^Invalid (reagent|wash|qc) percentage$/.exec(m);
  if (pct) return `ค่า ${FIELD_LABEL[pct[1]]} ต้องอยู่ระหว่าง 0–100`;
  const date = /^Invalid (reagent|wash|qc)Expiry date$/.exec(m);
  if (date) return `วันหมดอายุของ ${FIELD_LABEL[date[1]]} ไม่ถูกต้อง`;
  // ข้อความที่มีตัวอักษรไทยอยู่แล้ว (จาก Code.js เดิม/เซิร์ฟเวอร์) แสดงตามเดิม
  if (/[฀-๿]/.test(m)) return m;
  return GENERIC;
}
