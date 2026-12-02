// ข้อมูลสมมติสำหรับเทสต์ฝั่งเซิร์ฟเวอร์ (ไม่มีข้อมูลจริง) — ใช้กับ PGlite เท่านั้น
import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Db } from "@/server/db";

// รูปแบบ pre-hash ของ 0004: base64(sha256(รหัส)) — คำนวณซ้ำในเทสต์โดยเจตนา ไม่ import จากโค้ดจริง เพื่อให้เทสต์ตรวจสัญญาของข้อมูลในฐาน
export const prehashed = (text: string) => createHash("sha256").update(text, "utf8").digest("base64");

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
  // รหัสชั่วคราว (0003): ใส่นาทีที่เหลือก่อนหมดอายุ (ติดลบ = หมดอายุแล้ว) — ใช้กับ state bcrypt เท่านั้น
  tempMinutes?: number;
  // รหัสแบบ pre-hash (0004): true = bcrypt ของ base64(sha256(รหัส)); ค่าเริ่มต้น false = bcrypt ตรง ๆ แบบผู้ใช้เดิม
  prehash?: boolean;
};

export async function seedUser(db: Db, u: SeedUser): Promise<number> {
  const state = u.state ?? "bcrypt";
  const password = u.password ?? "pw-สมมติ-1";
  const hash = state === "bcrypt" ? bcrypt.hashSync(u.prehash ? prehashed(password) : password, 4) : null;
  const legacy = state === "legacy_sha256" ? sha256(password) : null;
  const r = await db.query(
    `INSERT INTO users (username, password_hash, legacy_sha256, password_state, full_name, role, role_raw, ward_id, company, active,
                        password_must_change, password_temp_expires_at, password_prehash)
     VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9, $10::boolean, CASE WHEN $10::boolean THEN now() + ($11::int * interval '1 minute') END, $12) RETURNING id`,
    [u.username, hash, legacy, state, u.fullName ?? `ชื่อ ${u.username}`, u.role ?? "ward", u.ward ?? null, u.company ?? "", u.active ?? true, u.tempMinutes !== undefined, u.tempMinutes ?? 0, state === "bcrypt" && (u.prehash ?? false)],
  );
  return Number(r.rows[0].id);
}

// สถานะล่าสุดของหอ (reagent_status) — ค่าที่ไม่ระบุใช้ค่าเริ่มต้นของตาราง
export async function seedStatus(db: Db, wardId: number, f: Record<string, unknown> = {}): Promise<void> {
  const row = { updated_at: "2026-11-01T03:04:05.678Z", worker: "ผู้ทดสอบ", ...f, ward_id: wardId };
  const cols = Object.keys(row);
  await db.query(
    `INSERT INTO reagent_status (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")})`,
    cols.map((c) => (row as Record<string, unknown>)[c]),
  );
}

// แถวประวัติ (audit_log) — ค่าที่ไม่ระบุใช้ค่าเริ่มต้นของตาราง
let logSeq = 0;
export async function seedLog(db: Db, wardId: number, f: Record<string, unknown> = {}): Promise<string> {
  const id = String(f.id ?? `log-${String(++logSeq).padStart(4, "0")}`);
  const row = {
    occurred_at: "2026-11-01T03:04:05.678Z", worker: "ผู้ทดสอบ", actor_username: "nurse1", actor_name: "พยาบาลสมมติ",
    event_types: ["status_update"], changes: "[]", schema_version: 2, source: "web", ...f, id, ward_id: wardId,
  };
  const cols = Object.keys(row);
  await db.query(
    `INSERT INTO audit_log (${cols.join(",")}) VALUES (${cols.map((c, i) => (c === "changes" ? `$${i + 1}::jsonb` : `$${i + 1}`)).join(",")})`,
    cols.map((c) => (row as Record<string, unknown>)[c]),
  );
  return id;
}

// ผูกช่าง (technician) กับหลายหอ — ตาราง user_wards (migration 0002)
export async function seedUserWards(db: Db, userId: number, wardIds: number[]): Promise<void> {
  for (const wardId of wardIds) await db.query("INSERT INTO user_wards (user_id, ward_id) VALUES ($1, $2)", [userId, wardId]);
}
