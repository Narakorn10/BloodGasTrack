import type { RecordObj } from "./mapping";

// ค่าชุดเดียวกันที่เก็บทั้งใน reagent_status (สถานะล่าสุด) และ audit_log (ประวัติ)
export type Snapshot = Omit<RecordObj, "timestamp" | "ward">;

export const DEFAULT_WASTE = "ไม่ได้ทิ้ง Waste";

export function emptySnapshot(worker: string): Snapshot {
  return {
    worker, reagent: null, reagentExpiry: "", reagentLot: "", reagentChangedAt: "",
    wash: null, washExpiry: "", washLot: "", washChangedAt: "", qc: null, qcExpiry: "", qcLot: "", qcChangedAt: "",
    serviceVisit: false, serviceCompany: "", serviceTechnician: "", serviceWork: "", servicePmPerformed: false,
    serviceReagentChanged: false, serviceWashChanged: false, serviceQcChanged: false,
    comment: "", deprotein: false, condition: false, waste: DEFAULT_WASTE,
  };
}

const orNull = (v: string) => (v === "" ? null : v);

// (ชื่อคอลัมน์, ค่า) ของตารางทั้งสอง — ค่าว่างของวันที่/เวลาเก็บเป็น NULL
export function snapshotEntries(s: Snapshot): Array<[string, unknown]> {
  return [
    ["worker", s.worker],
    ["reagent_pct", s.reagent], ["reagent_expiry", orNull(s.reagentExpiry)], ["reagent_lot", s.reagentLot], ["reagent_changed_at", orNull(s.reagentChangedAt)],
    ["wash_pct", s.wash], ["wash_expiry", orNull(s.washExpiry)], ["wash_lot", s.washLot], ["wash_changed_at", orNull(s.washChangedAt)],
    ["qc_pct", s.qc], ["qc_expiry", orNull(s.qcExpiry)], ["qc_lot", s.qcLot], ["qc_changed_at", orNull(s.qcChangedAt)],
    ["service_visit", s.serviceVisit], ["service_company", s.serviceCompany], ["service_technician", s.serviceTechnician],
    ["service_work", s.serviceWork], ["service_pm_performed", s.servicePmPerformed],
    ["service_reagent_changed", s.serviceReagentChanged], ["service_wash_changed", s.serviceWashChanged], ["service_qc_changed", s.serviceQcChanged],
    ["comment", s.comment], ["deprotein", s.deprotein], ["condition", s.condition], ["waste", s.waste],
  ];
}
