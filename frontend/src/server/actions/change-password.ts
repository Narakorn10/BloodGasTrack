import type { Db } from "../db";
import { sha256Hex, type SessionUser } from "../auth";
import { RpcError } from "../errors";
import { hashNewPassword, isLockedOut, matchesStoredPassword, recordAttempt, TOO_MANY_ATTEMPTS } from "../credentials";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "../admin/policy";
import { normalizeRequestId, withAdminTx } from "../admin/guard";
import { writeAdminAudit } from "../admin/audit";
import { BCRYPT_COST } from "./login";

const INVALID = "Invalid credentials";

// กฎรหัสใหม่ที่ไม่ต้องใช้ฐานข้อมูล (ความยาวนับเป็นตัวอักษรไม่ใช่ไบต์; "ต้องไม่ซ้ำรหัสเดิม" ตรวจทีหลังเมื่อยืนยันรหัสปัจจุบันแล้ว)
function parseNewPassword(raw: unknown, username: string): string {
  if (typeof raw !== "string") throw new RpcError("Invalid password");
  const length = [...raw].length;
  if (raw.trim() === "") throw new RpcError("Password must not be blank");
  if (length < PASSWORD_MIN_LENGTH) throw new RpcError(`Password must be at least ${PASSWORD_MIN_LENGTH} characters`);
  if (length > PASSWORD_MAX_LENGTH) throw new RpcError(`Password must be at most ${PASSWORD_MAX_LENGTH} characters`);
  if (raw.trim().toLowerCase() === username.trim().toLowerCase()) throw new RpcError("Password must not be the same as the username");
  return raw;
}

type Outcome = { ok: true } | { ok: false; message: string };

// เปลี่ยนรหัสของตัวเอง (ทุก role) · ใช้ lock กลางและ requestId ร่วมกับ action แอดมิน แต่ไม่ต้องเป็นแอดมิน
// ผลล้มเหลวที่ต้องนับครั้งผิด "คืนค่า" แทนการโยน เพื่อให้ transaction commit แถว login_attempts (ถ้าโยนจะถูกย้อนทิ้ง)
export async function changePasswordForUser(db: Db, user: SessionUser, body: Record<string, unknown>, opts: { bcryptCost?: number } = {}) {
  const newPassword = parseNewPassword(body.newPassword, user.username);
  const current = body.currentPassword;
  const sessionToken = String(body.sessionToken);

  const result = await withAdminTx(db, body.requestId, { actorUserId: user.id, actions: ["self_change_password"] }, async (tx): Promise<Outcome> => {
    if (await isLockedOut(tx, user.username)) return { ok: false, message: TOO_MANY_ATTEMPTS };
    if (typeof current !== "string" || current.trim() === "") return { ok: false, message: INVALID };

    const found = await tx.query(
      `SELECT password_state, password_hash, legacy_sha256, password_prehash, password_must_change,
              (password_temp_expires_at IS NOT NULL AND password_temp_expires_at <= now()) AS temp_expired
         FROM users WHERE id = $1 AND active AND deleted_at IS NULL FOR UPDATE`,
      [user.id],
    );
    const row = found.rows[0];
    if (!row) return { ok: false, message: "Unauthorized" };
    if (!(await matchesStoredPassword(row, current))) {
      await recordAttempt(tx, user.username, false);
      return { ok: false, message: INVALID };
    }
    if (row.password_must_change && row.temp_expired) {
      await recordAttempt(tx, user.username, false);
      return { ok: false, message: "Temporary password expired" };
    }
    await recordAttempt(tx, user.username, true);
    if (await matchesStoredPassword(row, newPassword)) return { ok: false, message: "New password must be different from the current password" };

    const hash = await hashNewPassword(newPassword, opts.bcryptCost ?? BCRYPT_COST);
    await tx.query(
      `UPDATE users SET password_hash = $2, legacy_sha256 = NULL, password_state = 'bcrypt', password_prehash = true,
                        password_must_change = false, password_temp_expires_at = NULL, updated_at = now()
        WHERE id = $1`,
      [user.id, hash],
    );
    // session อื่นของผู้ใช้นี้ใช้ไม่ได้อีก; session ปัจจุบันอยู่ต่อ
    await tx.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND token_sha256 <> $2 AND revoked_at IS NULL", [user.id, sha256Hex(sessionToken)]);
    const before = row.password_must_change ? "temporary" : row.password_state === "legacy_sha256" ? "legacy" : "bcrypt";
    await writeAdminAudit(tx, {
      id: normalizeRequestId(body.requestId),
      actorUserId: user.id,
      action: "self_change_password",
      targetUserId: user.id,
      changes: [{ field: "credential_kind", before, after: "bcrypt" }],
    });
    return { ok: true };
  });

  if ("alreadyDone" in result || result.ok) return { success: true };
  throw new RpcError(result.message);
}
