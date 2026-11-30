import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Db } from "../db";
import { createSession } from "../auth";
import { hashNewPassword, isLockedOut, matchesStoredPassword, recordAttempt, TOO_MANY_ATTEMPTS } from "../credentials";

export const BCRYPT_COST = 12;
export { ATTEMPT_WINDOW_MINUTES, MAX_FAILED_ATTEMPTS } from "../credentials";

type LoginResult =
  | { success: true; user: { username: string; fullName: string; role: string; ward: string; company: string; mustChangePassword: boolean }; sessionToken: string }
  | { success: false; message: string };

const fail = (message: string): LoginResult => ({ success: false, message });
const INVALID = "Invalid credentials";

// ใช้เทียบหลอกเมื่อไม่มีผู้ใช้ เพื่อให้เวลาตอบใกล้เคียงกับกรณีมีผู้ใช้
let decoyHash: Promise<string> | undefined;
const getDecoy = (cost: number) => (decoyHash ??= bcrypt.hash(randomBytes(16).toString("hex"), cost));

// Code.js:402 — รับรหัสเดิม (SHA-256) ได้ แล้วอัปเกรดเป็น bcrypt เองเมื่อล็อกอินสำเร็จ
export async function login(db: Db, username: unknown, password: unknown, opts: { bcryptCost?: number } = {}): Promise<LoginResult> {
  const cost = opts.bcryptCost ?? BCRYPT_COST;
  const name = String(username ?? "").trim();
  // รหัสต้องเป็น string และไม่ว่างหลังตัดช่องว่าง (ไม่ตัดรหัสจริงก่อนเทียบ); ชื่อยาวผิดปกติไม่เก็บลงตารางนับครั้ง
  if (name === "" || name.length > 200 || typeof password !== "string" || password.trim() === "") return fail(INVALID);

  if (await isLockedOut(db, name)) return fail(TOO_MANY_ATTEMPTS);

  const record = (success: boolean) => recordAttempt(db, name, success);

  const found = await db.query(
    `SELECT u.id, u.username, u.full_name, u.role, u.company, u.active, u.password_state, u.password_hash, u.legacy_sha256, u.password_prehash,
            u.password_must_change, (u.password_temp_expires_at IS NOT NULL AND u.password_temp_expires_at <= now()) AS temp_expired,
            COALESCE(w.name, '') AS ward
       FROM users u LEFT JOIN wards w ON w.id = u.ward_id
      WHERE u.username_key = lower(btrim($1)) AND u.deleted_at IS NULL`,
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

  if (!(await matchesStoredPassword(u, password))) {
    await record(false);
    return fail(INVALID);
  }

  // รหัสชั่วคราวหมดอายุ: บอกเฉพาะเมื่อรหัสถูก (ไม่ให้คนเดารหัสรู้สถานะ) และนับเป็นการล็อกอินผิด; ต้องให้แอดมินรีเซ็ตใหม่
  if (u.password_must_change && u.temp_expired) {
    await record(false);
    return fail("Temporary password expired");
  }

  if (u.password_state === "legacy_sha256") {
    try {
      const upgraded = await hashNewPassword(password, cost);
      await db.query(
        `UPDATE users SET password_hash = $2, legacy_sha256 = NULL, password_state = 'bcrypt', password_prehash = true, updated_at = now()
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
    user: { username: String(u.username), fullName: String(u.full_name), role: String(u.role), ward: String(u.ward), company: String(u.company), mustChangePassword: u.password_must_change === true },
    sessionToken,
  };
}
