import { READING_LABEL } from "./draft";
import { prettyValue } from "./format";
import type { LogEventType } from "./types";

export const EVENT_LABEL: Record<LogEventType, string> = {
  status_update: "อัปเดตสถานะ",
  pack_change: "เปลี่ยนแพ็ก",
  maintenance: "บำรุงรักษา",
  service_visit: "ช่างเข้าบริการ",
  waste: "ทิ้ง Waste",
  comment: "หมายเหตุ",
};
export const EVENT_TYPES = Object.keys(EVENT_LABEL) as LogEventType[];

const FIELD_LABEL: Record<string, string> = {
  ...READING_LABEL,
  reagentChangedAt: "เปลี่ยนแพ็ก Reagent",
  washChangedAt: "เปลี่ยนแพ็ก Wash",
  qcChangedAt: "เปลี่ยนแพ็ก QC",
  deprotein: "Deprotein",
  condition: "Conditioning",
  waste: "Waste",
  comment: "หมายเหตุ",
  serviceCompany: "บริษัทช่าง",
  serviceTechnician: "ช่าง",
  serviceWork: "งานที่ทำ",
  servicePmPerformed: "PM",
  serviceReagentChanged: "ช่างเปลี่ยน Reagent",
  serviceWashChanged: "ช่างเปลี่ยน Wash",
  serviceQcChanged: "ช่างเปลี่ยน QC",
  serviceVisit: "ช่างเข้าบริการ",
};

export const fieldLabel = (field: string) => FIELD_LABEL[field] ?? field;

/** ค่าในประวัติ → ข้อความอ่านง่าย (ค่าจริงเท็จเป็น ใช่/ไม่, ว่างเป็น —) */
export function formatChangeValue(v: unknown): string {
  if (v === true) return "ใช่";
  if (v === false) return "ไม่";
  if (v === null || v === undefined || v === "") return "—";
  return prettyValue(String(v));
}
