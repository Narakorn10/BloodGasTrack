// หมวดของคู่มือ เรียงตามเมนูของแอป — ใช้ทั้งหน้าคู่มือ และปุ่ม "วิธีใช้" บนหัวเว็บ (พาไปหมวดของหน้าที่เปิดอยู่)
export interface Category {
  id: string;
  title: string;
  /** อยู่ตรงไหนในแอป */
  where: string;
  topics: string[];
  lessons: string[];
  adminOnly?: boolean;
}

export const CATEGORIES: Category[] = [
  { id: "cat-overview", title: "ภาพรวม", where: "แท็บ “ภาพรวม” — ดูว่าน้ำยาเหลือเท่าไร", topics: ["overview", "status-badges"], lessons: ["overview"] },
  { id: "cat-record", title: "บันทึก", where: "แท็บ “บันทึก” — กรอกเองหรือถ่ายรูปจอเครื่อง", topics: ["shift-record", "photo-tips", "new-pack", "review-sheet"], lessons: ["record", "photo"] },
  { id: "cat-history", title: "ประวัติ", where: "แท็บ “ประวัติ” — ดูย้อนหลังและส่งออกไฟล์", topics: [], lessons: ["history"] },
  { id: "cat-account", title: "บัญชีและรหัสผ่าน", where: "หน้าเข้าสู่ระบบ และ ตั้งค่า › บัญชีของฉัน", topics: ["login", "change-password", "forgot-password"], lessons: [] },
  { id: "cat-technician", title: "สำหรับช่าง", where: "แท็บ “รายงานช่าง”", topics: ["technician"], lessons: [] },
  { id: "cat-admin", title: "ผู้ดูแลระบบ", where: "ตั้งค่า › จัดการผู้ใช้ / จัดการหอ", topics: ["admin-users", "admin-wards"], lessons: ["admin"], adminOnly: true },
];

const PAGE_CATEGORY: [string, string][] = [
  ["/dashboard/record", "cat-record"],
  ["/dashboard/history", "cat-history"],
  ["/dashboard/service", "cat-technician"],
  ["/dashboard/settings/users", "cat-admin"],
  ["/dashboard/settings/wards", "cat-admin"],
  ["/dashboard/settings/account", "cat-account"],
];

export function helpHref(pathname: string): string {
  const id = pathname === "/dashboard" ? "cat-overview" : PAGE_CATEGORY.find(([p]) => pathname.startsWith(p))?.[1];
  return id ? `/dashboard/help#${id}` : "/dashboard/help";
}
