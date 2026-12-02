// ร่างข้อมูลที่ผู้ใช้กำลังกรอก แยกจากหน้าจอ: ระยะ 2 ให้ OCR เติมค่าลงร่างเดียวกัน (applyReadings)
// แล้วผ่านหน้ายืนยันเดียวกัน; ทุกช่องบอกที่มาของค่า (manual / previous / ocr)
import type { BloodGasRecord } from "./types";
import { bangkokDay } from "./format";
import type { FieldReading } from "./ocr/parse";
import { DRAFT_PREFIX, getSession } from "./session";

export type FieldSource = "manual" | "previous" | "ocr";

/** value ว่างได้สองแบบ: null (ยังไม่มีค่า) หรือ "" (ผู้ใช้ลบ) — ทั้งคู่แปลว่า "ใช้ค่าเดิมของเซิร์ฟเวอร์" */
export interface DraftField<T> {
  value: T | null;
  source: FieldSource;
  needsReview: boolean;
  /** ระบบอ่านช่องนี้จากรูปแล้วไม่ได้ค่า: ยังเป็นค่าเดิมของครั้งก่อน ต้องให้คนยืนยันหรือกรอกใหม่ก่อนบันทึก */
  unread?: boolean;
}

/** ช่อง % เก็บข้อความที่พิมพ์ไว้ตามจริง (เช่น "85%") จนกว่าจะส่ง */
export type PercentField = DraftField<number | string>;
export type TextField = DraftField<string>;

export const READING_KEYS = ["reagent", "reagentExpiry", "reagentLot", "wash", "washExpiry", "washLot", "qc", "qcExpiry", "qcLot"] as const;
export type ReadingKey = (typeof READING_KEYS)[number];
export const PERCENT_KEYS = ["reagent", "wash", "qc"] as const;
type PercentKey = (typeof PERCENT_KEYS)[number];
const isPercentKey = (k: ReadingKey): k is PercentKey => (PERCENT_KEYS as readonly string[]).includes(k);

export type Waste = "ทิ้ง Waste" | "ไม่ได้ทิ้ง Waste";
export const DEFAULT_WASTE: Waste = "ไม่ได้ทิ้ง Waste";

export interface RecordDraft {
  ward: string;
  reagent: PercentField; reagentExpiry: TextField; reagentLot: TextField; reagentPackChanged: boolean;
  wash: PercentField; washExpiry: TextField; washLot: TextField; washPackChanged: boolean;
  qc: PercentField; qcExpiry: TextField; qcLot: TextField; qcPackChanged: boolean;
  deprotein: boolean;
  condition: boolean;
  waste: Waste;
  comment: string;
  requestId: string;
  /** เคยส่งด้วย requestId นี้แล้ว (ผลอาจไม่ชัดเจน เช่น timeout); แก้ค่าหลังจากนี้ต้องใช้ requestId ใหม่ */
  sent?: boolean;
}

const field = <T,>(value: T | null, source: FieldSource): DraftField<T> => ({ value, source, needsReview: false });
const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

export function draftFromLastRecord(ward: string, last: BloodGasRecord | null): RecordDraft {
  const src: FieldSource = last ? "previous" : "manual";
  const pct = (v: number | null | undefined): PercentField => field(last && typeof v === "number" ? v : null, src);
  const txt = (v: string | undefined): TextField => field(last && v ? v : null, src);
  return {
    ward,
    reagent: pct(last?.reagent), reagentExpiry: txt(last?.reagentExpiry), reagentLot: txt(last?.reagentLot), reagentPackChanged: false,
    wash: pct(last?.wash), washExpiry: txt(last?.washExpiry), washLot: txt(last?.washLot), washPackChanged: false,
    qc: pct(last?.qc), qcExpiry: txt(last?.qcExpiry), qcLot: txt(last?.qcLot), qcPackChanged: false,
    deprotein: false,
    condition: false,
    waste: DEFAULT_WASTE,
    comment: "",
    requestId: crypto.randomUUID(),
  };
}

/** แก้ร่างหลังเคยส่งแล้ว = คำขอใหม่: หมุน requestId และล้างเครื่องหมายส่งแล้ว (เซิร์ฟเวอร์ถือ requestId เดิม = คำขอเดิมแม้ค่าต่าง) */
function touch(d: RecordDraft): RecordDraft {
  return d.sent ? { ...d, sent: false, requestId: crypto.randomUUID() } : d;
}

/** ทำเครื่องหมายว่ากำลังส่งด้วย requestId นี้ (ลองซ้ำโดยไม่แก้ค่า ใช้ id เดิม = ไม่บันทึกซ้ำ) */
export function markDraftSent(d: RecordDraft): RecordDraft {
  return { ...d, sent: true };
}

/** แก้ช่องที่ไม่ใช่ช่องอ่านค่า (ธง, Waste, หมายเหตุ) พร้อมกฎหมุน requestId */
export function editDraft(d: RecordDraft, patch: Partial<Pick<RecordDraft, "reagentPackChanged" | "washPackChanged" | "qcPackChanged" | "deprotein" | "condition" | "waste" | "comment">>): RecordDraft {
  return { ...touch(d), ...patch };
}

function withField(d: RecordDraft, key: ReadingKey, value: string | number, source: FieldSource): RecordDraft {
  return { ...touch(d), [key]: { value, source, needsReview: source === "ocr" } };
}

/** ระยะ 2: เติมค่าที่อ่านได้ลงร่าง; ช่องที่ไม่ได้ค่า (null/undefined/ว่าง) คงเดิม; ocr → needsReview เฉพาะช่องที่ได้ค่า */
export function applyReadings(d: RecordDraft, readings: Partial<Record<ReadingKey, unknown>>, source: FieldSource): RecordDraft {
  let next = d;
  for (const key of READING_KEYS) {
    const v = readings[key];
    if (isEmpty(v)) continue;
    next = withField(next, key, typeof v === "number" ? v : String(v), source);
  }
  return next;
}

/**
 * ระยะ 2 (หน้าจอถ่ายรูป): เติมค่าที่อ่านจากรูปพร้อมความมั่นใจต่อช่อง
 * - มั่นใจ → needsReview:false (ป้าย "อ่านจากรูป"; การกดยืนยันในหน้ายืนยันนับเป็นการตรวจ)
 * - ไม่มั่นใจแต่มีค่า → needsReview:true (บังคับติ๊ก "ตรวจแล้ว")
 * - ไม่มีค่า (อ่านไม่ได้) → ไม่แตะช่อง (ผู้เรียกแสดงข้อความ "อ่านไม่ได้ กรุณากรอกเอง")
 * onlyOcrSourced: คำนวณใหม่ (เช่น ผู้ใช้ติ๊ก "เปลี่ยนแพ็ก") เฉพาะช่องที่ยังเป็นค่าจากรูป — ช่องที่ผู้ใช้พิมพ์ทับแล้วไม่ถูกแตะ
 */
export function applyOcrReadings(d: RecordDraft, readings: Partial<Record<ReadingKey, FieldReading>>, opts: { onlyOcrSourced?: boolean } = {}): RecordDraft {
  let next = d;
  for (const key of READING_KEYS) {
    const r = readings[key];
    if (!r) continue;
    const cur = next[key];
    // ช่องที่ผู้ใช้พิมพ์เองแล้วไม่ถูกเขียนทับ (ช่อง manual ที่ยังว่างรับค่าได้)
    if (cur.source === "manual" && !isEmpty(cur.value)) continue;
    // คำนวณใหม่: เฉพาะช่องที่ยังเป็นผลจากรูป (ค่าที่อ่านได้ หรือช่องที่อ่านไม่ได้)
    if (opts.onlyOcrSourced && cur.source !== "ocr" && !cur.unread) continue;
    if (isEmpty(r.value)) {
      // อ่านไม่ได้ = คงค่าเดิมไว้ แต่ห้ามให้ผ่านเงียบ: บังคับตรวจในหน้ายืนยัน
      next = { ...touch(next), [key]: { ...cur, needsReview: true, unread: true } };
      continue;
    }
    next = { ...touch(next), [key]: { value: typeof r.value === "number" ? r.value : String(r.value), source: "ocr", needsReview: !r.confident } };
  }
  return next;
}

/** ผู้ใช้พิมพ์เอง: source เป็น manual และถือว่าคนตรวจแล้ว (needsReview:false) */
export function setDraftField(d: RecordDraft, key: ReadingKey, value: string | number): RecordDraft {
  return withField(d, key, value, "manual");
}

// ---------- ตรวจค่า ----------

export type ParsedPercent = { ok: true; value: number } | { ok: false; error: string };

const PERCENT_FORMAT = "กรุณาใส่ตัวเลข เช่น 85";
const PERCENT_RANGE = "ต้องอยู่ระหว่าง 0–100";

/** "85%" → 85, "85,5" → 85.5 */
export function parsePercent(raw: number | string): ParsedPercent {
  const text = typeof raw === "number" ? String(raw) : raw.trim().replace(/\s*%$/, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return { ok: false, error: PERCENT_FORMAT };
  const n = Number(text);
  if (!(n >= 0 && n <= 100)) return { ok: false, error: PERCENT_RANGE };
  return { ok: true, value: n };
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
function isRealDate(s: string): boolean {
  const m = DATE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export const MAX_LOT_LENGTH = 100;

/** ข้อผิดเป็นภาษาไทยต่อช่อง (ช่องว่าง = ไม่ผิด เพราะแปลว่าใช้ค่าเดิม); มีข้อผิด = ห้ามส่ง */
export function validateDraft(d: RecordDraft): Partial<Record<ReadingKey, string>> {
  const errors: Partial<Record<ReadingKey, string>> = {};
  for (const key of READING_KEYS) {
    const v = d[key].value;
    if (isEmpty(v)) continue;
    if (isPercentKey(key)) {
      const p = parsePercent(v as number | string);
      if (!p.ok) errors[key] = p.error;
    } else if (key.endsWith("Expiry")) {
      if (!isRealDate(String(v).trim())) errors[key] = "วันที่ไม่ถูกต้อง";
    } else if (String(v).trim().length > MAX_LOT_LENGTH) {
      errors[key] = `ยาวเกินไป (ไม่เกิน ${MAX_LOT_LENGTH} ตัวอักษร)`;
    }
  }
  return errors;
}

/** คำเตือนที่ไม่บล็อกการบันทึก (วันหมดอายุที่ผ่านไปแล้ว) */
export function warnDraft(d: RecordDraft, now: Date = new Date()): Partial<Record<ReadingKey, string>> {
  const today = bangkokDay(now);
  const warnings: Partial<Record<ReadingKey, string>> = {};
  for (const key of ["reagentExpiry", "washExpiry", "qcExpiry"] as const) {
    const v = String(d[key].value ?? "").trim();
    if (isRealDate(v) && v < today) warnings[key] = "หมดอายุไปแล้ว";
  }
  return warnings;
}

// ---------- ส่งขึ้นเซิร์ฟเวอร์ ----------

/** รูปแบบที่ saveRecord รับ; ช่องว่างส่งเป็น "" ให้เซิร์ฟเวอร์ใช้ค่าเดิม; เรียกหลัง validateDraft ผ่านเท่านั้น */
export function draftToSavePayload(d: RecordDraft): Record<string, unknown> {
  const pct = (f: PercentField): number | "" => {
    if (isEmpty(f.value)) return "";
    const p = parsePercent(f.value as number | string);
    return p.ok ? p.value : "";
  };
  const txt = (f: TextField) => (isEmpty(f.value) ? "" : String(f.value).trim());
  return {
    ward: d.ward,
    reagent: pct(d.reagent), reagentExpiry: txt(d.reagentExpiry), reagentLot: txt(d.reagentLot), reagentPackChanged: d.reagentPackChanged,
    wash: pct(d.wash), washExpiry: txt(d.washExpiry), washLot: txt(d.washLot), washPackChanged: d.washPackChanged,
    qc: pct(d.qc), qcExpiry: txt(d.qcExpiry), qcLot: txt(d.qcLot), qcPackChanged: d.qcPackChanged,
    deprotein: d.deprotein,
    condition: d.condition,
    waste: d.waste,
    comment: d.comment.trim(),
    requestId: d.requestId,
  };
}

// ---------- หน้ายืนยัน: อะไรเปลี่ยนจากค่าล่าสุด ----------

export type ChangeKey = ReadingKey | "reagentPackChanged" | "washPackChanged" | "qcPackChanged" | "deprotein" | "condition" | "waste" | "comment";
export interface DraftChange {
  key: ChangeKey;
  label: string;
  before: string;
  after: string;
  needsReview: boolean;
}

export const READING_LABEL: Record<ReadingKey, string> = {
  reagent: "Reagent (%)", reagentExpiry: "Reagent วันหมดอายุ", reagentLot: "Reagent Lot",
  wash: "Wash (%)", washExpiry: "Wash วันหมดอายุ", washLot: "Wash Lot",
  qc: "QC (%)", qcExpiry: "QC วันหมดอายุ", qcLot: "QC Lot",
};
const FLAG_LABEL = {
  reagentPackChanged: "เปลี่ยนแพ็ก Reagent", washPackChanged: "เปลี่ยนแพ็ก Wash", qcPackChanged: "เปลี่ยนแพ็ก QC",
  deprotein: "Deprotein", condition: "Conditioning",
} as const;
const NONE = "—";
const YES = "ใช่";
const NO = "ไม่";
const round2 = (n: number) => Math.round(n * 100) / 100;

/** ค่าที่จะถูกบันทึกจริงของช่องนั้น: ช่องว่าง = ค่าเดิม (ตรงกับกฎของเซิร์ฟเวอร์) */
function effective(d: RecordDraft, last: BloodGasRecord | null, key: ReadingKey): string {
  const v = d[key].value;
  if (isEmpty(v)) {
    const old = last?.[key];
    return old === null || old === undefined || old === "" ? "" : String(old);
  }
  if (isPercentKey(key)) {
    const p = parsePercent(v as number | string);
    return String(p.ok ? round2(p.value) : String(v).trim());
  }
  return String(v).trim();
}

export function diffDraft(d: RecordDraft, last: BloodGasRecord | null): DraftChange[] {
  const changes: DraftChange[] = [];
  for (const key of READING_KEYS) {
    const before = last?.[key] === null || last?.[key] === undefined ? "" : String(last[key]);
    const after = effective(d, last, key);
    if (before !== after) changes.push({ key, label: READING_LABEL[key], before: before || NONE, after: after || NONE, needsReview: d[key].needsReview });
  }
  for (const key of ["reagentPackChanged", "washPackChanged", "qcPackChanged"] as const) {
    if (d[key]) changes.push({ key, label: FLAG_LABEL[key], before: NONE, after: "เปลี่ยนแล้ว", needsReview: false });
  }
  for (const key of ["deprotein", "condition"] as const) {
    if (d[key] !== !!last?.[key]) changes.push({ key, label: FLAG_LABEL[key], before: last?.[key] ? YES : NO, after: d[key] ? YES : NO, needsReview: false });
  }
  const oldWaste = last?.waste || DEFAULT_WASTE;
  if (d.waste !== oldWaste) changes.push({ key: "waste", label: "Waste", before: oldWaste, after: d.waste, needsReview: false });
  const comment = d.comment.trim();
  const oldComment = (last?.comment ?? "").trim();
  if (comment !== oldComment) changes.push({ key: "comment", label: "หมายเหตุ", before: oldComment || NONE, after: comment || NONE, needsReview: false });
  return changes;
}

// ---------- เก็บร่างในเครื่อง ----------

export const DRAFT_TTL_MS = 12 * 60 * 60 * 1000;

const draftKey = (username: string, ward: string) => `${DRAFT_PREFIX}${username}:${ward}`;

function isDraftField(v: unknown): boolean {
  if (typeof v !== "object" || v === null) return false;
  const f = v as Record<string, unknown>;
  return ["manual", "previous", "ocr"].includes(String(f.source)) && typeof f.needsReview === "boolean" && "value" in f;
}

function isRecordDraft(v: unknown, ward: string): v is RecordDraft {
  if (typeof v !== "object" || v === null) return false;
  const d = v as Record<string, unknown>;
  return (
    d.ward === ward && typeof d.requestId === "string" && typeof d.comment === "string" && (d.sent === undefined || typeof d.sent === "boolean") &&
    (d.waste === "ทิ้ง Waste" || d.waste === DEFAULT_WASTE) &&
    READING_KEYS.every((k) => isDraftField(d[k])) &&
    ["reagentPackChanged", "washPackChanged", "qcPackChanged", "deprotein", "condition"].every((k) => typeof d[k] === "boolean")
  );
}

/** เก็บร่างของผู้ใช้ที่ล็อกอินอยู่ (ไม่มีผู้ใช้ = ไม่เก็บ); ไม่มีรหัสผ่านอยู่ในร่าง */
export function saveDraftLocally(d: RecordDraft): void {
  const s = getSession();
  if (!s) return;
  try {
    localStorage.setItem(draftKey(s.user.username, d.ward), JSON.stringify({ savedAt: Date.now(), draft: d }));
  } catch {
    // storage เต็มหรือถูกบล็อก: ร่างไม่ถูกเก็บ แต่การกรอกต้องไม่พัง
  }
}

export function loadDraftLocally(ward: string): RecordDraft | null {
  const s = getSession();
  if (!s) return null;
  const key = draftKey(s.user.username, ward);
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const stored = JSON.parse(raw) as { savedAt?: unknown; draft?: unknown };
    if (typeof stored.savedAt !== "number" || Date.now() - stored.savedAt >= DRAFT_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return isRecordDraft(stored.draft, ward) ? stored.draft : null;
  } catch {
    return null;
  }
}

export function clearDraftLocally(ward: string): void {
  const s = getSession();
  if (!s) return;
  try {
    localStorage.removeItem(draftKey(s.user.username, ward));
  } catch {
    // ไม่มีอะไรให้ลบ
  }
}
