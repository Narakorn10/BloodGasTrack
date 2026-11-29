import { randomUUID } from "node:crypto";
import type { Queryable } from "./db";
import type { SessionUser } from "./auth";
import { snapshotEntries, type Snapshot } from "./snapshot";

export const AUDIT_SCHEMA_VERSION = 2;
const WASTE_YES_TH = "ทิ้ง Waste";

type R = Record<string, unknown>;
const blank = (v: unknown) => v === null || v === undefined || v === "";

// ย้ายจาก Code.js:803-862 แบบตรงตัว (audit.test.ts เทียบกับ Code.js ตัวจริง)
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

// เพิ่มแถวประวัติ (source='web') — ผู้กระทำมาจาก session เสมอ
export async function insertAuditRow(
  tx: Queryable,
  e: { wardId: number; occurredAt: string; user: SessionUser; eventTypes: string[]; changes: unknown[]; snapshot: Snapshot },
): Promise<string> {
  const id = randomUUID();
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
