// แปลงข้อความดิบจาก OCR เป็นค่าที่ใช้เติมร่าง พร้อมตัดสินว่า "มั่นใจ" หรือไม่
// ไม่แก้ตัวอักษรให้เอง (เช่น l→1) และไม่ log ค่าที่อ่านได้
import type { ReadingKey } from "../draft";
import type { BloodGasRecord } from "../types";
import type { CellKey } from "./layout";

export type { CellKey } from "./layout";

/** ผลดิบจาก OCR ของช่องเดียว (confidence 0–100 ตาม Tesseract) */
export interface CellRead { key: CellKey; text: string; confidence: number }

export type UnconfidentReason = "low_confidence" | "invalid" | "out_of_range" | "jump" | "unread";

/** มั่นใจ = มีค่าแน่นอน; ไม่มั่นใจ = มีเหตุผลเสมอ (ค่าอาจยังเก็บไว้ให้คนตรวจได้ เช่น low_confidence/jump) */
export type FieldReading =
  | { value: string | number; confident: true; reason?: undefined }
  | { value: string | number | null; confident: false; reason: UnconfidentReason };

/** เกณฑ์เริ่มต้น (ปรับหลังวัดผลในงาน O4) */
export const MIN_CONFIDENCE = 80;
export const MAX_PERCENT_RISE = 5;
export const EXPIRY_PAST_DAYS = 7;
export const EXPIRY_FUTURE_DAYS = 120;

const fail = (reason: UnconfidentReason, value: string | number | null = null): FieldReading => ({ value, confident: false, reason });
const accept = (value: string | number, confidence: number): FieldReading =>
  confidence >= MIN_CONFIDENCE ? { value, confident: true } : fail("low_confidence", value);

export function parsePercentCell(r: CellRead): FieldReading {
  const text = r.text.trim();
  if (!/^\d+$/.test(text)) return fail("unread");
  const n = Number(text);
  if (n > 100) return fail("out_of_range");
  return accept(n, r.confidence);
}

const DAY_MS = 86_400_000;
const dayNumber = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / DAY_MS;
const isRealDate = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const pad = (n: number) => String(n).padStart(2, "0");

/** จุด = dd.mm, ทับ = mm/dd; ไม่มีปี → ปีที่ทำให้วันอยู่ในช่วง วันนี้−7 ถึง +120 วัน (today = yyyy-mm-dd เวลาไทย) */
export function parseExpiryCell(r: CellRead, today: string): FieldReading {
  const text = r.text.trim();
  if (text === "") return fail("unread");
  const m = /^(\d{1,2})([./])(\d{1,2})$/.exec(text);
  if (!m) return fail("invalid");
  const [first, second] = [Number(m[1]), Number(m[3])];
  const [day, month] = m[2] === "." ? [first, second] : [second, first];

  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  if (!t) throw new Error("today must be yyyy-mm-dd");
  const [ty, tm, td] = [Number(t[1]), Number(t[2]), Number(t[3])];
  const todayN = dayNumber(ty, tm, td);

  const years = [ty - 1, ty, ty + 1].filter((y) => isRealDate(y, month, day));
  if (years.length === 0) return fail("invalid");
  const year = years.find((y) => {
    const diff = dayNumber(y, month, day) - todayN;
    return diff >= -EXPIRY_PAST_DAYS && diff <= EXPIRY_FUTURE_DAYS;
  });
  if (year === undefined) return fail("out_of_range");
  return accept(`${year}-${pad(month)}-${pad(day)}`, r.confidence);
}

const PERCENT_CELLS: Partial<Record<CellKey, "wash" | "reagent" | "qc">> = { washPct: "wash", reagentPct: "reagent", qcPct: "qc" };
const EXPIRY_CELLS: Partial<Record<CellKey, "washExpiry" | "reagentExpiry" | "qcExpiry">> = { washDate: "washExpiry", reagentDate: "reagentExpiry", qcDate: "qcExpiry" };

export interface ReadingContext {
  today: string;
  previous: BloodGasRecord | null;
  packChanged: { reagent: boolean; wash: boolean; qc: boolean };
}

/** แปลงทุกช่องเป็นค่าของร่าง; wastePct และช่อง Time อ่านแล้วทิ้ง (ไม่อยู่ในผลลัพธ์) — เรียกซ้ำได้เมื่อผู้ใช้ติ๊ก "เปลี่ยนแพ็ก" */
export function toReadings(cells: CellRead[], ctx: ReadingContext): Partial<Record<ReadingKey, FieldReading>> {
  const out: Partial<Record<ReadingKey, FieldReading>> = {};
  for (const cell of cells) {
    const pctKey = PERCENT_CELLS[cell.key];
    const expiryKey = EXPIRY_CELLS[cell.key];
    if (pctKey) out[pctKey] = checkJump(parsePercentCell(cell), ctx.previous?.[pctKey], ctx.packChanged[pctKey]);
    else if (expiryKey) out[expiryKey] = parseExpiryCell(cell, ctx.today);
  }
  return out;
}

function checkJump(reading: FieldReading, previous: number | undefined, packChanged: boolean): FieldReading {
  if (!reading.confident || packChanged || typeof previous !== "number" || typeof reading.value !== "number") return reading;
  return reading.value - previous > MAX_PERCENT_RISE ? fail("jump", reading.value) : reading;
}
