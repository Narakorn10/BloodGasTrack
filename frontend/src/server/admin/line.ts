import type { Db, Queryable } from "../db";
import type { SessionUser } from "../auth";
import { RpcError } from "../errors";
import { getLineSender, type LineSender } from "../line/client";
import { TEST_MESSAGE } from "../line/messages";
import { normalizeRequestId, requireAdmin, withAdminTx } from "./guard";
import { writeAdminAudit, type AdminAuditChange } from "./audit";

type Body = Record<string, unknown>;

// LINE group id: "C" + ตัวพิมพ์เล็ก/เลขฐาน 16 จำนวน 32 ตัว (ตัวเดียวกับ CHECK ในฐานข้อมูล)
const GROUP_ID = /^C[0-9a-f]{32}$/;

function parseWardId(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw <= 0) throw new RpcError("Invalid wardId");
  return raw;
}
function parseBool(raw: unknown): boolean {
  if (typeof raw !== "boolean") throw new RpcError("Invalid setting value");
  return raw;
}
function parseInt_(raw: unknown, min: number, max: number): number {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < min || raw > max) throw new RpcError("Invalid setting value");
  return raw;
}

async function loadActiveWard(tx: Queryable, wardId: number): Promise<{ id: number; name: string }> {
  const { rows } = await tx.query("SELECT id, btrim(name) AS name FROM wards WHERE id = $1 AND deleted_at IS NULL AND in_wards_sheet FOR UPDATE", [wardId]);
  if (!rows[0]) throw new RpcError("Ward not found");
  return { id: Number(rows[0].id), name: String(rows[0].name) };
}

export type LineWardSettings = {
  wardId: number;
  name: string;
  linked: boolean;
  /** ท้าย 4 ตัวของ group id (ไว้ให้แอดมินเช็กว่าเป็นกลุ่มไหน) ไม่ส่ง id เต็ม */
  groupHint: string | null;
  linkedAt: string | null;
  enabled: boolean;
  notifyExpiry: boolean;
  expiryDaysBefore: number;
  notifyLow: boolean;
  lowThresholdPct: number;
  notifyRecord: boolean;
};

const DEFAULTS = { enabled: false, notifyExpiry: true, expiryDaysBefore: 14, notifyLow: true, lowThresholdPct: 20, notifyRecord: false };

// ไม่ส่ง line_group_id เต็มออกไปหน้าเว็บ (ส่งสถานะ "ผูกแล้วหรือยัง" กับท้าย 4 ตัว)
export async function adminGetLineSettings(db: Db, actor: SessionUser) {
  requireAdmin(actor);
  const { rows } = await db.query(
    `SELECT w.id, btrim(w.name) AS name, s.line_group_id IS NOT NULL AS linked, right(s.line_group_id, 4) AS group_hint, s.linked_at, s.enabled, s.notify_expiry, s.expiry_days_before,
            s.notify_low, s.low_threshold_pct, s.notify_record
       FROM wards w LEFT JOIN ward_line_settings s ON s.ward_id = w.id
      WHERE w.in_wards_sheet AND w.deleted_at IS NULL ORDER BY w.id`,
  );
  const wards: LineWardSettings[] = rows.map((r) => ({
    wardId: Number(r.id),
    name: String(r.name),
    linked: r.linked === true,
    groupHint: r.group_hint ? String(r.group_hint) : null,
    linkedAt: r.linked_at instanceof Date ? r.linked_at.toISOString() : r.linked_at ? new Date(String(r.linked_at)).toISOString() : null,
    enabled: r.enabled === true,
    notifyExpiry: r.notify_expiry === null || r.notify_expiry === undefined ? DEFAULTS.notifyExpiry : r.notify_expiry === true,
    expiryDaysBefore: r.expiry_days_before === null || r.expiry_days_before === undefined ? DEFAULTS.expiryDaysBefore : Number(r.expiry_days_before),
    notifyLow: r.notify_low === null || r.notify_low === undefined ? DEFAULTS.notifyLow : r.notify_low === true,
    lowThresholdPct: r.low_threshold_pct === null || r.low_threshold_pct === undefined ? DEFAULTS.lowThresholdPct : Number(r.low_threshold_pct),
    notifyRecord: r.notify_record === true,
  }));
  return {
    success: true as const,
    wards,
    // บอกแค่ว่าตั้งค่า env ครบหรือยัง (ไม่ส่งค่า)
    configured: { push: !!process.env.LINE_CHANNEL_ACCESS_TOKEN, cron: !!process.env.CRON_SECRET },
  };
}

export async function adminUpdateLineSettings(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  const wardId = parseWardId(body.wardId);
  const next = {
    enabled: parseBool(body.enabled),
    notifyExpiry: parseBool(body.notifyExpiry),
    expiryDaysBefore: parseInt_(body.expiryDaysBefore, 1, 90),
    notifyLow: parseBool(body.notifyLow),
    lowThresholdPct: parseInt_(body.lowThresholdPct, 1, 99),
    notifyRecord: parseBool(body.notifyRecord),
  };
  const requestId = normalizeRequestId(body.requestId);

  const result = await withAdminTx(db, requestId, { actorUserId: actor.id, actions: ["line_settings_update"] }, async (tx) => {
    const ward = await loadActiveWard(tx, wardId);
    const cur = (await tx.query("SELECT * FROM ward_line_settings WHERE ward_id = $1 FOR UPDATE", [ward.id])).rows[0];
    if (next.enabled && !cur?.line_group_id) throw new RpcError("Line group not linked");
    const before = {
      enabled: cur?.enabled === true,
      notifyExpiry: cur ? cur.notify_expiry === true : DEFAULTS.notifyExpiry,
      expiryDaysBefore: cur ? Number(cur.expiry_days_before) : DEFAULTS.expiryDaysBefore,
      notifyLow: cur ? cur.notify_low === true : DEFAULTS.notifyLow,
      lowThresholdPct: cur ? Number(cur.low_threshold_pct) : DEFAULTS.lowThresholdPct,
      notifyRecord: cur?.notify_record === true,
    };
    await tx.query(
      `INSERT INTO ward_line_settings (ward_id, enabled, notify_expiry, expiry_days_before, notify_low, low_threshold_pct, notify_record, updated_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (ward_id) DO UPDATE SET enabled = EXCLUDED.enabled, notify_expiry = EXCLUDED.notify_expiry, expiry_days_before = EXCLUDED.expiry_days_before,
         notify_low = EXCLUDED.notify_low, low_threshold_pct = EXCLUDED.low_threshold_pct, notify_record = EXCLUDED.notify_record,
         updated_at = now(), updated_by_user_id = EXCLUDED.updated_by_user_id`,
      [ward.id, next.enabled, next.notifyExpiry, next.expiryDaysBefore, next.notifyLow, next.lowThresholdPct, next.notifyRecord, actor.id],
    );
    const changes: AdminAuditChange[] = (Object.keys(next) as Array<keyof typeof next>)
      .filter((k) => before[k] !== next[k])
      .map((k) => ({ field: k, before: before[k], after: next[k] }));
    await writeAdminAudit(tx, { id: requestId, actorUserId: actor.id, action: "line_settings_update", targetWardId: ward.id, changes });
    return { success: true as const };
  });
  return "alreadyDone" in result ? { success: true as const, alreadyDone: true as const } : result;
}

// วาง Group ID ของกลุ่มไลน์ที่บอทอยู่แล้ว (ระบบนี้ส่งออกอย่างเดียว ไม่มี webhook จึงต้องให้แอดมินใส่เอง)
// ไม่ลง group id ใน admin_audit (บันทึกแค่ว่าผูก/เปลี่ยน) · เปลี่ยนกลุ่ม = ปิดการแจ้งเตือนไว้ก่อนจนกว่าจะทดสอบและเปิดใหม่
export async function adminSetLineGroup(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  const wardId = parseWardId(body.wardId);
  const groupId = typeof body.groupId === "string" ? body.groupId.trim() : "";
  if (!GROUP_ID.test(groupId)) throw new RpcError("Invalid line group id");
  const requestId = normalizeRequestId(body.requestId);

  const result = await withAdminTx(db, requestId, { actorUserId: actor.id, actions: ["line_group_set"] }, async (tx) => {
    const ward = await loadActiveWard(tx, wardId);
    const cur = (await tx.query("SELECT line_group_id FROM ward_line_settings WHERE ward_id = $1 FOR UPDATE", [ward.id])).rows[0];
    if (cur?.line_group_id === groupId) return { success: true as const };
    const taken = await tx.query("SELECT 1 FROM ward_line_settings WHERE line_group_id = $1 AND ward_id <> $2", [groupId, ward.id]);
    if (taken.rows.length > 0) throw new RpcError("Line group already used");
    await tx.query(
      `INSERT INTO ward_line_settings (ward_id, line_group_id, linked_at, enabled, updated_by_user_id) VALUES ($1, $2, now(), false, $3)
       ON CONFLICT (ward_id) DO UPDATE SET line_group_id = EXCLUDED.line_group_id, linked_at = now(), enabled = false, updated_at = now(), updated_by_user_id = EXCLUDED.updated_by_user_id`,
      [ward.id, groupId, actor.id],
    );
    await writeAdminAudit(tx, {
      id: requestId, actorUserId: actor.id, action: "line_group_set", targetWardId: ward.id,
      changes: [{ field: "linked", before: !!cur?.line_group_id, after: true }],
    });
    return { success: true as const };
  });
  return "alreadyDone" in result ? { success: true as const, alreadyDone: true as const } : result;
}

export async function adminUnlinkLineGroup(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  const wardId = parseWardId(body.wardId);
  const requestId = normalizeRequestId(body.requestId);

  const result = await withAdminTx(db, requestId, { actorUserId: actor.id, actions: ["line_unlink"] }, async (tx) => {
    const ward = await loadActiveWard(tx, wardId);
    const cur = (await tx.query("SELECT line_group_id, enabled FROM ward_line_settings WHERE ward_id = $1 FOR UPDATE", [ward.id])).rows[0];
    if (!cur?.line_group_id) return { success: true as const };
    await tx.query("UPDATE ward_line_settings SET line_group_id = NULL, linked_at = NULL, enabled = false, updated_at = now(), updated_by_user_id = $2 WHERE ward_id = $1", [ward.id, actor.id]);
    await writeAdminAudit(tx, { id: requestId, actorUserId: actor.id, action: "line_unlink", targetWardId: ward.id, changes: [{ field: "linked", before: true, after: false }] });
    return { success: true as const };
  });
  return "alreadyDone" in result ? { success: true as const, alreadyDone: true as const } : result;
}

// ส่งข้อความทดสอบไปกลุ่มที่ผูกไว้ (ไม่เปลี่ยนข้อมูลใด ๆ จึงไม่ลง admin_audit)
export async function adminSendLineTest(db: Db, actor: SessionUser, body: Body, sender: LineSender | null = getLineSender()) {
  requireAdmin(actor);
  const wardId = parseWardId(body.wardId);
  const { rows } = await db.query(
    `SELECT btrim(w.name) AS name, s.line_group_id FROM wards w JOIN ward_line_settings s ON s.ward_id = w.id
      WHERE w.id = $1 AND w.deleted_at IS NULL AND s.line_group_id IS NOT NULL`,
    [wardId],
  );
  if (!rows[0]) throw new RpcError("Line group not linked");
  if (!sender) throw new RpcError("Line is not configured");
  try {
    await sender.push(String(rows[0].line_group_id), TEST_MESSAGE(String(rows[0].name)));
  } catch {
    throw new RpcError("Line send failed");
  }
  return { success: true as const };
}
