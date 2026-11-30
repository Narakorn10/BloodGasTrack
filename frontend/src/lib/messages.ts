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
};

const GENERIC = "เกิดข้อผิดพลาด กรุณาลองอีกครั้ง";

export function thaiError(message: unknown): string {
  const m = typeof message === "string" ? message.trim() : "";
  if (m === "") return GENERIC;
  if (m in EXACT) return EXACT[m];
  const pct = /^Invalid (reagent|wash|qc) percentage$/.exec(m);
  if (pct) return `ค่า ${FIELD_LABEL[pct[1]]} ต้องอยู่ระหว่าง 0–100`;
  const date = /^Invalid (reagent|wash|qc)Expiry date$/.exec(m);
  if (date) return `วันหมดอายุของ ${FIELD_LABEL[date[1]]} ไม่ถูกต้อง`;
  // ข้อความที่มีตัวอักษรไทยอยู่แล้ว (จาก Code.js เดิม/เซิร์ฟเวอร์) แสดงตามเดิม
  if (/[฀-๿]/.test(m)) return m;
  return GENERIC;
}
