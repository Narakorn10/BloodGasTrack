// แปลงไฟล์ส่งออกจากชีต (รูปแบบของ migration/export-sheets.gs) เป็นแผนนำเข้า + รายงานคุณภาพข้อมูล
// ฟังก์ชันล้วน: ไม่แตะฐานข้อมูล ไม่อ่านไฟล์ ไม่ใช้เครือข่าย
// แปลงค่าด้วย toObj_ / toLogObj_ ของ Code.js ตัวจริง (โหลดผ่าน node:vm) เพื่อให้ได้ "ค่าที่หน้าเว็บเดิมแสดงวันนี้"
// toObj_ ใช้ตัวอ่านวันที่แบบเวลาท้องถิ่น จึงต้องรันในเวลา Asia/Bangkok (import.ts ตรวจและหยุดถ้าไม่ใช่)
import vm from "node:vm";

// หยุดนำเข้า/ตรวจ พร้อมรหัสเหตุผล (อยู่ที่นี่เพราะตัวแปลงเป็นฝ่ายตรวจพบเรื่องหอ/ผู้ใช้; import.ts ส่งออกต่อให้ใช้ชื่อเดิม)
export class ImportStop extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ImportStop";
    this.code = code;
  }
}

export const REQUIRED_TZ = "Asia/Bangkok";
export const DEFAULT_WASTE = "ไม่ได้ทิ้ง Waste";
export const WASTE_VALUES = ["ทิ้ง Waste", DEFAULT_WASTE];
export const SHEET_NAMES = ["Wards", "Users", "Records", "Logs"] as const;
export type SheetName = (typeof SHEET_NAMES)[number];

// โหมด --sheets: ตอนนี้รองรับเฉพาะ Wards + Users (ผู้ใช้และหอ ไม่นำเข้าประวัติ)
export const SEED_SHEETS: readonly SheetName[] = ["Wards", "Users"];
// ไม่ใส่ --sheets = null (โหมดเดิมทุกอย่าง); ค่าอื่นนอกจาก Wards,Users (ครบทั้งสองชีต ไม่ซ้ำ) = หยุด
export function parseSheetsOption(value: string | undefined): readonly SheetName[] | null {
  if (value === undefined) return null;
  const names = value.split(",").map((s) => s.trim().toLowerCase());
  const picked = names.map((n) => SHEET_NAMES.find((s) => s.toLowerCase() === n));
  const ok = picked.length === SEED_SHEETS.length && picked.every((p) => p !== undefined) && SEED_SHEETS.every((s) => picked.includes(s));
  if (!ok) throw new ImportStop("sheets_unsupported", "--sheets รองรับเฉพาะ Wards,Users (ผู้ใช้และหอ ไม่นำเข้าประวัติ) — ไม่ใส่ --sheets เพื่อนำเข้าครบทั้ง 4 ชีต");
  return SEED_SHEETS;
}

export type Cell = string | number | boolean | null;
export interface SheetData {
  rowCount: number;
  columnCount: number;
  headers: string[];
  values: Cell[][];
  displayValues: string[][];
  formulas: string[][];
  numberFormats: string[][];
  valueTypes: string[][];
}
export interface ExportFile { sheet: string; exportedAt: string; spreadsheetTimeZone: string; data: SheetData }
export interface Manifest { exportedAt: string; spreadsheetTimeZone: string; missingSheets: string[] }
// ชีตที่ไม่ได้อยู่ในขอบเขต (--sheets) ไม่ถูกอ่าน จึงไม่มีในรายการนี้
export interface ExportSet { manifest: Manifest; files: Partial<Record<SheetName, ExportFile>> }
export function fileOf(set: ExportSet, name: SheetName): ExportFile {
  const f = set.files[name];
  if (!f) throw new Error(`ภายใน: ไม่ได้อ่านชีต ${name}`);
  return f;
}

export interface Flag { sheet: string; row: number; column?: string; type: string; detail?: string }
export interface Reject { sheet: string; row: number; reason: string }
export interface SheetCounts { total: number; imported: number; rejected: number; rejectReasons: Record<string, number> }
export interface Report {
  mode: "dry-run" | "apply";
  batchId: string;
  exportedAt: string;
  timeZone: { machine: string; sheet: string };
  sheets: Record<string, SheetCounts>;
  tables: Record<string, number>;
  // จำนวนผู้ใช้ตามสถานะรหัสผ่านที่จะอยู่ในฐาน (ตัวเลขเท่านั้น ไม่มีชื่อ/แฮช)
  passwords: { legacy_sha256: number; must_reset: number };
  flagCounts: Record<string, number>;
  flags: Flag[];
  rejects: Reject[];
  // มีเฉพาะโหมด --sheets: ชีตที่ไม่ได้อ่านและไม่ได้นำเข้า
  skippedSheets?: string[];
}

export interface WardRow { name: string; key: string; inWardsSheet: boolean; sheetRow?: number }
export interface UserRow { username: string; fullName: string; role: string; roleRaw: string; wardKey: string | null; company: string; active: boolean; sheetRow: number; legacySha256: string | null }
export interface StatusRow { wardKey: string; sheetRow: number; values: Record<string, unknown> }
export interface AuditRow { wardKey: string; actorKey: string | null; values: Record<string, unknown> }
export interface RawRow { sheet: string; rowNumber: number; raw: Record<string, unknown>; flags: string[] }
export interface Plan {
  batchId: string;
  wards: WardRow[];
  users: UserRow[];
  // ช่าง (technician) ดูแลหลายหอ → แถวของ user_wards (มีเฉพาะโหมด --sheets)
  userWards: { userKey: string; wardKey: string }[];
  status: StatusRow[];
  audit: AuditRow[];
  raw: RawRow[];
  report: Report;
}

// ---------- โหลด Code.js ตัวจริง ----------
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>;
export interface SheetCode {
  baseHeaders: string[];
  recordHeaders: string[];
  logHeaders: string[];
  userHeaders: string[];
  colMap(headers: string[]): Record<string, number>;
  toObj(row: unknown[], col: Record<string, number>): Obj;
  toLogObj(row: unknown[], col: Record<string, number>, rowNumber: number): Obj;
  makeDate(iso: string): unknown;
}

const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x));

export function loadSheetCode(source: string): SheetCode {
  const ctx = vm.createContext({ console: { log() {} } });
  vm.runInContext(source, ctx, { filename: "Code.js" });
  const g = ctx as Record<string, unknown>;
  for (const fn of ["getColMap_", "toObj_", "toLogObj_"]) {
    if (typeof g[fn] !== "function") throw new Error(`Code.js ไม่มีฟังก์ชัน ${fn}`);
  }
  const list = (name: string): string[] => plain(vm.runInContext(name, ctx) as string[]);
  const base = list("BASE_HEADERS");
  const pack = list("PACK_DATE_HEADERS");
  const service = list("SERVICE_HEADERS");
  const audit = list("LOG_AUDIT_HEADERS");
  const mkDate = vm.runInContext("(function (s) { return new Date(s); })", ctx) as (s: string) => unknown;
  const call = g as Record<string, (...a: unknown[]) => unknown>;
  return {
    baseHeaders: base,
    recordHeaders: [...base, ...pack, ...service],
    logHeaders: [...base, ...pack, ...service, ...audit],
    userHeaders: list("USER_HEADERS"),
    colMap: (headers) => {
      const sheet = { getLastRow: () => 1, getLastColumn: () => headers.length, getRange: () => ({ getValues: () => [headers] }) };
      return plain(call.getColMap_(sheet) as Record<string, number>);
    },
    toObj: (row, col) => plain(call.toObj_(row, col) as Obj),
    toLogObj: (row, col, rowNumber) => plain(call.toLogObj_(row, col, rowNumber) as Obj),
    makeDate: mkDate,
  };
}

// ตัวอ่าน % ดิบ (ก่อนคูณ 100) สะท้อน parseAnyNum_ ของ Code.js ยกเว้นขั้นคูณ — เทสต์เทียบกับ Code.js จริง
export function parsePercentRaw(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "string" ? parseFloat(v.replace(/,/g, ".").replace(/[^0-9.-]/g, "").trim()) : Number(v);
  return Number.isNaN(n) ? null : n;
}

const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHORT_HEADER = /^[A-Za-z]{1,3}$/; // CHECK ของ import_raw (M1) ปฏิเสธคีย์ตัวอักษรล้วน 1–3 ตัว จึงต้องเปลี่ยนชื่อก่อนเก็บ
const norm = (h: string) => h.trim().toLowerCase();

export const PCT_COLUMNS: [header: string, field: string][] = [["Reagent (%)", "reagent"], ["Wash (%)", "wash"], ["QC (%)", "qc"]];
const EXPIRY_COLUMNS: [string, string][] = [["Reagent Expiry", "reagentExpiry"], ["Wash Expiry", "washExpiry"], ["QC Expiry", "qcExpiry"]];
const CHANGED_COLUMNS: [string, string][] = [["Reagent Changed At", "reagentChangedAt"], ["Wash Changed At", "washChangedAt"], ["QC Changed At", "qcChangedAt"]];

// ---------- ตรวจก่อนเริ่ม (ใช้โดย import.ts) ----------
// หัวคอลัมน์ที่ดูเป็นรหัสผ่าน: ตัดช่องว่าง/ขีด/จุด/_ ก่อนเทียบ เพื่อจับ "Pass word", "Pass-Word", "pass_word", "PASSWD", "pwd", "รหัสผ่าน"
// คอลัมน์ที่ export-sheets.gs ใส่แฮช SHA-256 เดิมของผู้ใช้ (งาน 3.1) — ยอมเฉพาะในชีต Users เท่านั้น
export const LEGACY_SHA256_HEADER = "legacysha256";
export const LEGACY_SHA256_PATTERN = /^[0-9a-f]{64}$/;
export const legacyColumnIndex = (file: ExportFile): number => file.data.headers.findIndex((h) => norm(h) === LEGACY_SHA256_HEADER);
// ตำแหน่ง (แถว/คอลัมน์ในชีต) ของค่าในคอลัมน์ legacySha256 ที่ไม่ใช่แฮชตามกฎ (ว่างได้) — คืนเฉพาะตำแหน่ง ไม่คืนค่า
export function invalidLegacySha256Cells(file: ExportFile): { row: number; column: number }[] {
  const c = legacyColumnIndex(file);
  const out: { row: number; column: number }[] = [];
  if (c < 0) return out;
  for (let r = 1; r < file.data.rowCount; r++) {
    const v = file.data.values[r]?.[c];
    if (v !== "" && v !== null && v !== undefined && !(typeof v === "string" && LEGACY_SHA256_PATTERN.test(v))) out.push({ row: r + 1, column: c + 1 });
  }
  return out;
}

const PASSWORD_HEADER = /password|passwd|passcode|passphrase|pwd|รหัสผ่าน|พาสเวิร์ด/;
export function isPasswordHeader(h: string): boolean {
  return PASSWORD_HEADER.test(h.toLowerCase().replace(/[\s_.\-]+/g, ""));
}
export function headersWithPassword(file: ExportFile): string[] {
  return file.data.headers.filter(isPasswordHeader);
}

// ค่ารูปแบบแฮช/รหัส (ฐานสิบหกยาวแบบแฮชทั่วไป, bcrypt, argon2, pbkdf2, crypt, base64 ของแฮช, {SHA}…)
const HASH_LIKE: RegExp[] = [
  /^[0-9a-f]{32}$/i, /^[0-9a-f]{40}$/i, /^[0-9a-f]{56}$/i, /^[0-9a-f]{64}$/i, /^[0-9a-f]{96}$/i, /^[0-9a-f]{128}$/i,
  /^\$2[abxy]?\$\d{2}\$[./A-Za-z0-9]{20,}$/, /^\$argon2(id|i|d)?\$/, /^\$pbkdf2/i, /^\$[156]\$[./A-Za-z0-9$]{8,}/,
  /^[A-Za-z0-9+/]{27}=$/, /^[A-Za-z0-9+/]{43}=$/, /^[A-Za-z0-9+/]{86}==$/, /^\{(SHA|SSHA|SHA256|SHA512|MD5|CRYPT)\}/i,
];
export function looksLikeHash(v: unknown): boolean {
  if (typeof v !== "string") return false;
  const t = v.trim();
  return t !== "" && HASH_LIKE.some((re) => re.test(t));
}
// ตำแหน่ง (แถว/คอลัมน์ในชีต เริ่มที่ 1) ของเซลล์ที่มีรูปร่างเหมือนแฮช/รหัส — คืนเฉพาะตำแหน่ง ไม่คืนค่า
export function passwordLikeCells(file: ExportFile): { row: number; column: number }[] {
  const out: { row: number; column: number }[] = [];
  const d = file.data;
  const legacy = file.sheet === "Users" ? legacyColumnIndex(file) : -1; // คอลัมน์ legacySha256 ของ Users ตรวจแยกด้วย invalidLegacySha256Cells
  for (let r = 0; r < d.rowCount; r++) {
    for (let c = 0; c < d.columnCount; c++) {
      if (c === legacy) continue;
      if (looksLikeHash(d.values[r]?.[c]) || looksLikeHash(d.displayValues?.[r]?.[c]) || looksLikeHash(d.formulas?.[r]?.[c])) out.push({ row: r + 1, column: c + 1 });
    }
  }
  return out;
}

export function missingRequiredHeaders(set: ExportSet, code: SheetCode, sheets: readonly SheetName[] = SHEET_NAMES): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const has = (sheet: SheetName, name: string) => fileOf(set, sheet).data.headers.some((h) => norm(h) === norm(name));
  for (const sheet of ["Records", "Logs"] as const) {
    if (!sheets.includes(sheet)) continue;
    const miss = code.baseHeaders.filter((h) => !fileOf(set, sheet).data.headers.includes(h));
    if (miss.length) out[sheet] = miss; // ถ้าขาด Code.js จะอ่านคอลัมน์ผิดตัวเงียบ ๆ (getColMap_ ถอยไปใช้ตำแหน่งเดิม)
  }
  if (!has("Users", "Username")) out.Users = ["Username"];
  if (!has("Wards", "Ward")) out.Wards = ["Ward"];
  return out;
}

// ---------- ตัวสะสมรายงาน ----------
class Collector {
  flags: Flag[] = [];
  rejects: Reject[] = [];
  raw: RawRow[] = [];
  private rawByKey = new Map<string, RawRow>();
  private imported: Record<string, number> = {};

  addRaw(sheet: string, rowNumber: number, raw: Record<string, unknown>): void {
    const r = { sheet, rowNumber, raw, flags: [] as string[] };
    this.raw.push(r);
    this.rawByKey.set(`${sheet}:${rowNumber}`, r);
  }
  flag(sheet: string, row: number, type: string, column?: string, detail?: string): void {
    const f: Flag = { sheet, row, type };
    if (column !== undefined) f.column = column;
    if (detail !== undefined) f.detail = detail;
    this.flags.push(f);
    const r = this.rawByKey.get(`${sheet}:${row}`);
    if (r && !r.flags.includes(type)) r.flags.push(type);
  }
  reject(sheet: string, row: number, reason: string): void {
    this.rejects.push({ sheet, row, reason });
  }
  accepted(sheet: string): void {
    this.imported[sheet] = (this.imported[sheet] ?? 0) + 1;
  }
  importedCount(sheet: string): number {
    return this.imported[sheet] ?? 0;
  }
}

// ---------- ตัวช่วยอ่านชีต ----------
// คีย์ของ import_raw ต่อคอลัมน์ (null = ไม่เก็บค่าของคอลัมน์นี้)
// onlyKnown (ใช้กับ Users): เก็บเฉพาะคอลัมน์ที่รู้จัก คอลัมน์อื่น/ไม่มีชื่อ ไม่เก็บค่า มีแค่ธงกับเลขคอลัมน์ (ไม่ใส่ชื่อหัวคอลัมน์)
function rawKeys(headers: string[], sheet: string, c: Collector, known: string[], data: SheetData, onlyKnown = false): (string | null)[] {
  const seen = new Map<string, number>();
  const knownNorm = known.map(norm);
  return headers.map((h, i) => {
    if (onlyKnown && !(h !== "" && knownNorm.includes(norm(h)))) {
      c.flag(sheet, 1, h === "" ? "unnamed_column" : "unknown_column", `#${i + 1}`, `#${i + 1}`);
      return null;
    }
    let key = h;
    if (h === "") {
      key = `__col_${i + 1}`;
      if (data.values.slice(1).some((r) => r[i] !== "" && r[i] !== null)) c.flag(sheet, 1, "unnamed_column", `#${i + 1}`);
    } else if (SHORT_HEADER.test(h)) {
      c.flag(sheet, 1, "short_column_name", h, h);
      key = `col:${h}`;
    }
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n > 1) {
      c.flag(sheet, 1, "duplicate_header", h, h);
      key = `${key}__${n}`;
    }
    if (h !== "" && !known.includes(h)) c.flag(sheet, 1, "unknown_column", h, h);
    return key;
  });
}
const rawObject = (keys: (string | null)[], row: Cell[]): Record<string, unknown> =>
  Object.fromEntries(keys.flatMap((k, i) => (k === null ? [] : [[k, row[i]] as [string, unknown]])));

function rowCells(data: SheetData, r: number, code: SheetCode): unknown[] {
  return data.values[r].map((v, c) => (data.valueTypes[r][c] === "date" ? code.makeDate(String(v)) : v));
}
const isBlank = (data: SheetData, r: number) => data.valueTypes[r].every((t) => t === "empty");
const txt = (v: unknown) => (v === null || v === undefined ? "" : String(v)).trim();

export interface Entry { sheetRow: number; obj: Obj; cells: unknown[]; wardName: string }

// ตรวจและแปลงช่องร่วมของ Records/Logs ของแถวหนึ่ง คืนค่าที่จะเขียน หรือเหตุผลที่ปฏิเสธ
function convertCommon(
  sheet: string, data: SheetData, r: number, obj: Obj, c: Collector,
): { values: Record<string, unknown>; flags: Omit<Flag, "sheet">[] } | { reject: string } {
  const flags: Omit<Flag, "sheet">[] = [];
  const row = r + 1;
  const idx = (h: string) => data.headers.indexOf(h);
  const typeAt = (h: string) => (idx(h) >= 0 ? data.valueTypes[r][idx(h)] : "empty");
  const rawAt = (h: string) => (idx(h) >= 0 ? data.values[r][idx(h)] : "");
  void c;

  const ts = String(obj.timestamp ?? "");
  if (ts === "") return { reject: "timestamp_empty" };
  if (!ISO_TS.test(ts)) return { reject: "timestamp_unreadable" };
  if (typeAt("Timestamp") === "string") flags.push({ row, type: "text_date", column: "Timestamp", detail: `ดิบ "${txt(rawAt("Timestamp"))}" → ${ts}` });

  const dateOut = (h: string, field: string, kind: "date" | "datetime") => {
    const t = typeAt(h);
    const conv = String(obj[field] ?? "");
    if (t === "string") flags.push({ row, type: "text_date", column: h, detail: `ดิบ "${txt(rawAt(h))}" → ${conv === "" ? "(ว่าง)" : conv}` });
    if (t === "number") flags.push({ row, type: "numeric_date", column: h, detail: `ดิบ ${String(rawAt(h))} (ไม่ใช่วันที่) → ${conv}` });
    if (conv === "") return null;
    if (kind === "date" ? ISO_DATE.test(conv) : ISO_TS.test(conv)) return conv;
    flags.push({ row, type: kind === "date" ? "date_unreadable" : "datetime_unreadable", column: h, detail: `ดิบ "${txt(rawAt(h))}" → NULL` });
    return null;
  };
  const out: Record<string, unknown> = { occurred: ts };
  const expiry = EXPIRY_COLUMNS.map(([h, f]) => dateOut(h, f, "date"));
  const changed = CHANGED_COLUMNS.map(([h, f]) => dateOut(h, f, "datetime"));

  const pct = PCT_COLUMNS.map(([h, f]) => {
    const raw = rawAt(h);
    const rawN = parsePercentRaw(raw);
    const v = obj[f] as number | null;
    if (rawN === null && txt(raw) !== "" && v === null) {
      flags.push({ row, type: "pct_unparseable", column: h, detail: "อ่านเป็นตัวเลขไม่ได้ → NULL" });
      return null;
    }
    if (v === null || v === undefined) return null;
    if (rawN !== null && rawN > 0 && rawN <= 1) flags.push({ row, type: "pct_ambiguous", column: h, detail: `ดิบ ${rawN} → เว็บแสดง ${v}` });
    if (v < 0 || v > 100) {
      flags.push({ row, type: "pct_out_of_range", column: h, detail: `ค่า ${v} นอก 0–100 → NULL (ค่าดิบเก็บใน import_raw)` });
      return null;
    }
    if (Math.abs(Math.round(v * 100) / 100 - v) > 1e-9) flags.push({ row, type: "pct_rounded", column: h, detail: `ค่า ${v} เกิน 2 ตำแหน่งทศนิยม` });
    return v;
  });

  data.formulas[r].forEach((f, ci) => {
    if (f !== "") flags.push({ row, type: "formula_cell", column: data.headers[ci] || `#${ci + 1}` });
  });

  let waste = String(obj.waste ?? DEFAULT_WASTE);
  if (!WASTE_VALUES.includes(waste)) {
    flags.push({ row, type: "waste_unknown", column: "Waste" });
    waste = DEFAULT_WASTE;
  }

  Object.assign(out, {
    worker: obj.worker, comment: obj.comment, deprotein: !!obj.deprotein, condition: !!obj.condition, waste,
    reagent_pct: pct[0], wash_pct: pct[1], qc_pct: pct[2],
    reagent_expiry: expiry[0], wash_expiry: expiry[1], qc_expiry: expiry[2],
    reagent_lot: obj.reagentLot, wash_lot: obj.washLot, qc_lot: obj.qcLot,
    reagent_changed_at: changed[0], wash_changed_at: changed[1], qc_changed_at: changed[2],
    service_visit: !!obj.serviceVisit, service_company: obj.serviceCompany, service_technician: obj.serviceTechnician,
    service_work: obj.serviceWork, service_pm_performed: !!obj.servicePmPerformed,
    service_reagent_changed: !!obj.serviceReagentChanged, service_wash_changed: !!obj.serviceWashChanged, service_qc_changed: !!obj.serviceQcChanged,
  });
  void sheet;
  return { values: out, flags };
}

// ---------- สร้างแผนนำเข้า ----------
// ช่องหอของช่างแยกหลายหอด้วย , ; / หรือขึ้นบรรทัดใหม่
const splitWardCell = (cell: string): string[] => cell.split(/[,;/\r\n]+/).map((s) => s.trim()).filter((s) => s !== "");

// only: ชีตที่นำเข้า (ไม่ใส่ = ทั้ง 4 ชีต โหมดเดิมทุกอย่าง) · ใส่ = โหมด --sheets: หอของผู้ใช้ต้องตรงกับแท็บ Wards, admin ไม่ผูกหอ, ช่างหลายหอลง user_wards
export function buildPlan(set: ExportSet, code: SheetCode, machineTimeZone: string, only?: readonly SheetName[]): Plan {
  const seed = only !== undefined;
  const scope: readonly SheetName[] = only ?? SHEET_NAMES;
  const inScope = (n: SheetName) => scope.includes(n);
  const userWards: Plan["userWards"] = [];
  const stops: { code: string; row: number }[] = [];
  const c = new Collector();
  const wards = new Map<string, WardRow>();
  const wardFlagged = new Set<string>();
  const useWard = (name: string, sheet: string, row: number): string => {
    const key = norm(name);
    if (!wards.has(key)) wards.set(key, { name: name.trim(), key, inWardsSheet: false });
    if (!wards.get(key)!.inWardsSheet && !wardFlagged.has(`${sheet}:${key}`)) {
      wardFlagged.add(`${sheet}:${key}`);
      c.flag(sheet, row, "ward_not_in_wards_sheet", undefined, name.trim());
    }
    return key;
  };

  // --- Wards ---
  {
    const { data } = fileOf(set, "Wards");
    const keys = rawKeys(data.headers, "Wards", c, ["Ward"], data);
    const wi = data.headers.findIndex((h) => norm(h) === "ward");
    for (let r = 1; r < data.rowCount; r++) {
      const row = r + 1;
      if (isBlank(data, r)) { c.reject("Wards", row, "blank_row"); continue; }
      c.addRaw("Wards", row, rawObject(keys, data.values[r]));
      const name = txt(data.values[r][wi]);
      if (name === "") { c.reject("Wards", row, "ward_empty"); continue; }
      const key = norm(name);
      if (wards.has(key)) {
        c.flag("Wards", row, "ward_duplicate_in_wards_sheet", "Ward", name);
        c.reject("Wards", row, "ward_duplicate_in_wards_sheet");
        continue;
      }
      wards.set(key, { name, key, inWardsSheet: true, sheetRow: row });
      c.accepted("Wards");
    }
  }

  // --- Users (ไม่มีรหัสผ่านในไฟล์: มีแฮช SHA-256 เดิมในคอลัมน์ legacySha256 → legacy_sha256, ไม่มี → must_reset) ---
  const users: UserRow[] = [];
  {
    const { data } = fileOf(set, "Users");
    const iLegacy = legacyColumnIndex(fileOf(set, "Users"));
    const keys = rawKeys(data.headers, "Users", c, [...code.userHeaders.filter((h) => norm(h) !== "password"), LEGACY_SHA256_HEADER], data, true);
    if (iLegacy >= 0) keys[iLegacy] = null; // แฮชไม่เข้า import_raw (ค่าอยู่ที่ users.legacy_sha256 ที่เดียว) และไม่ติดธง unknown_column
    const at = (name: string) => data.headers.findIndex((h) => norm(h) === norm(name));
    const [iU, iF, iR, iA, iW, iC] = ["Username", "FullName", "Role", "Active", "Ward", "Company"].map(at);
    const seen = new Set<string>();
    const cell = (r: number, i: number) => (i >= 0 ? txt(data.values[r][i]) : "");
    for (let r = 1; r < data.rowCount; r++) {
      const row = r + 1;
      if (isBlank(data, r)) { c.reject("Users", row, "blank_row"); continue; }
      c.addRaw("Users", row, rawObject(keys, data.values[r]));
      const username = cell(r, iU);
      if (username === "") { c.reject("Users", row, "username_empty"); continue; }
      const ukey = norm(username);
      if (seen.has(ukey)) { c.reject("Users", row, "username_duplicate"); continue; }
      seen.add(ukey);
      const roleRaw = cell(r, iR);
      const roleLower = roleRaw.toLowerCase();
      const role = roleLower === "admin" ? "admin" : roleLower === "technician" ? "technician" : "ward";
      // โหมด --sheets: role "user" ของชีตเดิมคือผู้ใช้ประจำหอ (= ward) ไม่ใช่ role แปลก
      if (!(seed ? ["admin", "technician", "ward", "user"] : ["admin", "technician", "ward"]).includes(roleLower)) c.flag("Users", row, "role_unrecognized", "Role", roleRaw === "" ? "(ว่าง)" : roleRaw);
      const activeRaw = cell(r, iA);
      const activeLower = activeRaw.toLowerCase();
      const active = !["false", "0", "no", "inactive"].includes(activeLower); // กฎเดียวกับ login() ใน Code.js: ว่างหรือค่าอื่น = ใช้งานได้
      if (activeLower === "") c.flag("Users", row, "active_empty", "Active");
      else if (active && !["true", "1", "yes", "active"].includes(activeLower)) c.flag("Users", row, "active_unrecognized", "Active", activeRaw);
      const wardName = cell(r, iW);
      const hash = iLegacy >= 0 ? cell(r, iLegacy) : "";
      let wardKey: string | null;
      if (!seed) {
        wardKey = wardName === "" ? null : useWard(wardName, "Users", row);
      } else {
        // หอต้องมีอยู่ในแท็บ Wards เท่านั้น (ไม่สร้างหอเพิ่มจากช่อง Ward ของผู้ใช้) — ไม่ตรง = หยุด (เก็บเลขแถวไว้บอกทั้งหมดทีเดียว)
        const known = (name: string): string | null => (wards.get(norm(name))?.inWardsSheet ? norm(name) : null);
        wardKey = null;
        if (role === "admin") {
          // admin เห็นทุกหอ: ช่อง Ward (ในชีตจริงเป็นรายชื่อหลายหอ) ไม่ผูกกับหอใดและไม่สร้างหอ
          if (wardName !== "") c.flag("Users", row, "admin_ward_ignored", "Ward");
        } else if (role === "technician") {
          const names = splitWardCell(wardName);
          if (names.length === 0) stops.push({ code: "technician_no_ward", row });
          for (const n of names) {
            const k = known(n);
            if (k === null) stops.push({ code: "ward_unknown_for_user", row });
            else if (!userWards.some((x) => x.userKey === ukey && x.wardKey === k)) userWards.push({ userKey: ukey, wardKey: k });
          }
        } else {
          wardKey = wardName === "" ? null : known(wardName);
          if (wardKey === null) stops.push({ code: "ward_unknown_for_user", row });
        }
      }
      users.push({ username, fullName: cell(r, iF), role, roleRaw, wardKey, company: cell(r, iC), active, sheetRow: row, legacySha256: LEGACY_SHA256_PATTERN.test(hash) ? hash : null });
      c.accepted("Users");
    }
  }
  if (stops.length > 0) {
    const text: Record<string, string> = {
      ward_unknown_for_user: "ผู้ใช้ที่ช่อง Ward ว่างหรือไม่ตรงกับหอใดในแท็บ Wards (ไม่สร้างหอเพิ่มให้)",
      technician_no_ward: "ช่างที่ช่อง Ward ว่าง (ไม่ตีความว่าเข้าได้ทุกหอ)",
    };
    const codes = [...new Set(stops.map((s) => s.code))];
    const detail = codes.map((cd) => `${text[cd]}: แถว ${[...new Set(stops.filter((s) => s.code === cd).map((s) => s.row))].join(", ")}`).join(" · ");
    throw new ImportStop(codes[0], `${detail} — หยุดทันที ไม่นำเข้า ไม่แสดงชื่อ แก้ชีต Users/Wards แล้วส่งออกใหม่`);
  }
  const userKeys = new Set(users.map((u) => norm(u.username)));

  // --- Records → reagent_status (หอละ 1 แถว: ใช้แถวสุดท้ายเหมือน getLastRecord_) ---
  const status: StatusRow[] = [];
  if (inScope("Records")) {
    const { data } = fileOf(set, "Records");
    const keys = rawKeys(data.headers, "Records", c, code.recordHeaders, data);
    for (const h of code.recordHeaders.filter((x) => !code.baseHeaders.includes(x))) {
      if (!data.headers.includes(h)) c.flag("Records", 1, "header_missing", h, h);
    }
    const col = code.colMap(data.headers);
    const entries = new Map<number, Entry>();
    const lastByWard = new Map<string, number>();
    const byWard = new Map<string, number[]>();
    for (let r = 1; r < data.rowCount; r++) {
      const row = r + 1;
      if (isBlank(data, r)) { c.reject("Records", row, "blank_row"); continue; }
      c.addRaw("Records", row, rawObject(keys, data.values[r]));
      const cells = rowCells(data, r, code);
      const obj = code.toObj(cells, col);
      const wardName = String(obj.ward ?? "").trim();
      if (wardName === "") { c.reject("Records", row, "ward_empty"); continue; }
      entries.set(r, { sheetRow: row, obj, cells, wardName });
      const k = norm(wardName);
      lastByWard.set(k, r);
      byWard.set(k, [...(byWard.get(k) ?? []), r]);
    }
    for (const [k, rows] of byWard) {
      const winner = lastByWard.get(k)!;
      if (rows.length > 1) {
        c.flag("Records", winner + 1, "records_duplicate_ward", "Ward", `${entries.get(winner)!.wardName}: ใช้แถว ${winner + 1} (แถวที่ซ้ำ: ${rows.map((x) => x + 1).join(", ")})`);
        for (const r of rows) if (r !== winner) c.reject("Records", r + 1, "superseded_by_later_row");
      }
      const e = entries.get(winner)!;
      const res = convertCommon("Records", data, winner, e.obj, c);
      if ("reject" in res) {
        c.reject("Records", e.sheetRow, res.reject);
        c.flag("Records", e.sheetRow, "winner_rejected", undefined, `หอ ${e.wardName}: แถวสุดท้ายถูกปฏิเสธ (${res.reject}) จึงไม่มีสถานะล่าสุดของหอนี้`);
        continue;
      }
      for (const f of res.flags) c.flag("Records", f.row, f.type, f.column, f.detail);
      const wardKey = useWard(e.wardName, "Records", e.sheetRow);
      const v = res.values;
      status.push({ wardKey, sheetRow: e.sheetRow, values: {
        updated_at: v.occurred, worker: v.worker, reagent_pct: v.reagent_pct, reagent_expiry: v.reagent_expiry, reagent_lot: v.reagent_lot, reagent_changed_at: v.reagent_changed_at,
        wash_pct: v.wash_pct, wash_expiry: v.wash_expiry, wash_lot: v.wash_lot, wash_changed_at: v.wash_changed_at,
        qc_pct: v.qc_pct, qc_expiry: v.qc_expiry, qc_lot: v.qc_lot, qc_changed_at: v.qc_changed_at,
        comment: v.comment, deprotein: v.deprotein, condition: v.condition, waste: v.waste,
        service_reagent_changed: v.service_reagent_changed, service_wash_changed: v.service_wash_changed, service_qc_changed: v.service_qc_changed,
        service_visit: v.service_visit, service_company: v.service_company, service_technician: v.service_technician, service_work: v.service_work, service_pm_performed: v.service_pm_performed,
      } });
      c.accepted("Records");
    }
  }

  // --- Logs → audit_log (เก็บทุกแถว ไม่ลบประวัติ) ---
  const audit: AuditRow[] = [];
  if (inScope("Logs")) {
    const { data } = fileOf(set, "Logs");
    const keys = rawKeys(data.headers, "Logs", c, code.logHeaders, data);
    for (const h of code.logHeaders.filter((x) => !code.baseHeaders.includes(x))) {
      if (!data.headers.includes(h)) c.flag("Logs", 1, "header_missing", h, h);
    }
    const col = code.colMap(data.headers);
    const usedIds = new Set<string>();
    for (let r = 1; r < data.rowCount; r++) {
      const row = r + 1;
      if (isBlank(data, r)) { c.reject("Logs", row, "blank_row"); continue; }
      c.addRaw("Logs", row, rawObject(keys, data.values[r]));
      const cells = rowCells(data, r, code);
      const obj = code.toLogObj(cells, col, row);
      const wardName = String(obj.ward ?? "").trim();
      if (wardName === "") { c.reject("Logs", row, "ward_empty"); continue; }
      const res = convertCommon("Logs", data, r, obj, c);
      if ("reject" in res) { c.reject("Logs", row, res.reject); continue; }
      const extra: Omit<Flag, "sheet">[] = [];
      let id = String(obj.id);
      if (usedIds.has(id)) {
        extra.push({ row, type: "log_id_duplicate", column: "Log ID" });
        id = `legacy-${row}`;
      }
      if (usedIds.has(id)) { c.reject("Logs", row, "log_id_duplicate_unresolvable"); continue; }
      usedIds.add(id);
      const jsonRaw = col.changes_json >= 0 ? txt(cells[col.changes_json]) : "";
      let changes: unknown = obj.changes;
      if (jsonRaw !== "") {
        let ok = false;
        try { ok = Array.isArray(JSON.parse(jsonRaw)); } catch { ok = false; }
        if (!ok) { extra.push({ row, type: "changes_json_invalid", column: "Changes JSON" }); changes = []; }
      }
      for (const f of [...res.flags, ...extra]) c.flag("Logs", f.row, f.type, f.column, f.detail);
      const wardKey = useWard(wardName, "Logs", row);
      const actorUsername = String(obj.actor?.username ?? "");
      const v = res.values;
      audit.push({ wardKey, actorKey: userKeys.has(norm(actorUsername)) && actorUsername !== "" ? norm(actorUsername) : null, values: {
        id, occurred_at: v.occurred, worker: v.worker, actor_username: actorUsername, actor_name: String(obj.actor?.name ?? ""),
        event_types: (obj.eventTypes as unknown[]).map(String), changes: JSON.stringify(changes), schema_version: Number(obj.schemaVersion) || 0, is_legacy: !!obj.isLegacy,
        source: "sheet_import", sheet_row_number: row,
        reagent_pct: v.reagent_pct, reagent_expiry: v.reagent_expiry, reagent_lot: v.reagent_lot, reagent_changed_at: v.reagent_changed_at,
        wash_pct: v.wash_pct, wash_expiry: v.wash_expiry, wash_lot: v.wash_lot, wash_changed_at: v.wash_changed_at,
        qc_pct: v.qc_pct, qc_expiry: v.qc_expiry, qc_lot: v.qc_lot, qc_changed_at: v.qc_changed_at,
        comment: v.comment, deprotein: v.deprotein, condition: v.condition, waste: v.waste,
        service_visit: v.service_visit, service_company: v.service_company, service_technician: v.service_technician,
        service_work: v.service_work, service_pm_performed: v.service_pm_performed,
        service_reagent_changed: v.service_reagent_changed, service_wash_changed: v.service_wash_changed, service_qc_changed: v.service_qc_changed,
      } });
      c.accepted("Logs");
    }
  }

  // --- รายงาน ---
  const sheets: Record<string, SheetCounts> = {};
  for (const name of scope) {
    const total = Math.max(0, fileOf(set, name).data.rowCount - 1);
    const mine = c.rejects.filter((x) => x.sheet === name);
    const rejectReasons: Record<string, number> = {};
    for (const x of mine) rejectReasons[x.reason] = (rejectReasons[x.reason] ?? 0) + 1;
    sheets[name] = { total, imported: c.importedCount(name), rejected: mine.length, rejectReasons };
    if (total !== sheets[name].imported + sheets[name].rejected) throw new Error(`นับแถวของชีต ${name} ไม่ครบ (ภายใน): ${total} ≠ ${sheets[name].imported} + ${sheets[name].rejected}`);
  }
  const flagCounts: Record<string, number> = {};
  for (const f of c.flags) flagCounts[f.type] = (flagCounts[f.type] ?? 0) + 1;
  const wardRows = [...wards.values()];
  const batchId = `${seed ? "seed" : "sheets"}-${set.manifest.exportedAt}`;
  const report: Report = {
    mode: "dry-run",
    batchId,
    exportedAt: set.manifest.exportedAt,
    timeZone: { machine: machineTimeZone, sheet: set.manifest.spreadsheetTimeZone },
    sheets,
    tables: seed
      ? { wards: wardRows.length, users: users.length, user_wards: userWards.length, import_raw: c.raw.length }
      : { wards: wardRows.length, users: users.length, reagent_status: status.length, audit_log: audit.length, import_raw: c.raw.length },
    passwords: { legacy_sha256: users.filter((u) => u.legacySha256 !== null).length, must_reset: users.filter((u) => u.legacySha256 === null).length },
    flagCounts,
    flags: c.flags,
    rejects: c.rejects,
    ...(seed ? { skippedSheets: SHEET_NAMES.filter((n) => !inScope(n)) } : {}),
  };
  return { batchId, wards: wardRows, users, userWards, status, audit, raw: c.raw, report };
}
