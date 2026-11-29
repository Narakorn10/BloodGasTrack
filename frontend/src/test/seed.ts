// ข้อมูลสมมติสำหรับเทสต์ฝั่งเซิร์ฟเวอร์ (ไม่มีข้อมูลจริง) — ใช้กับ PGlite เท่านั้น
import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Db } from "@/server/db";

export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export async function seedWard(db: Db, name: string, inWardsSheet = true): Promise<number> {
  const r = await db.query("INSERT INTO wards (name, in_wards_sheet) VALUES ($1, $2) RETURNING id", [name, inWardsSheet]);
  return Number(r.rows[0].id);
}

export type SeedUser = {
  username: string;
  password?: string;                       // รหัสสมมติ
  state?: "bcrypt" | "legacy_sha256" | "must_reset";
  role?: "admin" | "technician" | "ward";
  ward?: number | null;
  fullName?: string;
  company?: string;
  active?: boolean;
};

export async function seedUser(db: Db, u: SeedUser): Promise<number> {
  const state = u.state ?? "bcrypt";
  const password = u.password ?? "pw-สมมติ-1";
  const hash = state === "bcrypt" ? bcrypt.hashSync(password, 4) : null;
  const legacy = state === "legacy_sha256" ? sha256(password) : null;
  const r = await db.query(
    `INSERT INTO users (username, password_hash, legacy_sha256, password_state, full_name, role, role_raw, ward_id, company, active)
     VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9) RETURNING id`,
    [u.username, hash, legacy, state, u.fullName ?? `ชื่อ ${u.username}`, u.role ?? "ward", u.ward ?? null, u.company ?? "", u.active ?? true],
  );
  return Number(r.rows[0].id);
}
