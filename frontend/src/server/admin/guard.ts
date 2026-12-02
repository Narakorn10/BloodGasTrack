import type { Db, Queryable } from "@/server/db";
import type { SessionUser } from "@/server/auth";
import { RpcError } from "@/server/errors";
import { ADMIN_LOCK_KEY } from "./policy";
import type { AdminAuditAction } from "./audit";

// สิทธิ์ตัดสินที่เซิร์ฟเวอร์ทุกครั้ง (role มาจาก DB ทุกคำขอใน getSessionUser)
export function requireAdmin(user: SessionUser): void {
  if (user.role !== "admin") throw new RpcError("Forbidden");
}

export type AlreadyDone = { readonly alreadyDone: true };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// requestId ที่ถูกรูป (UUID) เป็นตัวพิมพ์เล็ก ใช้เป็น admin_audit.id · ไม่ถูกรูป → Invalid requestId
export function normalizeRequestId(requestId: unknown): string {
  if (typeof requestId !== "string" || !UUID.test(requestId)) throw new RpcError("Invalid requestId");
  return requestId.toLowerCase();
}

// requestId หนึ่งตัวเป็นของผู้กระทำคนเดียวกับ action ชุดหนึ่งเท่านั้น (ใช้ข้ามผู้ใช้/ข้าม action ไม่ได้)
export type AdminTxBinding = { readonly actorUserId: number; readonly actions: readonly AdminAuditAction[] };

// BEGIN → lock กลางของแอดมิน → ถ้า requestId เคยสำเร็จแล้ว (มี admin_audit.id) ของผู้กระทำ+action นี้ คืน alreadyDone
// (ถ้า id นั้นเป็นของผู้กระทำหรือ action อื่น → Invalid requestId ไม่ตอบสำเร็จหลอก ๆ) → ไม่งั้นรัน fn
// fn ต้องเขียน admin_audit ด้วย id = requestId (writeAdminAudit) ในทรานแซกชันเดียวกัน เพื่อให้คำขอซ้ำถูกตรวจพบ
// ตรวจก่อนเขียนภายใต้ lock (ไม่ใช้วิธีจับ unique violation) · fn โยน error = ย้อนทั้งหมด
export async function withAdminTx<T>(db: Db, requestId: unknown, binding: AdminTxBinding, fn: (tx: Queryable) => Promise<T>): Promise<T | AlreadyDone> {
  const id = normalizeRequestId(requestId);
  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1, $2)", [...ADMIN_LOCK_KEY]);
    const seen = await tx.query("SELECT actor_user_id, action FROM admin_audit WHERE id = $1", [id]);
    if (seen.rows.length > 0) {
      const { actor_user_id: actor, action } = seen.rows[0];
      if (Number(actor) !== binding.actorUserId || !binding.actions.some((a) => a === action)) throw new RpcError("Invalid requestId");
      return { alreadyDone: true } as const;
    }
    return fn(tx);
  });
}

// กันปิด/ลด role แอดมินที่ active คนสุดท้าย · เรียกภายใน withAdminTx เท่านั้น (ต้องถือ lock กลางอยู่ ไม่งั้นกันการแข่งกันไม่ได้)
// next = ค่าที่จะเปลี่ยนเป็น (ฟิลด์ที่ไม่ส่งมา = ไม่เปลี่ยน)
export async function assertNotLastAdmin(tx: Queryable, targetUserId: number, next: { role?: string; active?: boolean }): Promise<void> {
  const target = await tx.query("SELECT role, active, password_state FROM users WHERE id = $1 AND deleted_at IS NULL", [targetUserId]);
  const row = target.rows[0];
  // นับเฉพาะแอดมินที่ active และเข้าระบบได้จริง (must_reset ล็อกอินไม่ได้): ไม่ใช่แอดมินแบบนั้น → ไม่มีอะไรให้หาย
  if (!row || row.role !== "admin" || row.active !== true || row.password_state === "must_reset") return;
  const stillAdmin = (next.role ?? "admin") === "admin" && (next.active ?? true);
  if (stillAdmin) return;
  const others = await tx.query("SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND active AND deleted_at IS NULL AND password_state <> 'must_reset' AND id <> $1", [targetUserId]);
  if (Number(others.rows[0].n) === 0) throw new RpcError("Cannot remove the last admin");
}
