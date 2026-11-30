import type { Queryable } from "../db";
import type { SessionUser } from "../auth";

export type WardRow = { id: number; name: string };

// หาหอแบบไม่สนตัวพิมพ์และช่องว่างหัวท้าย (ใช้ name_key เหมือน Apps Script ที่เทียบแบบ trim+lowercase)
export async function findWard(q: Queryable, name: string): Promise<WardRow | null> {
  const { rows } = await q.query("SELECT id, name FROM wards WHERE name_key = lower(btrim($1)) AND deleted_at IS NULL", [name]);
  return rows[0] ? { id: Number(rows[0].id), name: String(rows[0].name) } : null;
}

// Code.js:453 — หอที่ผู้ใช้เข้าถึงได้ (admin ทุกหอ, ward หอเดียว, technician ตามที่ผูกไว้) มาจาก session แล้ว ไม่ต้องถามฐานซ้ำ
export function getWardsForUser(user: SessionUser) {
  return { success: true, wards: [...user.wards] };
}
