import type { Db } from "@/server/db";
import type { SessionUser } from "@/server/auth";
import { RpcError } from "@/server/errors";
import { isWarnDay } from "@/lib/expiryWarn";
import { normalizeRequestId, requireAdmin } from "./guard";
import { ADMIN_LOCK_KEY } from "./policy";

type Body = Record<string, unknown>;

// เพิ่มแถวใหม่เสมอ (ไม่แก้/ลบของเก่า) · requestId ซ้ำของคำขอเดิม = สำเร็จแล้ว ไม่เพิ่มซ้ำ
export async function adminSetExpiryWarnDays(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  const { reagent, wash, qc } = (typeof body.days === "object" && body.days !== null ? body.days : {}) as Record<string, unknown>;
  if (!isWarnDay(reagent) || !isWarnDay(wash) || !isWarnDay(qc)) throw new RpcError("Invalid warn days");
  const requestId = normalizeRequestId(body.requestId);

  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1, $2)", [...ADMIN_LOCK_KEY]);
    const seen = await tx.query("SELECT actor_user_id FROM expiry_warn_settings WHERE request_id = $1", [requestId]);
    if (seen.rows[0]) {
      if (Number(seen.rows[0].actor_user_id) !== actor.id) throw new RpcError("Invalid requestId");
      return { success: true as const, alreadyDone: true as const };
    }
    await tx.query("INSERT INTO expiry_warn_settings (request_id, reagent_days, wash_days, qc_days, actor_user_id) VALUES ($1, $2, $3, $4, $5)", [requestId, reagent, wash, qc, actor.id]);
    return { success: true as const };
  });
}
