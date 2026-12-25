import type { Db, Queryable } from "../db";
import type { SessionUser } from "../auth";
import { RpcError } from "../errors";
import { getLineSender, type LineSender } from "../line/client";
import { asText, TEST_MESSAGE } from "../notify/messages";
import { buildLabSummary } from "../notify/run";
import { normalizeRequestId, requireAdmin, withAdminTx } from "./guard";
import { writeAdminAudit, type AdminAuditAction, type AdminAuditChange } from "./audit";
import type { LineGroupSettings } from "@/lib/settingsTypes";

// กลุ่มไลน์ของเจ้าหน้าที่ Lab กลุ่มเดียว (ตาราง line_lab_group มีแถวเดียว)
type Body = Record<string, unknown>;

const DEFAULTS = { enabled: false, notifyExpiry: true, notifyLow: true };
const hint = (groupId: unknown) => String(groupId).slice(-4);
const iso = (v: unknown) => (v ? new Date(v as string | Date).toISOString() : null);

function parseBool(raw: unknown): boolean {
  if (typeof raw !== "boolean") throw new RpcError("Invalid setting value");
  return raw;
}

async function loadRow(db: Queryable, lock = false) {
  return (await db.query(`SELECT * FROM line_lab_group WHERE id = 1${lock ? " FOR UPDATE" : ""}`)).rows[0];
}

async function change(db: Db, actor: SessionUser, body: Body, action: AdminAuditAction, apply: (tx: Queryable) => Promise<AdminAuditChange[] | null>) {
  const requestId = normalizeRequestId(body.requestId);
  const result = await withAdminTx(db, requestId, { actorUserId: actor.id, actions: [action] }, async (tx) => {
    await tx.query("INSERT INTO line_lab_group (id) VALUES (1) ON CONFLICT (id) DO NOTHING");
    const changes = await apply(tx);
    if (changes) await writeAdminAudit(tx, { id: requestId, actorUserId: actor.id, action, changes });
    return { success: true as const };
  });
  return "alreadyDone" in result ? { success: true as const, alreadyDone: true as const } : result;
}

// ไม่ส่ง group id เต็มออกไปหน้าเว็บ (ส่งแค่ท้าย 4 ตัว)
export async function adminGetLineSettings(db: Db, actor: SessionUser) {
  requireAdmin(actor);
  const r = await loadRow(db);
  const group: LineGroupSettings = {
    linked: !!r?.group_id,
    groupHint: r?.group_id ? hint(r.group_id) : null,
    enabled: r ? r.enabled === true : DEFAULTS.enabled,
    notifyExpiry: r ? r.notify_expiry === true : DEFAULTS.notifyExpiry,
    notifyLow: r ? r.notify_low === true : DEFAULTS.notifyLow,
    detected: r?.detected_group_id && r.detected_group_id !== r.group_id ? { hint: hint(r.detected_group_id), at: iso(r.detected_at) } : null,
  };
  return {
    success: true as const,
    group,
    // บอกแค่ว่าตั้งค่า env ครบหรือยัง (ไม่ส่งค่า)
    configured: { push: !!process.env.LINE_CHANNEL_ACCESS_TOKEN, cron: !!process.env.CRON_SECRET, webhook: !!process.env.LINE_CHANNEL_SECRET },
  };
}

export async function adminUpdateLineSettings(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  const next = { enabled: parseBool(body.enabled), notifyExpiry: parseBool(body.notifyExpiry), notifyLow: parseBool(body.notifyLow) };
  return change(db, actor, body, "line_settings_update", async (tx) => {
    const cur = await loadRow(tx, true);
    if (next.enabled && !cur.group_id) throw new RpcError("Line group not linked");
    const before = { enabled: cur.enabled === true, notifyExpiry: cur.notify_expiry === true, notifyLow: cur.notify_low === true };
    await tx.query(
      "UPDATE line_lab_group SET enabled = $1, notify_expiry = $2, notify_low = $3, updated_at = now(), updated_by_user_id = $4 WHERE id = 1",
      [next.enabled, next.notifyExpiry, next.notifyLow, actor.id],
    );
    return (Object.keys(next) as Array<keyof typeof next>).filter((k) => before[k] !== next[k]).map((k) => ({ field: k, before: before[k], after: next[k] }));
  });
}

// ผูกกลุ่มที่ webhook พบ · แอดมินส่งท้าย 4 ตัวที่เห็นกลับมา กันกรณีมีกลุ่มอื่นเข้ามาแทนระหว่างนั้น
// เปลี่ยนกลุ่ม = ปิดการแจ้งเตือนไว้จนกว่าจะทดสอบและเปิดใหม่ · ไม่ลง group id ใน admin_audit
export async function adminUseDetectedLineGroup(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  return change(db, actor, body, "line_group_set", async (tx) => {
    const cur = await loadRow(tx, true);
    if (!cur.detected_group_id || hint(cur.detected_group_id) !== body.hint) throw new RpcError("Line group changed");
    if (cur.group_id === cur.detected_group_id) return null;
    await tx.query("UPDATE line_lab_group SET group_id = detected_group_id, linked_at = now(), enabled = false, updated_at = now(), updated_by_user_id = $1 WHERE id = 1", [actor.id]);
    return [{ field: "linked", before: !!cur.group_id, after: true }];
  });
}

export async function adminUnlinkLineGroup(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  return change(db, actor, body, "line_unlink", async (tx) => {
    const cur = await loadRow(tx, true);
    if (!cur.group_id) return null;
    await tx.query("UPDATE line_lab_group SET group_id = NULL, linked_at = NULL, enabled = false, updated_at = now(), updated_by_user_id = $1 WHERE id = 1", [actor.id]);
    return [{ field: "linked", before: true, after: false }];
  });
}

// ส่งข้อความทดสอบไปกลุ่มที่ผูกไว้ (ไม่เปลี่ยนข้อมูลใด ๆ จึงไม่ลง admin_audit)
export async function adminSendLineTest(db: Db, actor: SessionUser, sender: LineSender | null = getLineSender()) {
  requireAdmin(actor);
  const r = await loadRow(db);
  if (!r?.group_id) throw new RpcError("Line group not linked");
  if (!sender) throw new RpcError("Line is not configured");
  try {
    await sender.push(String(r.group_id), TEST_MESSAGE("กลุ่ม Lab"));
  } catch {
    throw new RpcError("Line send failed");
  }
  return { success: true as const };
}

// ส่งสรุปข้อมูลจริงของตอนนี้เข้ากลุ่มทันที (ไม่เปลี่ยนข้อมูลใด ๆ จึงไม่ลง admin_audit)
export async function adminSendLineSummary(db: Db, actor: SessionUser, sender: LineSender | null = getLineSender()) {
  requireAdmin(actor);
  const r = await loadRow(db);
  if (!r?.group_id) throw new RpcError("Line group not linked");
  if (!sender) throw new RpcError("Line is not configured");
  const notice = await buildLabSummary(db, { expiry: r.notify_expiry === true, low: r.notify_low === true });
  if (!notice) throw new RpcError("No wards to report");
  try {
    await sender.push(String(r.group_id), notice.card ?? asText(notice));
  } catch {
    throw new RpcError("Line send failed");
  }
  return { success: true as const };
}
