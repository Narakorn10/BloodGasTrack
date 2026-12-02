import type { Db, Queryable } from "../db";
import type { SessionUser } from "../auth";
import { assertWardAccess, isTechnician } from "../access";
import { RpcError } from "../errors";
import { recordColumns, toRecord } from "../mapping";
import { buildAuditChanges, buildEventTypes, findDuplicateRequest, insertAuditRow, parseRequestId } from "../audit";
import { DEFAULT_WASTE, snapshotEntries, type Snapshot } from "../snapshot";
import { findWard, getWardsForUser } from "./wards";
import { getLogsForUser } from "./logs";

const NO_VIEW = "Technician users cannot view reagent records";

export async function readLastRecord(q: Queryable, ward: string) {
  const w = await findWard(q, ward);
  if (!w) return { success: true as const, record: null };
  const { rows } = await q.query(`SELECT ${recordColumns("rs", "updated_at")} FROM reagent_status rs WHERE rs.ward_id = $1`, [w.id]);
  return { success: true as const, record: rows[0] ? toRecord(rows[0], w.name) : null };
}

// Code.js:465
export async function getLastRecordForUser(q: Queryable, user: SessionUser, ward: unknown) {
  if (isTechnician(user)) throw new RpcError(NO_VIEW);
  return readLastRecord(q, assertWardAccess(user, ward));
}

// Code.js:209
export async function getWardDataBatchForUser(q: Queryable, user: SessionUser, ward: unknown) {
  if (isTechnician(user)) throw new RpcError(NO_VIEW);
  const name = assertWardAccess(user, ward);
  const last = await readLastRecord(q, name);
  const logs = (await getLogsForUser(q, user, { ward: name, limit: 20 })) as { logs: unknown[] };
  const wards = getWardsForUser(user);
  return { success: true, record: last.record, logs: logs.logs, wards: wards.wards };
}

// ตามแบบ Code.js:parseAnyNum_ แต่ค่าที่ส่งมาคือเปอร์เซ็นต์ตรง ๆ (1 = 1%, 0.5 = 0.5%) ไม่คูณ 100 เหมือน Code.js
export function parseAnyNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" && typeof v !== "number") return null;
  const n = typeof v === "string" ? parseFloat(v.replace(/,/g, ".").replace(/[^0-9.-]/g, "").trim()) : Number(v);
  if (isNaN(n)) return null;
  return n;
}

type R = Record<string, unknown>;

// % ต้องอยู่ 0–100 (ฐานเก็บ 2 ตำแหน่ง จึงปัดก่อนเทียบกับค่าเดิมเพื่อไม่ให้เกิด "การเปลี่ยนแปลง" ลวง)
function readPercent(field: "reagent" | "wash" | "qc", raw: unknown): number | null {
  const n = parseAnyNum(raw);
  if (n === null) return null;
  if (!(n >= 0 && n <= 100)) throw new RpcError(`Invalid ${field} percentage`);
  return Math.round(n * 100) / 100;
}

// วันหมดอายุ: รับ yyyy-mm-dd (หรือ ISO ที่ขึ้นต้นแบบนั้น) ที่เป็นวันจริง เก็บเฉพาะวัน; ว่าง = ไม่ส่ง
function readDate(field: string, raw: unknown): string {
  if (!raw) return "";
  const m = typeof raw === "string" ? /^(\d{4})-(\d{2})-(\d{2})/.exec(raw) : null;
  if (m) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]) return m[0];
  }
  throw new RpcError(`Invalid ${field} date`);
}

const str = (v: unknown) => String(v ?? "");

// Code.js:678 — บันทึกสถานะล่าสุด + ประวัติใน transaction เดียว
export async function saveRecordForUser(db: Db, user: SessionUser, rawData: unknown) {
  if (isTechnician(user)) throw new RpcError("Technician users can only submit service reports");
  const data: R = rawData && typeof rawData === "object" ? (rawData as R) : {};
  const wardName = assertWardAccess(user, data.ward);
  // Apps Script สร้างแถวให้หอชื่ออะไรก็ได้ ระบบใหม่บังคับว่าหอต้องมีอยู่ในตาราง wards
  const ward = await findWard(db, wardName);
  if (!ward) throw new RpcError("Forbidden ward");

  const reagent = readPercent("reagent", data.reagent);
  const wash = readPercent("wash", data.wash);
  const qc = readPercent("qc", data.qc);
  const reagentExpiry = readDate("reagentExpiry", data.reagentExpiry);
  const washExpiry = readDate("washExpiry", data.washExpiry);
  const qcExpiry = readDate("qcExpiry", data.qcExpiry);
  const waste = str(data.waste || DEFAULT_WASTE);
  if (waste !== DEFAULT_WASTE && waste !== "ทิ้ง Waste") throw new RpcError("Invalid waste value");
  const requestId = parseRequestId(data.requestId);

  return db.transaction(async (tx) => {
    // ล็อกต่อหอ: ใช้ advisory lock เพราะบันทึกครั้งแรกยังไม่มีแถวให้ FOR UPDATE ล็อก
    await tx.query("SELECT pg_advisory_xact_lock(1001, $1::int)", [ward.id]);
    // กดซ้ำ/ส่งซ้ำด้วย requestId เดิม: ตอบสำเร็จด้วย logId เดิมโดยไม่เขียนอะไร (ตรวจหลังได้ล็อก จึงคำขอที่มาพร้อมกันก็เห็นแถวของกันและกัน)
    if (requestId) {
      const existing = await findDuplicateRequest(tx, requestId, ward.id, user);
      if (existing) return { success: true, message: "บันทึกสำเร็จ", logId: existing };
    }
    const before = ((await readLastRecord(tx, ward.name)).record ?? {}) as R & Partial<ReturnType<typeof toRecord>>;

    // เวลาบันทึกเอาหลังได้ล็อก และต้องมากกว่าสถานะเดิมเสมอ เพื่อให้ลำดับ log ตรงกับลำดับที่บันทึกจริง
    let nowMs = Date.now();
    const prevMs = before.timestamp ? Date.parse(before.timestamp) : NaN;
    if (!isNaN(prevMs) && nowMs <= prevMs) nowMs = prevMs + 1;
    const timestamp = new Date(nowMs).toISOString();

    const visit = !!data.serviceVisit;
    const flag = (key: string, old: boolean | undefined) => (key in data ? !!data[key] : !!old);
    const merged: Snapshot = {
      worker: user.fullName || user.username,
      reagent: reagent ?? before.reagent ?? null,
      wash: wash ?? before.wash ?? null,
      qc: qc ?? before.qc ?? null,
      reagentExpiry: reagentExpiry || before.reagentExpiry || "",
      reagentLot: str(data.reagentLot || before.reagentLot),
      reagentChangedAt: data.reagentPackChanged ? timestamp : before.reagentChangedAt || "",
      washExpiry: washExpiry || before.washExpiry || "",
      washLot: str(data.washLot || before.washLot),
      washChangedAt: data.washPackChanged ? timestamp : before.washChangedAt || "",
      qcExpiry: qcExpiry || before.qcExpiry || "",
      qcLot: str(data.qcLot || before.qcLot),
      qcChangedAt: data.qcPackChanged ? timestamp : before.qcChangedAt || "",
      serviceVisit: visit,
      serviceCompany: visit ? str(data.serviceCompany).trim() : "",
      serviceTechnician: visit ? str(data.serviceTechnician).trim() : "",
      serviceWork: visit ? str(data.serviceWork).trim() : "",
      servicePmPerformed: visit && !!data.servicePmPerformed,
      serviceReagentChanged: flag("serviceReagentChanged", before.serviceReagentChanged),
      serviceWashChanged: flag("serviceWashChanged", before.serviceWashChanged),
      serviceQcChanged: flag("serviceQcChanged", before.serviceQcChanged),
      comment: str(data.comment).trim(),
      deprotein: !!data.deprotein,
      condition: !!data.condition,
      waste,
    };

    const entries: Array<[string, unknown]> = [
      ["ward_id", ward.id], ["updated_at", timestamp], ["updated_by_user_id", user.id], ...snapshotEntries(merged),
    ];
    const cols = entries.map(([c]) => c);
    await tx.query(
      `INSERT INTO reagent_status (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})
       ON CONFLICT (ward_id) DO UPDATE SET ${cols.filter((c) => c !== "ward_id").map((c) => `${c} = EXCLUDED.${c}`).join(", ")}`,
      entries.map(([, v]) => v),
    );

    const logId = await insertAuditRow(tx, {
      wardId: ward.id, occurredAt: timestamp, user, snapshot: merged, id: requestId ?? undefined,
      eventTypes: buildEventTypes(before, merged, data),
      changes: buildAuditChanges(before, merged, data),
    });
    return { success: true, message: "บันทึกสำเร็จ", logId };
  });
}
