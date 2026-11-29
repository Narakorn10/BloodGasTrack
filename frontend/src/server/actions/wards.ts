import type { Queryable } from "../db";
import type { SessionUser } from "../auth";
import { isAdmin } from "../access";

export type WardRow = { id: number; name: string };

// หาหอแบบไม่สนตัวพิมพ์และช่องว่างหัวท้าย (ใช้ name_key เหมือน Apps Script ที่เทียบแบบ trim+lowercase)
export async function findWard(q: Queryable, name: string): Promise<WardRow | null> {
  const { rows } = await q.query("SELECT id, name FROM wards WHERE name_key = lower(btrim($1)) AND deleted_at IS NULL", [name]);
  return rows[0] ? { id: Number(rows[0].id), name: String(rows[0].name) } : null;
}

// Code.js:453 — admin เห็นทุกหอในชีต Wards, คนอื่นเห็นหอตัวเอง
export async function getWardsForUser(q: Queryable, user: SessionUser) {
  if (!isAdmin(user)) {
    const assigned = String(user.ward ?? "").trim();
    return { success: true, wards: assigned ? [assigned] : [] };
  }
  const { rows } = await q.query("SELECT btrim(name) AS name FROM wards WHERE in_wards_sheet AND deleted_at IS NULL ORDER BY id");
  return { success: true, wards: rows.map((r) => String(r.name)).filter(Boolean) };
}
