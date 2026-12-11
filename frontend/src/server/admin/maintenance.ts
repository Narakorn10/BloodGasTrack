import type { Db } from "@/server/db";
import type { SessionUser } from "@/server/auth";
import { RpcError } from "@/server/errors";
import type { WardSchedule } from "@/lib/maintenanceTypes";
import { normalizeRequestId, requireAdmin } from "./guard";
import { ADMIN_LOCK_KEY } from "./policy";

type Body = Record<string, unknown>;

// หอที่เปิดอยู่ทั้งหมดพร้อมวันนัดปัจจุบัน
export async function adminListMaintenanceSchedule(db: Db, actor: SessionUser) {
  requireAdmin(actor);
  const { rows } = await db.query(
    `SELECT w.id, btrim(w.name) AS name,
            COALESCE(array_to_string((SELECT s.weekdays FROM maintenance_schedule s WHERE s.ward_id = w.id ORDER BY s.seq DESC LIMIT 1), ','), '') AS weekdays
       FROM wards w WHERE w.in_wards_sheet AND w.deleted_at IS NULL ORDER BY w.id`,
  );
  const wards: WardSchedule[] = rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    weekdays: String(r.weekdays).split(",").filter(Boolean).map(Number),
  }));
  return { success: true as const, wards };
}

function parseWeekdays(raw: unknown): number[] {
  if (!Array.isArray(raw) || !raw.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) throw new RpcError("Invalid weekdays");
  return [...new Set(raw as number[])].sort((a, b) => a - b);
}

// เพิ่มแถวใหม่เสมอ (ไม่แก้/ลบของเก่า) · requestId ซ้ำของคำขอเดิม = สำเร็จแล้ว ไม่เพิ่มซ้ำ
export async function adminSetMaintenanceSchedule(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  const wardId = body.wardId;
  if (typeof wardId !== "number" || !Number.isSafeInteger(wardId) || wardId <= 0) throw new RpcError("Invalid wardId");
  const weekdays = parseWeekdays(body.weekdays);
  const requestId = normalizeRequestId(body.requestId);

  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1, $2)", [...ADMIN_LOCK_KEY]);
    const seen = await tx.query("SELECT ward_id, actor_user_id FROM maintenance_schedule WHERE request_id = $1", [requestId]);
    if (seen.rows[0]) {
      if (Number(seen.rows[0].ward_id) !== wardId || Number(seen.rows[0].actor_user_id) !== actor.id) throw new RpcError("Invalid requestId");
      return { success: true as const, alreadyDone: true as const };
    }
    const ward = await tx.query("SELECT 1 FROM wards WHERE id = $1 AND deleted_at IS NULL", [wardId]);
    if (ward.rows.length === 0) throw new RpcError("Ward not found");
    await tx.query("INSERT INTO maintenance_schedule (request_id, ward_id, weekdays, actor_user_id) VALUES ($1, $2, $3::smallint[], $4)", [requestId, wardId, `{${weekdays.join(",")}}`, actor.id]);
    return { success: true as const };
  });
}
