import type { Queryable } from "../db";
import { sha256Hex } from "../auth";

// เพิกถอน session ของ token นี้เท่านั้น (session อื่นของผู้ใช้เดียวกันไม่กระทบ); เรียกหลังตรวจ token แล้ว (rpc.ts)
// เงื่อนไข revoked_at IS NULL ทำให้ไม่เขียนทับเวลาเพิกถอนเดิม
export async function logoutSession(q: Queryable, token: unknown) {
  await q.query("UPDATE sessions SET revoked_at = now() WHERE token_sha256 = $1 AND revoked_at IS NULL", [sha256Hex(String(token))]);
  return { success: true };
}
