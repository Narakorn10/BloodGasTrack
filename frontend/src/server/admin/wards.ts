import type { Db, Queryable } from "../db";
import type { SessionUser } from "../auth";
import { RpcError } from "../errors";
import { normalizeRequestId, requireAdmin, withAdminTx } from "./guard";
import { writeAdminAudit } from "./audit";
import { CONTROL_CHARS } from "./policy";

type Body = Record<string, unknown>;

const MAX_WARD_NAME_LENGTH = 60;

function parseWardId(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw <= 0) throw new RpcError("Invalid wardId");
  return raw;
}

// ชื่อหอเก็บแบบตัดช่องว่างหัวท้าย (ความยาวนับเป็นตัวอักษร)
function parseWardName(raw: unknown): string {
  if (typeof raw === "string" && CONTROL_CHARS.test(raw)) throw new RpcError("Ward name contains invalid characters");
  const name = typeof raw === "string" ? raw.trim() : "";
  if (name === "") throw new RpcError("Ward name is required");
  if ([...name].length > MAX_WARD_NAME_LENGTH) throw new RpcError("Ward name is too long");
  return name;
}

// ชนกับหอที่เปิดอยู่ (ไม่สนตัวพิมพ์/ช่องว่างหัวท้าย) ตรงกับ unique index wards_name_active_uq; exceptId = หอที่กำลังแก้เอง
async function assertNameFree(tx: Queryable, name: string, exceptId: number): Promise<void> {
  const r = await tx.query("SELECT 1 FROM wards WHERE name_key = lower(btrim($1)) AND deleted_at IS NULL AND id <> $2", [name, exceptId]);
  if (r.rows.length > 0) throw new RpcError("Ward name already exists");
}

type WardRecord = { id: number; name: string; active: boolean };

async function loadWard(tx: Queryable, wardId: number): Promise<WardRecord> {
  const { rows } = await tx.query("SELECT id, btrim(name) AS name, deleted_at IS NULL AS active FROM wards WHERE id = $1 FOR UPDATE", [wardId]);
  const r = rows[0];
  if (!r) throw new RpcError("Ward not found");
  return { id: Number(r.id), name: String(r.name), active: r.active === true };
}

export type AdminWardRow = { id: number; name: string; active: boolean; wardUserCount: number; technicianCount: number; lastRecordAt: string | null };

// แสดงเฉพาะหอในชีต Wards (in_wards_sheet) ทั้งที่เปิดและปิดแล้ว เหมือนชุดหอที่แอดมินเห็นใน getWards
export async function adminListWards(db: Db, actor: SessionUser) {
  requireAdmin(actor);
  const { rows } = await db.query(
    `SELECT w.id, btrim(w.name) AS name, w.deleted_at IS NULL AS active,
            (SELECT count(*)::int FROM users u WHERE u.ward_id = w.id AND u.role = 'ward' AND u.active AND u.deleted_at IS NULL) AS ward_users,
            (SELECT count(*)::int FROM user_wards uw JOIN users u ON u.id = uw.user_id
              WHERE uw.ward_id = w.id AND u.role = 'technician' AND u.active AND u.deleted_at IS NULL) AS technicians,
            (SELECT rs.updated_at FROM reagent_status rs WHERE rs.ward_id = w.id) AS last_record
       FROM wards w WHERE w.in_wards_sheet ORDER BY w.id`,
  );
  const wards: AdminWardRow[] = rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    active: r.active === true,
    wardUserCount: Number(r.ward_users),
    technicianCount: Number(r.technicians),
    lastRecordAt: r.last_record instanceof Date ? r.last_record.toISOString() : r.last_record ? new Date(String(r.last_record)).toISOString() : null,
  }));
  return { success: true as const, wards };
}

export async function adminCreateWard(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  const name = parseWardName(body.name);
  const requestId = normalizeRequestId(body.requestId);

  const result = await withAdminTx(db, requestId, { actorUserId: actor.id, actions: ["ward_create"] }, async (tx) => {
    await assertNameFree(tx, name, 0);
    // in_wards_sheet = true: แอดมินเห็นเฉพาะหอที่ตั้งค่านี้ (auth.ts) ถ้าไม่ตั้ง หอใหม่จะหายจากรายการ
    const { rows } = await tx.query("INSERT INTO wards (name, in_wards_sheet) VALUES ($1, true) RETURNING id", [name]);
    const wardId = Number(rows[0].id);
    await writeAdminAudit(tx, { id: requestId, actorUserId: actor.id, action: "ward_create", targetWardId: wardId, changes: [{ field: "name", before: null, after: name }] });
    return { success: true as const, wardId };
  });
  if (!("alreadyDone" in result)) return result;
  const prior = await db.query("SELECT target_ward_id FROM admin_audit WHERE id = $1", [requestId]);
  return { success: true as const, wardId: Number(prior.rows[0]?.target_ward_id ?? 0), alreadyDone: true as const };
}

// แก้ wards.name อย่างเดียว: ประวัติ/สถานะ/ผู้ใช้อ้าง ward_id จึงตามไปเอง
export async function adminRenameWard(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  const wardId = parseWardId(body.wardId);
  const name = parseWardName(body.name);
  const requestId = normalizeRequestId(body.requestId);

  const result = await withAdminTx(db, requestId, { actorUserId: actor.id, actions: ["ward_rename"] }, async (tx) => {
    const ward = await loadWard(tx, wardId);
    if (!ward.active) throw new RpcError("Ward is closed");
    if (ward.name === name) return { success: true as const };
    await assertNameFree(tx, name, ward.id);
    await tx.query("UPDATE wards SET name = $2 WHERE id = $1", [ward.id, name]);
    await writeAdminAudit(tx, { id: requestId, actorUserId: actor.id, action: "ward_rename", targetWardId: ward.id, changes: [{ field: "name", before: ward.name, after: name }] });
    return { success: true as const };
  });
  return "alreadyDone" in result ? { success: true as const, alreadyDone: true as const } : result;
}

// ปิด = ตั้ง deleted_at (ไม่ลบข้อมูลใด ๆ) · ห้ามปิดถ้ายังมีผู้ใช้ role ward ที่ใช้งานอยู่ · เปิดกลับได้ถ้าชื่อไม่ชนหอที่เปิดอยู่
export async function adminSetWardActive(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  const wardId = parseWardId(body.wardId);
  if (typeof body.active !== "boolean") throw new RpcError("Invalid active value");
  const active = body.active;
  const requestId = normalizeRequestId(body.requestId);

  const result = await withAdminTx(db, requestId, { actorUserId: actor.id, actions: ["ward_reopen", "ward_close"] }, async (tx) => {
    const ward = await loadWard(tx, wardId);
    if (ward.active === active) return { success: true as const };
    if (active) {
      await assertNameFree(tx, ward.name, ward.id);
    } else {
      const users = await tx.query("SELECT 1 FROM users WHERE ward_id = $1 AND role = 'ward' AND active AND deleted_at IS NULL LIMIT 1", [ward.id]);
      if (users.rows.length > 0) throw new RpcError("Ward has active users");
    }
    await tx.query(`UPDATE wards SET deleted_at = ${active ? "NULL" : "now()"} WHERE id = $1`, [ward.id]);
    await writeAdminAudit(tx, {
      id: requestId, actorUserId: actor.id, action: active ? "ward_reopen" : "ward_close", targetWardId: ward.id,
      changes: [{ field: "active", before: ward.active, after: active }],
    });
    return { success: true as const };
  });
  return "alreadyDone" in result ? { success: true as const, alreadyDone: true as const } : result;
}
