import { randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Db } from "../db";
import { createSession, sha256Hex } from "../auth";

export const BCRYPT_COST = 12;
export const MAX_FAILED_ATTEMPTS = 5;
export const ATTEMPT_WINDOW_MINUTES = 15;

type LoginResult =
  | { success: true; user: { username: string; fullName: string; role: string; ward: string; company: string }; sessionToken: string }
  | { success: false; message: string };

const fail = (message: string): LoginResult => ({ success: false, message });
const INVALID = "Invalid credentials";

const equalHex = (a: string, b: string) => {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
};

// ใช้เทียบหลอกเมื่อไม่มีผู้ใช้ เพื่อให้เวลาตอบใกล้เคียงกับกรณีมีผู้ใช้
let decoyHash: Promise<string> | undefined;
const getDecoy = (cost: number) => (decoyHash ??= bcrypt.hash(randomBytes(16).toString("hex"), cost));

// Code.js:402 — รับรหัสเดิม (SHA-256) ได้ แล้วอัปเกรดเป็น bcrypt เองเมื่อล็อกอินสำเร็จ
export async function login(db: Db, username: unknown, password: unknown, opts: { bcryptCost?: number } = {}): Promise<LoginResult> {
  const cost = opts.bcryptCost ?? BCRYPT_COST;
  const name = String(username ?? "").trim();
  // รหัสต้องเป็น string และไม่ว่างหลังตัดช่องว่าง (ไม่ตัดรหัสจริงก่อนเทียบ); ชื่อยาวผิดปกติไม่เก็บลงตารางนับครั้ง
  if (name === "" || name.length > 200 || typeof password !== "string" || password.trim() === "") return fail(INVALID);

  const KEY = "lower(btrim($1))";
  const recent = await db.query(
    `SELECT count(*)::int AS n FROM login_attempts
      WHERE username_key = ${KEY} AND success = false
        AND attempted_at > now() - ($2::int * interval '1 minute')
        AND attempted_at > COALESCE((SELECT max(attempted_at) FROM login_attempts WHERE username_key = ${KEY} AND success), '-infinity')`,
    [name, ATTEMPT_WINDOW_MINUTES],
  );
  if (Number(recent.rows[0].n) >= MAX_FAILED_ATTEMPTS) return fail("Too many login attempts, please try again later");

  const record = (success: boolean) =>
    db.query(`INSERT INTO login_attempts (username_key, success) VALUES (${KEY}, $2)`, [name, success]);

  const found = await db.query(
    `SELECT u.id, u.username, u.full_name, u.role, u.company, u.active, u.password_state, u.password_hash, u.legacy_sha256,
            COALESCE(w.name, '') AS ward
       FROM users u LEFT JOIN wards w ON w.id = u.ward_id
      WHERE u.username_key = ${KEY} AND u.deleted_at IS NULL`,
    [name],
  );
  const u = found.rows[0];
  if (!u) {
    await bcrypt.compare(password, await getDecoy(cost));
    await record(false);
    return fail(INVALID);
  }
  if (!u.active) return fail("User account is inactive");
  if (u.password_state === "must_reset") return fail("Password reset required");

  let matched = false;
  if (u.password_state === "bcrypt") matched = await bcrypt.compare(password, String(u.password_hash));
  else if (u.password_state === "legacy_sha256") matched = equalHex(String(u.legacy_sha256), sha256Hex(password));

  if (!matched) {
    await record(false);
    return fail(INVALID);
  }

  if (u.password_state === "legacy_sha256") {
    try {
      const upgraded = await bcrypt.hash(password, cost);
      await db.query(
        `UPDATE users SET password_hash = $2, legacy_sha256 = NULL, password_state = 'bcrypt', updated_at = now()
          WHERE id = $1 AND password_state = 'legacy_sha256'`,
        [u.id, upgraded],
      );
    } catch {
      // ล็อกอินนี้ถูกต้อง อัปเกรดไม่สำเร็จแค่ลองใหม่ครั้งหน้า (ไม่เปิดเผยรายละเอียด)
      console.error("[login] password upgrade failed");
    }
  }

  await record(true);
  const sessionToken = await createSession(db, Number(u.id));
  return {
    success: true,
    user: { username: String(u.username), fullName: String(u.full_name), role: String(u.role), ward: String(u.ward), company: String(u.company) },
    sessionToken,
  };
}
