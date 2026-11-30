import { createHash, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Queryable } from "./db";
import { sha256Hex } from "./auth";

export const MAX_FAILED_ATTEMPTS = 5;
export const ATTEMPT_WINDOW_MINUTES = 15;
export const TOO_MANY_ATTEMPTS = "Too many login attempts, please try again later";

// ชื่อที่ใช้นับครั้งผิด: ไม่สนตัวพิมพ์และช่องว่างหัวท้าย (ตรงกับ users.username_key)
const KEY = "lower(btrim($1))";

const equalHex = (a: string, b: string) => {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
};

// ผิดครบ MAX_FAILED_ATTEMPTS ภายใน ATTEMPT_WINDOW_MINUTES (นับต่อจากการสำเร็จครั้งล่าสุด) = ถูกล็อก
export async function isLockedOut(q: Queryable, name: string): Promise<boolean> {
  const { rows } = await q.query(
    `SELECT count(*)::int AS n FROM login_attempts
      WHERE username_key = ${KEY} AND success = false
        AND attempted_at > now() - ($2::int * interval '1 minute')
        AND attempted_at > COALESCE((SELECT max(attempted_at) FROM login_attempts WHERE username_key = ${KEY} AND success), '-infinity')`,
    [name, ATTEMPT_WINDOW_MINUTES],
  );
  return Number(rows[0].n) >= MAX_FAILED_ATTEMPTS;
}

export const recordAttempt = (q: Queryable, name: string, success: boolean) =>
  q.query(`INSERT INTO login_attempts (username_key, success) VALUES (${KEY}, $2)`, [name, success]);

type StoredCredential = Record<string, unknown>;

// pre-hash (0004): base64(sha256(รหัส)) เป็น ASCII 44 ตัวเสมอ จึงอยู่ในขีดจำกัด 72 ไบต์ของ bcrypt และทุกตัวอักษรของรหัสถูกใช้ตรวจจริง
const prehash = (password: string) => createHash("sha256").update(password, "utf8").digest("base64");

// แฮชรหัสใหม่ทุกกรณี (ตั้งเอง/รหัสชั่วคราว/อัปเกรดจาก SHA-256); ผู้เรียกต้องตั้ง password_prehash = true คู่กับผลนี้
export const hashNewPassword = (password: string, cost: number): Promise<string> => bcrypt.hash(prehash(password), cost);

// เทียบรหัสกับของที่เก็บไว้ (bcrypt ตรง ๆ ของผู้ใช้เดิม / bcrypt แบบ pre-hash / SHA-256 เดิม); must_reset หรือสถานะอื่น = ไม่ตรงเสมอ
export async function matchesStoredPassword(u: StoredCredential, password: string): Promise<boolean> {
  if (u.password_state === "bcrypt") return bcrypt.compare(u.password_prehash === true ? prehash(password) : password, String(u.password_hash));
  if (u.password_state === "legacy_sha256") return equalHex(String(u.legacy_sha256), sha256Hex(password));
  return false;
}
