import type { Db } from "../db";
import type { SessionUser } from "../auth";
import { assertWardAccess, isTechnician } from "../access";
import { insertAuditRow } from "../audit";
import { RpcError } from "../errors";
import { emptySnapshot } from "../snapshot";
import { findWard } from "./wards";

type R = Record<string, unknown>;

// Code.js:612 — technician เท่านั้น; ชื่อ/บริษัทมาจาก session ไม่ใช่จาก body; ไม่แตะสถานะล่าสุด
export async function saveServiceReportForUser(db: Db, user: SessionUser, rawData: unknown) {
  if (!isTechnician(user)) throw new RpcError("Only technician users can submit service reports");
  const data: R = rawData && typeof rawData === "object" ? (rawData as R) : {};
  const wardName = assertWardAccess(user, data.ward);
  const work = String(data.serviceWork ?? "").trim();
  if (!work) throw new RpcError("Service work is required");
  const ward = await findWard(db, wardName);
  if (!ward) throw new RpcError("Forbidden ward");

  const name = user.fullName || user.username;
  const snapshot = {
    ...emptySnapshot(name),
    comment: String(data.comment ?? "").trim(),
    serviceVisit: true,
    serviceCompany: String(user.company ?? "").trim(),
    serviceTechnician: name.trim(),
    serviceWork: work,
    servicePmPerformed: !!data.servicePmPerformed,
    serviceReagentChanged: !!data.serviceReagentChanged,
    serviceWashChanged: !!data.serviceWashChanged,
    serviceQcChanged: !!data.serviceQcChanged,
  };
  const fields = ["serviceCompany", "serviceTechnician", "serviceWork", "servicePmPerformed", "serviceReagentChanged", "serviceWashChanged", "serviceQcChanged"] as const;
  const changes: Array<{ field: string; before: unknown; after: unknown }> = fields.map((field) => ({ field, before: "", after: snapshot[field] }));
  if (snapshot.comment) changes.push({ field: "comment", before: "", after: snapshot.comment });

  const logId = await db.transaction((tx) =>
    insertAuditRow(tx, {
      wardId: ward.id, occurredAt: new Date().toISOString(), user, snapshot, changes,
      eventTypes: snapshot.comment ? ["service_visit", "comment"] : ["service_visit"],
    }),
  );
  return { success: true, message: "บันทึกรายงานงานช่างสำเร็จ", logId };
}
