import type { Db } from "../db";
import type { SessionUser } from "../auth";
import { DEFAULT_WARN_DAYS } from "@/lib/expiryWarn";

// ค่าปัจจุบัน = แถวล่าสุด · ทุกคนที่ล็อกอินอ่านได้ · ชื่อและเวลาที่แก้ส่งให้แอดมินเท่านั้น
export async function getExpiryWarnDaysForUser(db: Db, user: SessionUser) {
  const { rows } = await db.query(
    `SELECT s.reagent_days, s.wash_days, s.qc_days, s.created_at, u.username
       FROM expiry_warn_settings s JOIN users u ON u.id = s.actor_user_id
      ORDER BY s.seq DESC LIMIT 1`,
  );
  const r = rows[0];
  const days = r ? { reagent: Number(r.reagent_days), wash: Number(r.wash_days), qc: Number(r.qc_days) } : { ...DEFAULT_WARN_DAYS };
  const show = r !== undefined && user.role === "admin";
  return {
    success: true as const,
    days,
    updatedBy: show ? String(r.username) : "",
    updatedAt: show ? new Date(r.created_at as string | Date).toISOString() : "",
  };
}

// แนบไปกับข้อมูลหอบนหน้าภาพรวม: อ่านไม่ได้ (เช่น ยังไม่รัน 0007) ต้องไม่ทำให้ข้อมูลน้ำยาหาย
export async function getWarnDaysOrDefault(db: Db, user: SessionUser) {
  try {
    return (await getExpiryWarnDaysForUser(db, user)).days;
  } catch (err) {
    console.error("[expiry-warn] read failed:", err instanceof Error ? err.name : typeof err);
    return { ...DEFAULT_WARN_DAYS };
  }
}
