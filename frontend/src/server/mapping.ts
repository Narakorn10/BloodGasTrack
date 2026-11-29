// แปลงแถวในฐานข้อมูลเป็นรูปแบบที่ toObj_/toLogObj_ ใน Code.js:299-349 ส่งออก
// ให้ Postgres จัดรูปเอง (เวลาเป็น ISO UTC, วันที่ yyyy-mm-dd, % เป็นตัวเลข) จึงได้ผลเหมือนกันทั้ง pg และ PGlite

const iso = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const day = (col: string) => `to_char(${col}, 'YYYY-MM-DD')`;

// คอลัมน์ที่ใช้ร่วมกันของ reagent_status และ audit_log; tsCol = คอลัมน์เวลาของตารางนั้น
export function recordColumns(t: string, tsCol: "updated_at" | "occurred_at"): string {
  return [
    `${iso(`${t}.${tsCol}`)} AS ts`,
    `${t}.worker AS worker`,
    ...(["reagent", "wash", "qc"] as const).flatMap((k) => [
      `${t}.${k}_pct::float8 AS ${k}`,
      `${day(`${t}.${k}_expiry`)} AS ${k}_expiry`,
      `${t}.${k}_lot AS ${k}_lot`,
      `${iso(`${t}.${k}_changed_at`)} AS ${k}_changed_at`,
    ]),
    `${t}.service_visit, ${t}.service_company, ${t}.service_technician, ${t}.service_work, ${t}.service_pm_performed`,
    `${t}.service_reagent_changed, ${t}.service_wash_changed, ${t}.service_qc_changed`,
    `${t}.comment, ${t}.deprotein, ${t}.condition, ${t}.waste`,
  ].join(", ");
}

type Row = Record<string, unknown>;
const text = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export type RecordObj = ReturnType<typeof toRecord>;

export function toRecord(r: Row, wardName: string) {
  return {
    timestamp: text(r.ts),
    ward: wardName,
    worker: text(r.worker),
    reagent: num(r.reagent),
    reagentExpiry: text(r.reagent_expiry),
    reagentLot: text(r.reagent_lot),
    reagentChangedAt: text(r.reagent_changed_at),
    wash: num(r.wash),
    washExpiry: text(r.wash_expiry),
    washLot: text(r.wash_lot),
    washChangedAt: text(r.wash_changed_at),
    qc: num(r.qc),
    qcExpiry: text(r.qc_expiry),
    qcLot: text(r.qc_lot),
    qcChangedAt: text(r.qc_changed_at),
    serviceVisit: r.service_visit === true,
    serviceCompany: text(r.service_company),
    serviceTechnician: text(r.service_technician),
    serviceWork: text(r.service_work),
    servicePmPerformed: r.service_pm_performed === true,
    serviceReagentChanged: r.service_reagent_changed === true,
    serviceWashChanged: r.service_wash_changed === true,
    serviceQcChanged: r.service_qc_changed === true,
    comment: text(r.comment),
    deprotein: r.deprotein === true,
    condition: r.condition === true,
    waste: text(r.waste),
  };
}

export function toLogRecord(r: Row, wardName: string) {
  const record = toRecord(r, wardName);
  const schemaVersion = Number(r.schema_version) || 0;
  return {
    ...record,
    id: text(r.id),
    actor: { username: text(r.actor_username), name: text(r.actor_name) || record.worker },
    eventTypes: Array.isArray(r.event_types) ? r.event_types.map(String) : [],
    changes: Array.isArray(r.changes) ? r.changes : [],
    isLegacy: schemaVersion < 2,
    schemaVersion,
  };
}
