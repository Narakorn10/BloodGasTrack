import { randomUUID } from "node:crypto";
import type { Queryable } from "./db";
import type { SessionUser } from "./auth";
import { RpcError } from "./errors";
import { snapshotEntries, type Snapshot } from "./snapshot";

export const AUDIT_SCHEMA_VERSION = 2;
const WASTE_YES_TH = "ทิ้ง Waste";

type R = Record<string, unknown>;
const blank = (v: unknown) => v === null || v === undefined || v === "";

// ย้ายจาก Code.js:803-862 แบบตรงตัว (audit.test.ts เทียบกับค่าคงที่ที่คัดจาก Code.js ใน commit 5465ef3)
export function sameAuditValue(before: unknown, after: unknown): boolean {
  if (blank(before) && blank(after)) return true;
  return String(before) === String(after);
}

export function buildAuditChanges(before: R, after: R, submitted: R) {
  const fields = [
    "reagent", "reagentLot", "reagentExpiry", "reagentChangedAt",
    "wash", "washLot", "washExpiry", "washChangedAt",
    "qc", "qcLot", "qcExpiry", "qcChangedAt",
    "deprotein", "condition", "waste",
  ];
  if (submitted.serviceVisit) fields.push("serviceVisit", "serviceCompany", "serviceTechnician", "serviceWork", "servicePmPerformed");
  const changes: Array<{ field: string; before: unknown; after: unknown }> = fields
    .filter((field) => !sameAuditValue(before[field], after[field]))
    .map((field) => ({ field, before: before[field] ?? "", after: after[field] ?? "" }));

  if (String(after.comment || "").trim()) changes.push({ field: "comment", before: "", after: after.comment });
  if (submitted.deprotein && !changes.some((c) => c.field === "deprotein")) {
    changes.push({ field: "deprotein", before: before.deprotein ?? false, after: true });
  }
  if (submitted.condition && !changes.some((c) => c.field === "condition")) {
    changes.push({ field: "condition", before: before.condition ?? false, after: true });
  }
  return changes;
}

export function buildEventTypes(before: R, after: R, submitted: R): string[] {
  const eventTypes: string[] = [];
  if (submitted.reagentPackChanged || submitted.washPackChanged || submitted.qcPackChanged) eventTypes.push("pack_change");
  const statusFields = ["reagent", "wash", "qc", "reagentLot", "washLot", "qcLot", "reagentExpiry", "washExpiry", "qcExpiry"];
  if (statusFields.some((f) => !sameAuditValue(before[f], after[f]))) eventTypes.push("status_update");
  if (submitted.deprotein || submitted.condition) eventTypes.push("maintenance");
  if (submitted.serviceVisit) eventTypes.push("service_visit");
  if (submitted.waste === WASTE_YES_TH) eventTypes.push("waste");
  if (String(after.comment || "").trim()) eventTypes.push("comment");
  if (eventTypes.length === 0) eventTypes.push("status_update");
  return eventTypes;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// requestId กันบันทึกซ้ำ: ไม่ส่ง (undefined/null) = null (ทำงานเหมือนเดิม); ส่งมาต้องเป็น UUID เท่านั้น เก็บเป็นตัวพิมพ์เล็ก
export function parseRequestId(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string" || !UUID.test(raw)) throw new RpcError("Invalid requestId");
  return raw.toLowerCase();
}

// ต้องเรียก "หลัง" pg_advisory_xact_lock ของหอ ภายใน transaction เดียวกับที่จะเขียน (ตรวจก่อนเขียน ไม่พึ่งการจับ unique violation
// เพราะ Postgres ยกเลิกทั้ง transaction เมื่อเกิดข้อผิดพลาด) · คืน id เดิมถ้าเคยบันทึกด้วย requestId นี้แล้วโดยหอและผู้ใช้เดียวกัน
// requestId ที่ตรงกับแถวของหอ/ผู้ใช้อื่น = ปฏิเสธ (ไม่กลืนเป็น "บันทึกซ้ำ" จนข้อมูลหายเงียบ ๆ)
export async function findDuplicateRequest(tx: Queryable, requestId: string, wardId: number, user: SessionUser): Promise<string | null> {
  const { rows } = await tx.query("SELECT id, ward_id, actor_user_id FROM audit_log WHERE id = $1", [requestId]);
  const row = rows[0];
  if (!row) return null;
  if (Number(row.ward_id) !== wardId || Number(row.actor_user_id) !== user.id) throw new RpcError("Invalid requestId");
  return String(row.id);
}

// เพิ่มแถวประวัติ (source='web') — ผู้กระทำมาจาก session เสมอ · id = requestId ถ้ามี ไม่งั้นสุ่ม
export async function insertAuditRow(
  tx: Queryable,
  e: { wardId: number; occurredAt: string; user: SessionUser; eventTypes: string[]; changes: unknown[]; snapshot: Snapshot; id?: string },
): Promise<string> {
  const id = e.id ?? randomUUID();
  const entries: Array<[string, unknown]> = [
    ["id", id], ["ward_id", e.wardId], ["occurred_at", e.occurredAt],
    ["actor_username", e.user.username], ["actor_name", e.user.fullName || e.user.username], ["actor_user_id", e.user.id],
    ["event_types", e.eventTypes], ["changes", JSON.stringify(e.changes)],
    ["schema_version", AUDIT_SCHEMA_VERSION], ["is_legacy", false], ["source", "web"],
    ...snapshotEntries(e.snapshot),
  ];
  const marks = entries.map(([c], i) => (c === "changes" ? `$${i + 1}::jsonb` : `$${i + 1}`));
  await tx.query(`INSERT INTO audit_log (${entries.map(([c]) => c).join(", ")}) VALUES (${marks.join(", ")})`, entries.map(([, v]) => v));
  return id;
}
