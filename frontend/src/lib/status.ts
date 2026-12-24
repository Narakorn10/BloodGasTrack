// เกณฑ์สถานะน้ำยา (เจ้าของยืนยัน 2026-11-29): ใกล้หมด < 30% · ต้องเปลี่ยน < 10% หรือหมดอายุภายในจำนวนวันที่ตั้ง (ค่าเริ่มต้น lib/expiryWarn.ts)
import { bangkokDay } from "./format";

export type StatusLevel = "ok" | "low" | "replace" | "unknown";
export interface ReagentStatus {
  level: StatusLevel;
  label: string;
  /** เหตุผลเพิ่มเติม เช่น "หมดอายุใน 3 วัน" (ว่างเมื่อปกติ) */
  reason: string;
}

export const LOW_BELOW = 30;
export const REPLACE_BELOW = 10;

const DAY_MS = 86_400_000;

/** จำนวนวันจากวันนี้ (เวลาไทย) ถึงวันหมดอายุ yyyy-mm-dd; ลบ = หมดอายุแล้ว */
export function daysUntil(expiry: string, now: Date): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(expiry);
  if (!m) return null;
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bangkokDay(now));
  if (!t) return null;
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(+t[1], +t[2] - 1, +t[3])) / DAY_MS);
}

const LABEL: Record<StatusLevel, string> = { ok: "ปกติ", low: "ใกล้หมด", replace: "ต้องเปลี่ยน", unknown: "ไม่มีข้อมูล" };
const RANK: Record<StatusLevel, number> = { unknown: 0, ok: 1, low: 2, replace: 3 };

export function reagentStatus(percent: number | null, expiry: string, now: Date = new Date(), warnDays = 7): ReagentStatus {
  if (percent === null) return { level: "unknown", label: LABEL.unknown, reason: "" };

  let level: StatusLevel = "ok";
  let reason = "";
  const raise = (to: StatusLevel, why: string) => {
    if (RANK[to] > RANK[level]) {
      level = to;
      reason = why;
    }
  };

  if (percent < REPLACE_BELOW) raise("replace", `เหลือน้อยกว่า ${REPLACE_BELOW}%`);
  else if (percent < LOW_BELOW) raise("low", `เหลือน้อยกว่า ${LOW_BELOW}%`);

  const days = daysUntil(expiry, now);
  if (days !== null && days <= warnDays) {
    raise("replace", days < 0 ? "หมดอายุแล้ว" : days === 0 ? "หมดอายุวันนี้" : `หมดอายุใน ${days} วัน`);
  }
  return { level, label: LABEL[level], reason };
}
