import { formatChangeValue, EVENT_LABEL, fieldLabel } from "./logLabels";
import { formatDateTime } from "./format";
import type { AuditLogEntry } from "./types";

/** กัน CSV injection: เซลล์ที่ขึ้นต้นด้วย = + - @ หรือ tab/CR ถูก Excel ตีเป็นสูตร จึงนำหน้าด้วย ' */
function cell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

const HEADER = [
  "เวลา", "หอ", "ผู้บันทึก", "ชนิดเหตุการณ์",
  "Reagent (%)", "Reagent หมดอายุ", "Reagent Lot",
  "Wash (%)", "Wash หมดอายุ", "Wash Lot",
  "QC (%)", "QC หมดอายุ", "QC Lot",
  "สิ่งที่เปลี่ยน", "หมายเหตุ",
];

export function logRow(l: AuditLogEntry): string[] {
  return [
    formatDateTime(l.timestamp),
    l.ward,
    l.actor.name || l.worker,
    l.eventTypes.map((t) => EVENT_LABEL[t] ?? t).join(" / "),
    l.reagent === null ? "" : String(l.reagent), l.reagentExpiry, l.reagentLot,
    l.wash === null ? "" : String(l.wash), l.washExpiry, l.washLot,
    l.qc === null ? "" : String(l.qc), l.qcExpiry, l.qcLot,
    l.changes.map((c) => `${fieldLabel(c.field)}: ${formatChangeValue(c.before)} → ${formatChangeValue(c.after)}`).join("; "),
    l.comment,
  ];
}

/** CSV พร้อม BOM เพื่อให้ Excel อ่านภาษาไทยถูก */
export function logsToCsv(logs: AuditLogEntry[]): string {
  const lines = [HEADER, ...logs.map(logRow)].map((r) => r.map(cell).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}

export function csvFileName(ward: string, now = new Date()): string {
  const safe = ward.replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 40) || "ward";
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(now);
  return `bloodgastrack-log_${safe}_${d}.csv`;
}

export function downloadCsv(csv: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
