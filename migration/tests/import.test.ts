// M3: เทสต์ตัวนำเข้า (migration/import.ts + migration/lib/convert.ts) — ฐานทดสอบเป็น PGlite (ในหน่วยความจำ) ไม่ต่อ Neon/ชีตจริง
// รัน: node --test "migration/tests/*.test.ts"   (Node 24 รัน TypeScript ได้ตรง ๆ ไม่ต้องติดตั้งอะไรเพิ่ม)
// ต้องมี frontend/node_modules (npm ci ใน frontend/) เพราะใช้ PGlite และตัวช่วยเทสต์ของ M1
// ข้อมูลทั้งหมดเป็นค่าสมมติ: ตัวอักษรหลอก "ZZn" ใช้ตรวจว่าค่าส่วนตัวไม่หลุดเข้ารายงาน
process.env.TZ = "Asia/Bangkok"; // ตัวนำเข้าบังคับเวลาไทย (ตั้งก่อนใช้ Date ใด ๆ) — บน Windows ตั้งตัวแปรนี้ไม่ได้ ต้องตั้งโซนเวลาเครื่องเป็นไทย
if (Intl.DateTimeFormat().resolvedOptions().timeZone !== "Asia/Bangkok") {
  throw new Error("เทสต์นี้ต้องรันในโซนเวลา Asia/Bangkok: ตั้งโซนเวลาของเครื่อง (Windows: Settings > Time & language) เป็นเวลาไทยแล้วรันใหม่");
}

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { describe, it } from "node:test";
import vm from "node:vm";
import type { PGlite } from "@electric-sql/pglite";
import { newDb } from "../../frontend/src/test/pglite.ts";
import { loadSheetCode, parsePercentRaw } from "../lib/convert.ts";
import { connectFromEnv, describeError, ImportStop, renderReportText, runImport } from "../import.ts";
import type { DbRunner } from "../import.ts";

const ROOT = new URL("../../", import.meta.url);
const CODE_PATH = fileURLToPath(new URL("migration/legacy/Code.js", ROOT));
const M2_SCRIPT = new URL("migration/export-sheets.gs", ROOT);
const CODE = readFileSync(CODE_PATH, "utf8");

// ---------- ข้อมูลทดสอบ ----------
const RECORD_HEADERS = [
  "Timestamp", "Ward", "Worker", "Reagent (%)", "Reagent Expiry", "Wash (%)", "Wash Expiry", "QC (%)", "QC Expiry", "Comment", "Deprotein", "Condition", "Waste",
  "Reagent Lot", "Wash Lot", "QC Lot", "Reagent Changed At", "Wash Changed At", "QC Changed At",
  "Service Visit", "Service Company", "Service Technician", "Service Work", "Service PM Performed", "Service Reagent Changed", "Service Wash Changed", "Service QC Changed",
];
const LOG_HEADERS = [...RECORD_HEADERS, "Log ID", "Actor Username", "Actor Name", "Event Types", "Changes JSON", "Schema Version"];
const USER_HEADERS_NO_PW = ["Username", "FullName", "Role", "Active", "Ward", "Company"];
const D1 = new Date("2026-01-05T03:04:05.000Z");
const D2 = new Date("2026-02-06T10:00:00.000Z");
const EXPIRY = new Date("2026-12-31T17:00:00.000Z"); // = 1 ม.ค. 2027 ตามเวลา Asia/Bangkok

type CellIn = string | number | boolean | Date | { v: string | number | boolean | Date; f?: string };
type Rows = CellIn[][];
const rowFrom = (headers: string[], o: Record<string, CellIn>): CellIn[] => headers.map((h) => (h in o ? o[h] : ""));

function toSheetData(rows: Rows) {
  const columnCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const norm = (c: CellIn) => (c !== null && typeof c === "object" && !(c instanceof Date) ? { v: c.v, f: c.f ?? "" } : { v: c, f: "" });
  const grid = rows.map((r) => Array.from({ length: columnCount }, (_, i) => norm(r[i] ?? "")));
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);
  const type = (v: unknown) => (v instanceof Date ? "date" : v === "" ? "empty" : typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "string");
  return {
    rowCount: rows.length,
    columnCount,
    headers: (grid[0] ?? []).map((c) => String(iso(c.v)).trim()),
    values: grid.map((r) => r.map((c) => iso(c.v))),
    displayValues: grid.map((r) => r.map((c) => String(iso(c.v)))),
    formulas: grid.map((r) => r.map((c) => c.f)),
    numberFormats: grid.map((r) => r.map(() => "General")),
    valueTypes: grid.map((r) => r.map((c) => type(c.v))),
  };
}

interface ExportSpec { Wards?: Rows; Users?: Rows; Records?: Rows; Logs?: Rows }
function writeExport(spec: ExportSpec, o: { tz?: string; exportedAt?: string; perSheetTz?: Record<string, string> } = {}): string {
  const dir = mkdtempSync(path.join(tmpdir(), "m3-export-"));
  const exportedAt = o.exportedAt ?? "2026-11-29T00:00:00.000Z";
  const tz = o.tz ?? "Asia/Bangkok";
  const sheets: Record<string, { rowCount: number; columnCount: number }> = {};
  const missing: string[] = [];
  for (const name of ["Records", "Logs", "Users", "Wards"] as const) {
    const rows = spec[name];
    if (!rows) { missing.push(name); continue; }
    const data = toSheetData(rows);
    sheets[name] = { rowCount: data.rowCount, columnCount: data.columnCount };
    writeFileSync(path.join(dir, `${name.toLowerCase()}.json`), JSON.stringify({ sheet: name, exportedAt, spreadsheetTimeZone: o.perSheetTz?.[name] ?? tz, data }));
  }
  writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ exportedAt, spreadsheetTimeZone: tz, missingSheets: missing, otherSheetsIgnored: [], droppedColumns: {}, sheets }));
  return dir;
}

// ข้อมูลที่ "สกปรก" ครบทุกกรณีของแผน
function messySpec(): ExportSpec {
  const wards: Rows = [["Ward"], ["NICU"], ["ICU"], ["icu"], [""]];
  const users: Rows = [
    USER_HEADERS_NO_PW,
    ["u_admin", "ผู้ดูแลสมมติ-ZZ1", "admin", "TRUE", "", ""],
    ["u_nurse", "พยาบาลสมมติ-ZZ2", "nurse", "", "NICU", ""],
    ["u_tech", "ช่างสมมติ-ZZ3", "Technician", "no", "NICU", "TESTCO"],
    ["U_NURSE", "ซ้ำสมมติ-ZZ6", "nurse", "TRUE", "NICU", ""],
    ["u_x", "คนอื่นสมมติ-ZZ7", "ward", "maybe", "OR-X", ""],
    ["", "ไม่มีชื่อผู้ใช้-ZZ8", "nurse", "TRUE", "NICU", ""],
  ];
  const records: Rows = [
    RECORD_HEADERS,
    rowFrom(RECORD_HEADERS, { Timestamp: D1, Ward: "NICU", Worker: "old-ZZ4", "Reagent (%)": 10, Comment: "comment-ZZ5" }), // แถวเก่าของ NICU (ถูกแทนที่)
    rowFrom(RECORD_HEADERS, { Timestamp: D1, Ward: "ICU", Worker: "w", "Reagent (%)": 0.42, "Wash (%)": 1, "QC (%)": "abc", "Reagent Expiry": "05/12/2026", Waste: "อื่น ๆ" }),
    rowFrom(RECORD_HEADERS, { Timestamp: D2, Ward: "NICU", Worker: "last-ZZ9", "Reagent (%)": 90.123, "Wash (%)": { v: 84, f: "=B2*2" }, "QC (%)": 150, "Reagent Expiry": "31/12/2026", Waste: "ทิ้ง Waste" }),
    rowFrom(RECORD_HEADERS, { Timestamp: "", Ward: "OR-X", "Reagent (%)": 10 }),
    new Array(RECORD_HEADERS.length).fill(""),
  ];
  const logs: Rows = [
    LOG_HEADERS,
    rowFrom(LOG_HEADERS, { Timestamp: D1, Ward: "NICU", Worker: "wk-ZZ4", "Reagent (%)": 42, "Log ID": "L-1", "Actor Username": "u_nurse", "Actor Name": "n", "Event Types": '["status_update"]', "Changes JSON": '[{"field":"reagent","before":"","after":42}]', "Schema Version": 2 }),
    rowFrom(LOG_HEADERS, { Timestamp: D2, Ward: "ICU", "Log ID": "L-1", "Changes JSON": "{bad", Comment: "c-ZZ5" }),
    rowFrom(LOG_HEADERS, { Timestamp: "05/12/2026 10:00", Ward: "ICU", "Log ID": "", "Event Types": "" }),
    rowFrom(LOG_HEADERS, { Timestamp: "", Ward: "ICU" }),
    rowFrom(LOG_HEADERS, { Timestamp: D1, Ward: "OR-Y", "Log ID": "L-9" }),
  ];
  return { Wards: wards, Users: users, Records: records, Logs: logs };
}

// ---------- ตัวช่วยฐานข้อมูล ----------
function runnerOf(db: PGlite): DbRunner {
  return {
    query: (sql, params) => db.query(sql, params) as Promise<{ rows: Record<string, unknown>[] }>,
    transaction: (fn) => db.transaction((tx) => fn({ query: (sql, params) => tx.query(sql, params) as Promise<{ rows: Record<string, unknown>[] }> })),
  };
}
const untouchable: DbRunner = {
  query: () => { throw new Error("DB_TOUCHED"); },
  transaction: () => { throw new Error("DB_TOUCHED"); },
};
async function counts(db: PGlite): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of ["wards", "users", "reagent_status", "audit_log", "import_raw"]) out[t] = Number((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);
  return out;
}
async function withDb<T>(fn: (db: PGlite) => Promise<T>): Promise<T> {
  const db = await newDb();
  try { return await fn(db); } finally { await db.close(); }
}
const flagsOf = (report: { flags: { type: string; sheet: string; row: number; column?: string; detail?: string }[] }, type: string) => report.flags.filter((f) => f.type === type);
const stopCode = (code: string) => (e: unknown) => e instanceof ImportStop && e.code === code;

// ---------- 1) แปลง ----------
describe("แปลงข้อมูลตรงกับที่เว็บเดิมแสดง (ใช้ Code.js ตัวจริง)", () => {
  it("① ตัวแปลง % ดิบ (ก่อนคูณ 100) ตรงกับ parseAnyNum_ ของ Code.js ในทุกค่าทดสอบ", () => {
    const ctx = vm.createContext({});
    vm.runInContext(CODE, ctx);
    const parse = (ctx as unknown as Record<string, (v: unknown) => number | null>).parseAnyNum_;
    const inputs: unknown[] = [0, 0.42, 1, 42, 100, 150, -3, "42", "0,5", "42%", "abc", "", null, undefined, " 7 ", "1e2", true];
    for (const v of inputs) {
      const raw = parsePercentRaw(v);
      const expected = parse(v);
      const scaled = raw !== null && raw > 0 && raw <= 1 ? Math.round(raw * 100) : raw;
      assert.equal(scaled, expected, `ค่า ${JSON.stringify(v)}`);
    }
  });

  it("แถวสุดท้ายของหอใน Records = สถานะที่เว็บเดิมแสดง และฐานเก็บค่าตรงกัน (% 90 วันหมดอายุไม่เลื่อน)", async () => {
    await withDb(async (db) => {
      const r = await runImport({ inputDir: writeExport(messySpec()), apply: true, db: runnerOf(db) });
      assert.equal(r.status, "imported");
      const nicu = await db.query<Record<string, unknown>>("SELECT s.*, w.name FROM reagent_status s JOIN wards w ON w.id = s.ward_id WHERE w.name = 'NICU'");
      assert.equal(nicu.rows.length, 1);
      assert.equal(nicu.rows[0].worker, "last-ZZ9"); // แถวสุดท้าย (getLastRecord_ วนจากท้าย)
      assert.equal(Number(nicu.rows[0].reagent_pct), 90.12);
      assert.equal(nicu.rows[0].reagent_expiry, null); // '31/12/2026' อ่านเป็นวันที่ไม่ได้ → NULL + ธง
      assert.equal(nicu.rows[0].waste, "ทิ้ง Waste");
      const icu = await db.query<Record<string, unknown>>("SELECT s.reagent_expiry::text AS e, s.reagent_pct FROM reagent_status s JOIN wards w ON w.id = s.ward_id WHERE w.name = 'ICU'");
      assert.equal(icu.rows[0].e, "2026-05-12"); // '05/12/2026' ที่เว็บแสดงเป็นเดือน/วัน → นำเข้าตามที่เว็บแสดง + ธง text_date
    });
  });

  it("วันหมดอายุที่เป็นวันที่จริง (เที่ยงคืนเวลาไทย) ไม่เลื่อน 1 วัน", async () => {
    const spec = messySpec();
    (spec.Records as Rows)[1] = rowFrom(RECORD_HEADERS, { Timestamp: D1, Ward: "NICU", "Reagent (%)": 5, "Reagent Expiry": EXPIRY });
    (spec.Records as Rows).splice(3, 1); // ตัดแถว NICU ตัวสุดท้ายออก ให้แถวที่ 2 เป็นผู้ชนะ
    await withDb(async (db) => {
      await runImport({ inputDir: writeExport(spec), apply: true, db: runnerOf(db) });
      const r = await db.query<{ e: string }>("SELECT s.reagent_expiry::text AS e FROM reagent_status s JOIN wards w ON w.id = s.ward_id WHERE w.name = 'NICU'");
      assert.equal(r.rows[0].e, "2027-01-01");
    });
  });
});

// ---------- 2) ธงและรายงาน ----------
describe("ธงรายงานคุณภาพข้อมูล", () => {
  it("② % กำกวม (0 < ค่าดิบ ≤ 1 รวม 1 และ 0.42) ถูกทำเครื่องหมาย พร้อมค่าที่นำเข้า (= ค่าที่เว็บแสดง)", async () => {
    const r = await runImport({ inputDir: writeExport(messySpec()), apply: false });
    const f = flagsOf(r.report, "pct_ambiguous");
    const cols = f.map((x) => `${x.sheet}:${x.row}:${x.column}`).sort();
    assert.deepEqual(cols, ["Records:3:Reagent (%)", "Records:3:Wash (%)"]);
    const reagent = f.find((x) => x.sheet === "Records" && x.row === 3 && x.column === "Reagent (%)");
    assert.match(String(reagent?.detail), /0\.42/);
    assert.match(String(reagent?.detail), /42/); // ค่าที่นำเข้า
    const wash = f.find((x) => x.sheet === "Records" && x.row === 3 && x.column === "Wash (%)");
    assert.match(String(wash?.detail), /100/); // 1 → เว็บแสดง 100 (ต้องให้เจ้าของตรวจ)
  });

  it("③ % นอกช่วง → NULL + ธง และค่าดิบยังอยู่ใน import_raw; อ่านไม่ได้ → NULL + ธง; เกิน 2 ตำแหน่งทศนิยม → ธง", async () => {
    await withDb(async (db) => {
      const r = await runImport({ inputDir: writeExport(messySpec()), apply: true, db: runnerOf(db) });
      assert.deepEqual(flagsOf(r.report, "pct_out_of_range").map((x) => `${x.sheet}:${x.row}:${x.column}`), ["Records:4:QC (%)"]);
      assert.deepEqual(flagsOf(r.report, "pct_unparseable").map((x) => `${x.sheet}:${x.row}:${x.column}`), ["Records:3:QC (%)"]);
      assert.deepEqual(flagsOf(r.report, "pct_rounded").map((x) => `${x.sheet}:${x.row}:${x.column}`), ["Records:4:Reagent (%)"]);
      // ค่าดิบ (150) ยังเก็บใน import_raw แม้ช่องในตารางหลักเป็น NULL
      const raw = await db.query<{ raw: Record<string, unknown> }>("SELECT raw FROM import_raw WHERE sheet = 'Records' AND row_number = 4");
      assert.equal(raw.rows[0].raw["QC (%)"], 150);
      const nicu = await db.query<{ q: string | null; r: string }>("SELECT s.qc_pct AS q, s.reagent_pct AS r FROM reagent_status s JOIN wards x ON x.id = s.ward_id WHERE x.name = 'NICU'");
      assert.equal(nicu.rows[0].q, null);
      assert.equal(Number(nicu.rows[0].r), 90.12);
      const icu = await db.query<{ q: string | null; w: string | null; r: string }>("SELECT s.qc_pct AS q, s.wash_pct AS w, s.reagent_pct AS r FROM reagent_status s JOIN wards x ON x.id = s.ward_id WHERE x.name = 'ICU'");
      assert.equal(icu.rows[0].q, null);
      assert.equal(Number(icu.rows[0].w), 100); // 1 → เว็บแสดง 100
      assert.equal(Number(icu.rows[0].r), 42);
    });
  });

  it("④ เซลล์วันที่ที่ค่าดิบเป็นข้อความ ติดธง text_date ทุกเซลล์ (รวม 05/12/2026 ที่แปลงได้) พร้อมค่าดิบคู่ค่าที่แปลง; วันที่จริงไม่ติดธง", async () => {
    const r = await runImport({ inputDir: writeExport(messySpec()), apply: false });
    const f = flagsOf(r.report, "text_date");
    const keys = f.map((x) => `${x.sheet}:${x.row}:${x.column}`).sort();
    assert.deepEqual(keys, ["Logs:4:Timestamp", "Records:3:Reagent Expiry", "Records:4:Reagent Expiry"].sort());
    const conv = f.find((x) => x.row === 3 && x.sheet === "Records");
    assert.match(String(conv?.detail), /05\/12\/2026/);
    assert.match(String(conv?.detail), /2026-05-12/);
    const bad = f.find((x) => x.row === 4 && x.sheet === "Records");
    assert.match(String(bad?.detail), /31\/12\/2026/);
    assert.equal(flagsOf(r.report, "date_unreadable").length, 1); // 31/12/2026 อ่านเป็นวันที่ไม่ได้ → NULL
    assert.ok(!f.some((x) => x.row === 2 && x.sheet === "Records")); // แถว 2 เป็นวันที่จริง
  });

  it("⑤ Timestamp ว่าง/อ่านไม่ได้ → ปฏิเสธแถวพร้อมเหตุผล (นับให้ครบ) และค่าดิบยังอยู่ใน import_raw", async () => {
    await withDb(async (db) => {
      const r = await runImport({ inputDir: writeExport(messySpec()), apply: true, db: runnerOf(db) });
      const rejectsOf = (sheet: string) => r.report.rejects.filter((x) => x.sheet === sheet).map((x) => `${x.row}:${x.reason}`).sort();
      assert.ok(rejectsOf("Records").includes("5:timestamp_empty"), rejectsOf("Records").join(","));
      assert.ok(rejectsOf("Logs").includes("5:timestamp_empty"));
      const raw = await db.query("SELECT 1 FROM import_raw WHERE sheet = 'Records' AND row_number = 5");
      assert.equal(raw.rows.length, 1);
    });
    const spec = messySpec();
    (spec.Logs as Rows)[2] = rowFrom(LOG_HEADERS, { Timestamp: "ไม่ใช่วันที่", Ward: "ICU", "Log ID": "L-2" });
    const r2 = await runImport({ inputDir: writeExport(spec), apply: false });
    assert.ok(r2.report.rejects.some((x) => x.sheet === "Logs" && x.row === 3 && x.reason === "timestamp_unreadable"));
  });

  it("⑥ Waste แปลก → ธง (ไม่แสดงค่า) และนำเข้าเป็นค่าเริ่มต้น แถวยังอยู่ ค่าเดิมเก็บใน import_raw", async () => {
    await withDb(async (db) => {
      const r = await runImport({ inputDir: writeExport(messySpec()), apply: true, db: runnerOf(db) });
      const f = flagsOf(r.report, "waste_unknown");
      assert.deepEqual(f.map((x) => `${x.sheet}:${x.row}`), ["Records:3"]);
      assert.ok(!JSON.stringify(f).includes("อื่น ๆ"));
      const s = await db.query<{ waste: string }>("SELECT s.waste FROM reagent_status s JOIN wards w ON w.id = s.ward_id WHERE w.name = 'ICU'");
      assert.equal(s.rows[0].waste, "ไม่ได้ทิ้ง Waste");
      const raw = await db.query<{ raw: Record<string, unknown> }>("SELECT raw FROM import_raw WHERE sheet = 'Records' AND row_number = 3");
      assert.equal(raw.rows[0].raw["Waste"], "อื่น ๆ");
    });
  });

  it("⑦ หอซ้ำใน Records: ใช้แถวสุดท้าย + ธง (แถวก่อนหน้าถูกแทนที่และนับเป็นปฏิเสธพร้อมเหตุผล); เซลล์สูตรติดธง", async () => {
    const r = await runImport({ inputDir: writeExport(messySpec()), apply: false });
    const dup = flagsOf(r.report, "records_duplicate_ward");
    assert.equal(dup.length, 1);
    assert.match(String(dup[0].detail), /NICU/);
    assert.ok(r.report.rejects.some((x) => x.sheet === "Records" && x.row === 2 && x.reason === "superseded_by_later_row"));
    const formula = flagsOf(r.report, "formula_cell");
    assert.deepEqual(formula.map((x) => `${x.sheet}:${x.row}:${x.column}`), ["Records:4:Wash (%)"]);
  });

  it("แถวผู้ชนะของหอถูกปฏิเสธ (Timestamp เสีย) → ธง winner_rejected ไม่ถอยไปใช้แถวเก่าเงียบ ๆ", async () => {
    const spec = messySpec();
    (spec.Records as Rows).push(rowFrom(RECORD_HEADERS, { Timestamp: "เสีย", Ward: "ICU", "Reagent (%)": 1 }));
    await withDb(async (db) => {
      const r = await runImport({ inputDir: writeExport(spec), apply: true, db: runnerOf(db) });
      assert.ok(flagsOf(r.report, "winner_rejected").some((x) => String(x.detail).includes("ICU")));
      const has = await db.query("SELECT 1 FROM reagent_status s JOIN wards w ON w.id = s.ward_id WHERE w.name = 'ICU'");
      assert.equal(has.rows.length, 0);
    });
  });

  it("⑧ หอนอกชีต Wards ถูกสร้าง (in_wards_sheet=false) + ธง; หอซ้ำ (ไม่สนตัวพิมพ์) ในชีต Wards ติดธง", async () => {
    await withDb(async (db) => {
      const r = await runImport({ inputDir: writeExport(messySpec()), apply: true, db: runnerOf(db) });
      const w = await db.query<{ name: string; in_wards_sheet: boolean }>("SELECT name, in_wards_sheet FROM wards ORDER BY name");
      assert.deepEqual(w.rows.map((x) => `${x.name}:${x.in_wards_sheet}`), ["ICU:true", "NICU:true", "OR-X:false", "OR-Y:false"]);
      const names = flagsOf(r.report, "ward_not_in_wards_sheet").map((x) => String(x.detail));
      assert.ok(names.some((n) => n.includes("OR-X")) && names.some((n) => n.includes("OR-Y")));
      assert.equal(flagsOf(r.report, "ward_duplicate_in_wards_sheet").length, 1);
    });
  });

  it("⑨ ผู้ใช้: ทุกคน must_reset ไม่มีรหัส/แฮช; role แปลก/Active ว่าง/username ซ้ำ/ว่าง ถูกรายงาน", async () => {
    await withDb(async (db) => {
      const r = await runImport({ inputDir: writeExport(messySpec()), apply: true, db: runnerOf(db) });
      const u = await db.query<Record<string, unknown>>("SELECT * FROM users ORDER BY username_key");
      assert.deepEqual(u.rows.map((x) => x.username), ["u_admin", "u_nurse", "u_tech", "u_x"]);
      for (const x of u.rows) {
        assert.equal(x.password_state, "must_reset");
        assert.equal(x.password_hash, null);
        assert.equal(x.legacy_sha256, null);
      }
      const by = Object.fromEntries(u.rows.map((x) => [x.username as string, x]));
      assert.equal(by.u_admin.role, "admin");
      assert.equal(by.u_tech.role, "technician");
      assert.equal(by.u_tech.active, false); // Active = "no"
      assert.equal(by.u_nurse.role, "ward");
      assert.equal(by.u_nurse.role_raw, "nurse");
      assert.equal(by.u_nurse.active, true); // Active ว่าง = ใช้งานได้ (Q-B4)
      assert.equal(by.u_x.active, true);
      assert.equal(by.u_tech.company, "TESTCO");
      assert.equal(flagsOf(r.report, "active_empty").length, 1);
      assert.equal(flagsOf(r.report, "active_unrecognized").length, 1);
      assert.equal(flagsOf(r.report, "role_unrecognized").length, 1); // nurse (ส่วน admin / technician / ward รู้จัก)
      const rej = r.report.rejects.filter((x) => x.sheet === "Users").map((x) => `${x.row}:${x.reason}`).sort();
      assert.deepEqual(rej, ["5:username_duplicate", "7:username_empty"]);
      // ผู้ใช้ผูกหอได้ และ audit_log ผูกผู้ทำรายการได้
      const a = await db.query<{ actor_user_id: number | null }>("SELECT actor_user_id FROM audit_log WHERE sheet_row_number = 2");
      assert.notEqual(a.rows[0].actor_user_id, null);
    });
  });

  it("⑩ Log: ID ซ้ำ → legacy-<แถว> + ธง; Changes JSON เสีย → [] + ธง; Log ID ว่าง → legacy-<แถว>; Event Types ว่าง → ค่าที่เว็บ derive", async () => {
    await withDb(async (db) => {
      const r = await runImport({ inputDir: writeExport(messySpec()), apply: true, db: runnerOf(db) });
      const ids = await db.query<{ id: string; sheet_row_number: number; changes: unknown; event_types: string[]; source: string; is_legacy: boolean }>("SELECT id, sheet_row_number, changes, event_types, source, is_legacy FROM audit_log ORDER BY sheet_row_number");
      assert.deepEqual(ids.rows.map((x) => x.id), ["L-1", "legacy-3", "legacy-4", "L-9"]);
      assert.deepEqual(ids.rows[1].changes, []);
      assert.ok(ids.rows[0].changes && Array.isArray(ids.rows[0].changes) && (ids.rows[0].changes as unknown[]).length === 1);
      assert.deepEqual(ids.rows[0].event_types, ["status_update"]);
      assert.ok(ids.rows[2].event_types.length >= 1);
      assert.ok(ids.rows.every((x) => x.source === "sheet_import"));
      assert.deepEqual(flagsOf(r.report, "log_id_duplicate").map((x) => x.row), [3]);
      assert.deepEqual(flagsOf(r.report, "changes_json_invalid").map((x) => x.row), [3]);
    });
  });

  it("⑪ ทุกแถวถูกนับ: ต่อชีต แถวข้อมูล = นำเข้า + ปฏิเสธ (มีเหตุผลทุกแถว) รวมแถวว่าง", async () => {
    const r = await runImport({ inputDir: writeExport(messySpec()), apply: false });
    const s = r.report.sheets;
    assert.deepEqual([s.Wards.total, s.Wards.imported, s.Wards.rejected], [4, 2, 2]); // icu ซ้ำ 1 + แถวว่าง 1
    assert.deepEqual([s.Users.total, s.Users.imported, s.Users.rejected], [6, 4, 2]);
    assert.deepEqual([s.Records.total, s.Records.imported, s.Records.rejected], [5, 2, 3]); // NICU แถวแรกถูกแทนที่, OR-X Timestamp ว่าง, แถวว่าง
    assert.deepEqual([s.Logs.total, s.Logs.imported, s.Logs.rejected], [5, 4, 1]);
    for (const name of Object.keys(s)) assert.equal(s[name].total, s[name].imported + s[name].rejected, name);
    assert.equal(r.report.rejects.length, 2 + 2 + 3 + 1);
    assert.ok(r.report.rejects.every((x) => typeof x.reason === "string" && x.reason.length > 0));
  });
});

// ---------- 3) หยุดก่อนเขียนเมื่อผิดเงื่อนไข ----------
describe("หยุดทันที (ก่อนแตะฐาน) เมื่อไม่ปลอดภัย", () => {
  it("⑫ เวลาเครื่องไม่ใช่ Asia/Bangkok → หยุด ทั้งซ้อมแห้งและเขียนจริง ไม่แตะฐาน", async () => {
    const dir = writeExport(messySpec());
    for (const apply of [false, true]) {
      await assert.rejects(runImport({ inputDir: dir, apply, db: untouchable, machineTimeZone: "UTC" }), stopCode("machine_timezone"));
    }
  });

  it("⑬ เวลาประจำชีตในไฟล์ส่งออก (ไฟล์ใดไฟล์หนึ่งหรือ manifest) ไม่ใช่ Asia/Bangkok → หยุด", async () => {
    await assert.rejects(runImport({ inputDir: writeExport(messySpec(), { tz: "America/Los_Angeles" }), apply: false }), stopCode("sheet_timezone"));
    await assert.rejects(runImport({ inputDir: writeExport(messySpec(), { perSheetTz: { Logs: "UTC" } }), apply: false }), stopCode("sheet_timezone"));
  });

  it("⑭ พบคอลัมน์ Password (สะกด/ตัวพิมพ์/ช่องว่างแบบใดก็ได้ ในชีตใดก็ได้) → หยุดและรายงาน ไม่แตะฐาน ไม่มีค่ารหัสในข้อความ", async () => {
    for (const header of ["Password", "password ", " PASSWORD", "PassWord", "Old_Password_Hash"]) {
      const spec = messySpec();
      spec.Users = [["Username", header, "FullName", "Role", "Active", "Ward", "Company"], ["u1", "pw-SECRET-ZZ0", "n", "nurse", "TRUE", "NICU", ""]];
      await assert.rejects(runImport({ inputDir: writeExport(spec), apply: true, db: untouchable }), (e: unknown) => {
        assert.ok(e instanceof ImportStop && e.code === "password_column_present");
        assert.ok(!String(e.message).includes("pw-SECRET-ZZ0"));
        return true;
      });
    }
    const spec2 = messySpec();
    (spec2.Logs as Rows)[0] = [...LOG_HEADERS, "Password "];
    await assert.rejects(runImport({ inputDir: writeExport(spec2), apply: false }), stopCode("password_column_present"));
  });

  it("ชีตที่ขาด / หัวคอลัมน์หลักของ Records-Logs ขาด / ไฟล์เสีย → หยุดพร้อมรหัสเหตุผล", async () => {
    const noWards = messySpec();
    delete noWards.Wards;
    await assert.rejects(runImport({ inputDir: writeExport(noWards), apply: false }), stopCode("missing_sheets"));
    const noHeader = messySpec();
    noHeader.Records = [RECORD_HEADERS.filter((h) => h !== "Reagent Lot"), ...(noHeader.Records as Rows).slice(1).map((r) => r.filter((_, i) => RECORD_HEADERS[i] !== "Reagent Lot"))];
    await assert.rejects(runImport({ inputDir: writeExport(noHeader), apply: false }), stopCode("required_headers_missing"));
    const dir = writeExport(messySpec());
    writeFileSync(path.join(dir, "logs.json"), "{ไม่ใช่ json");
    await assert.rejects(runImport({ inputDir: dir, apply: false }), stopCode("bad_export_file"));
  });
});

// ---------- 4) เขียนฐานอย่างปลอดภัย ----------
describe("เขียนฐาน: ซ้อมแห้งเป็นค่าเริ่มต้น, ทำซ้ำได้, ทั้งก้อนหรือไม่เลย", () => {
  it("⑮ ซ้อมแห้ง (ค่าเริ่มต้น) ไม่แตะฐานเลยแม้ส่ง db มา และให้รายงานครบ", async () => {
    const r = await runImport({ inputDir: writeExport(messySpec()), apply: false, db: untouchable });
    assert.equal(r.status, "dry-run");
    assert.equal(r.report.mode, "dry-run");
    assert.ok(r.report.tables.wards > 0 && r.report.tables.audit_log > 0);
    // ไม่ระบุ apply เลย = ซ้อมแห้ง
    const r2 = await runImport({ inputDir: writeExport(messySpec()), db: untouchable } as never);
    assert.equal(r2.status, "dry-run");
  });

  it("⑯ รันซ้ำด้วยไฟล์ส่งออกเดิม → ไม่ซ้ำข้อมูล (already_imported) ; ไฟล์ส่งออกคนละชุด → หยุด target_not_empty", async () => {
    await withDb(async (db) => {
      const dir = writeExport(messySpec());
      const first = await runImport({ inputDir: dir, apply: true, db: runnerOf(db) });
      assert.equal(first.status, "imported");
      const after1 = await counts(db);
      assert.deepEqual(after1, { wards: 4, users: 4, reagent_status: 2, audit_log: 4, import_raw: after1.import_raw });
      const second = await runImport({ inputDir: dir, apply: true, db: runnerOf(db) });
      assert.equal(second.status, "already_imported");
      assert.deepEqual(await counts(db), after1);
      await assert.rejects(runImport({ inputDir: writeExport(messySpec(), { exportedAt: "2026-12-01T00:00:00.000Z" }), apply: true, db: runnerOf(db) }), stopCode("target_not_empty"));
      assert.deepEqual(await counts(db), after1);
    });
  });

  it("ตารางที่มีข้อมูลอยู่แล้วโดยไม่ใช่การนำเข้านี้ → หยุด ไม่เขียนทับ", async () => {
    await withDb(async (db) => {
      await db.query("INSERT INTO wards(name) VALUES ('มีอยู่แล้ว')");
      await assert.rejects(runImport({ inputDir: writeExport(messySpec()), apply: true, db: runnerOf(db) }), stopCode("target_not_empty"));
      assert.equal((await counts(db)).wards, 1);
    });
  });

  it("⑰ ทั้งก้อนหรือไม่เลย: ล้มกลางทาง (ตอนเขียน audit_log) → ย้อนทั้งหมด ตารางว่าง แล้วรันใหม่ผ่าน", async () => {
    await withDb(async (db) => {
      const base = runnerOf(db);
      const failing: DbRunner = {
        query: base.query,
        transaction: (fn) => base.transaction((tx) => fn({ query: (sql, p) => (sql.includes("INSERT INTO audit_log") ? Promise.reject(new Error("จำลองฐานล้ม")) : tx.query(sql, p)) })),
      };
      await assert.rejects(runImport({ inputDir: writeExport(messySpec()), apply: true, db: failing }), /จำลองฐานล้ม/);
      assert.deepEqual(await counts(db), { wards: 0, users: 0, reagent_status: 0, audit_log: 0, import_raw: 0 });
      const ok = await runImport({ inputDir: writeExport(messySpec()), apply: true, db: base });
      assert.equal(ok.status, "imported");
    });
  });

  it("⑱ ฐานไม่ปฏิเสธอะไรที่ตัวนำเข้ายอมรับ แม้ข้อมูลสกปรก/ชื่อคอลัมน์ที่เจ้าของเพิ่มเอง (ID, No, QC, Lot) → รายงานก่อน ไม่ทำให้ทั้งชุดล้ม", async () => {
    const spec = messySpec();
    const extra = ["ID", "No", "QC", "Lot", "หมายเหตุ", "Ward"]; // 'Ward' ซ้ำกับหัวเดิม
    spec.Logs = (spec.Logs as Rows).map((r, i) => (i === 0 ? [...r, ...extra] : [...r, i, i, i, i, "x", "dup"]));
    await withDb(async (db) => {
      const r = await runImport({ inputDir: writeExport(spec), apply: true, db: runnerOf(db) });
      assert.equal(r.status, "imported");
      assert.deepEqual(flagsOf(r.report, "short_column_name").map((x) => x.detail).sort(), ["ID", "Lot", "No", "QC"]);
      assert.ok(flagsOf(r.report, "unknown_column").length >= 5);
      assert.equal(flagsOf(r.report, "duplicate_header").length, 1);
      const raw = await db.query<{ raw: Record<string, unknown> }>("SELECT raw FROM import_raw WHERE sheet = 'Logs' AND row_number = 2");
      const keys = Object.keys(raw.rows[0].raw);
      assert.ok(keys.includes("หมายเหตุ"));
      assert.ok(!keys.some((k) => /^[A-Za-z]{1,3}$/.test(k))); // ไม่มีคีย์ตัวอักษรล้วน (ถูกเปลี่ยนชื่อ ไม่ให้ CHECK ของ M1 ปฏิเสธ)
      assert.ok(!keys.some((k) => /password/i.test(k)));
      // ข้อมูลหลักยังนำเข้าครบเหมือนเดิม
      assert.equal((await counts(db)).audit_log, 4);
    });
  });

  it("import_raw ไม่มีค่ารหัส/แฮช และเก็บคีย์ตามหัวคอลัมน์ที่ตัดช่องว่างแล้ว", async () => {
    const spec = messySpec();
    (spec.Records as Rows)[0] = RECORD_HEADERS.map((h) => ` ${h} `);
    await withDb(async (db) => {
      await runImport({ inputDir: writeExport(spec), apply: true, db: runnerOf(db) });
      const all = await db.query<{ t: string }>("SELECT raw::text AS t FROM import_raw");
      const text = all.rows.map((x) => x.t).join("\n");
      assert.ok(!/password/i.test(text));
      const one = await db.query<{ raw: Record<string, unknown> }>("SELECT raw FROM import_raw WHERE sheet = 'Records' AND row_number = 2");
      assert.ok("Reagent (%)" in one.rows[0].raw && !(" Reagent (%) " in one.rows[0].raw));
    });
  });
});

// ---------- 5) ความลับและความเป็นส่วนตัว ----------
describe("ไม่มีความลับ/ค่าส่วนตัวหลุดออกนอกที่ควร", () => {
  it("⑲ รายงาน (JSON และข้อความ) ไม่มีชื่อผู้ใช้ ชื่อ-สกุล ชื่อผู้บันทึก ข้อความ comment รหัส หรือ connection string", async () => {
    const SECRET_URL = "postgres://zz_user:ZZSECRETPW@zz-host.example/zzdb";
    await withDb(async (db) => {
      const r = await runImport({ inputDir: writeExport(messySpec()), apply: true, db: runnerOf(db), env: { MIGRATION_DATABASE_URL: SECRET_URL } } as never);
      const text = JSON.stringify(r.report) + "\n" + renderReportText(r.report);
      for (const forbidden of ["u_admin", "u_nurse", "u_tech", "u_x", "U_NURSE", "ZZ1", "ZZ2", "ZZ3", "ZZ4", "ZZ5", "ZZ6", "ZZ7", "ZZ8", "ZZ9", "TESTCO", "ZZSECRETPW", "zz-host", "postgres://"]) {
        assert.ok(!text.includes(forbidden), `รายงานมี ${forbidden}`);
      }
      assert.ok(text.includes("text_date"));
    });
  });

  it("⑳ เขียนจริงต้องมี MIGRATION_DATABASE_URL ใน environment: ไม่มี → หยุด; มีแต่ติดต่อไม่ได้ → ข้อความไม่เปิดเผย URL/รหัส", async () => {
    await assert.rejects(connectFromEnv({}), stopCode("connection_env_missing"));
    const secret = "postgres://zz_user:ZZSECRETPW2@zz-host2.example:1/zzdb";
    await assert.rejects(connectFromEnv({ MIGRATION_DATABASE_URL: secret }), (e: unknown) => {
      const msg = String(e instanceof Error ? e.message : e) + String((e as { stack?: string }).stack ?? "");
      assert.ok(!msg.includes("ZZSECRETPW2") && !msg.includes("zz-host2") && !msg.includes("postgres://"), msg);
      return true;
    });
  });

  it("โค้ดตัวนำเข้า/ตัวแปลงไม่เรียกเครือข่าย ไม่มี connection string ฝัง และไม่ใช้เวลาท้องถิ่นเองนอกจาก Code.js", () => {
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const f of ["import.ts", "lib/convert.ts"]) {
      const code = strip(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
      assert.ok(!/postgres(ql)?:\/\//i.test(code), `${f} มี connection string`);
      assert.ok(!/\bfetch\s*\(|node:https?|node:net|XMLHttpRequest|WebSocket/.test(code), `${f} เรียกเครือข่าย`);
      assert.ok(!/console\.(log|error|warn|info)\([^)]*(MIGRATION_DATABASE_URL|connectionString|process\.env)/.test(code), `${f} พิมพ์ค่า env`);
    }
  });
});

// ---------- 6) เข้ากับไฟล์ที่ M2 ส่งออกจริง (ข้ามถ้าไม่มี M2) ----------
describe("อ่านไฟล์ที่สคริปต์ส่งออก M2 สร้างจริง", { skip: !existsSync(M2_SCRIPT) }, () => {
  it("รันสคริปต์ M2 (ในตัวจำลอง) → ตัวนำเข้าอ่านผลได้ และนับแถวตรงกับต้นฉบับ", async () => {
    const spec = messySpec();
    const sheetsData = Object.entries(spec).map(([name, rows]) => [name, toSheetData(rows as Rows)] as const);
    const mkRange = (d: ReturnType<typeof toSheetData>, r0: number, c0: number, nr: number, nc: number) => {
      const slice = (a: unknown[][]) => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => a[r0 - 1 + i]?.[c0 - 1 + j] ?? ""));
      // ค่าดิบที่เป็นวันที่ต้องส่งเป็น Date เหมือน getValues จริง
      const raw = d.values.map((row, ri) => row.map((v, ci) => (d.valueTypes[ri][ci] === "date" ? new Date(String(v)) : v)));
      return { getValues: () => slice(raw), getDisplayValues: () => slice(d.displayValues), getFormulas: () => slice(d.formulas), getNumberFormats: () => slice(d.numberFormats) };
    };
    const files: { name: string; content: string }[] = [];
    const sheetObj = (name: string, d: ReturnType<typeof toSheetData>) => ({ getName: () => name, getLastRow: () => d.rowCount, getLastColumn: () => d.columnCount, getRange: (r: number, c: number, nr = 1, nc = 1) => mkRange(d, r, c, nr, nc) });
    const ss = {
      getSheets: () => sheetsData.map(([n, d]) => sheetObj(n, d)),
      getSheetByName: (n: string) => { const f = sheetsData.find(([x]) => x === n); return f ? sheetObj(n, f[1]) : null; },
      getSpreadsheetTimeZone: () => "Asia/Bangkok",
    };
    const sandbox = {
      SpreadsheetApp: { openById: () => ss },
      PropertiesService: { getScriptProperties: () => ({ getProperty: () => "FAKE-ID" }) },
      DriveApp: { createFolder: () => ({ createFile: (name: string, content: string) => files.push({ name, content }) }) },
      MimeType: { PLAIN_TEXT: "text/plain" },
      Logger: { log: () => undefined },
    };
    const ctx = vm.createContext(sandbox);
    vm.runInContext(readFileSync(M2_SCRIPT, "utf8"), ctx);
    (ctx as unknown as { exportSheetsToPrivateDrive: () => void }).exportSheetsToPrivateDrive();
    const dir = mkdtempSync(path.join(tmpdir(), "m3-from-m2-"));
    mkdirSync(dir, { recursive: true });
    for (const f of files) writeFileSync(path.join(dir, f.name), f.content);
    const r = await runImport({ inputDir: dir, apply: false });
    assert.equal(r.report.sheets.Records.total, 5);
    assert.equal(r.report.sheets.Logs.total, 5);
    assert.equal(r.report.sheets.Users.total, 6);
    assert.ok(flagsOf(r.report, "text_date").length === 3);
  });
});

// ---------- ตัวโหลด Code.js ----------
describe("โหลด Code.js ตัวจริง", () => {
  it("ให้รายการหัวคอลัมน์หลักตรงกับ Code.js", () => {
    const code = loadSheetCode(CODE);
    assert.deepEqual(code.baseHeaders.slice(0, 4), ["Timestamp", "Ward", "Worker", "Reagent (%)"]);
    assert.equal(code.baseHeaders.length, 16);
  });
});


// =====================================================================
// M3 ฉบับแก้ (v2) ตามผลตรวจของ Reviewer
// =====================================================================
const HEX64 = "ab".repeat(32); // สตริงฐานสิบหก 64 ตัวหลอก (รูปร่างเหมือนแฮช SHA-256 ไม่ใช่ของใคร)
const BCRYPT_FAKE = "$2b$10$" + "abcdefghijklmnopqrstuu" + "ABCDEFGHIJKLMNOPQRSTUVWXYZ01234";
const usersWith = (extraHeaders: string[], rowExtras: CellIn[], over: Partial<Record<string, CellIn>> = {}): Rows => [
  [...USER_HEADERS_NO_PW, ...extraHeaders],
  [over.Username ?? "u_one", over.FullName ?? "ผู้ใช้หนึ่ง-ZZ11", "nurse", "TRUE", "NICU", "", ...rowExtras],
];
const specWithUsers = (users: Rows): ExportSpec => ({ ...messySpec(), Users: users });

describe("v2 ข้อ 1: ชีต Users เก็บใน import_raw เฉพาะคอลัมน์ที่รู้จัก และหยุดเมื่อเจอค่ารูปแบบแฮช/รหัส", () => {
  it("㉑ คอลัมน์ที่ไม่รู้จัก/ไม่มีชื่อของ Users: ไม่เก็บค่า (มีแค่ธงกับเลขคอลัมน์) และค่าไม่โผล่ในฐานหรือรายงาน", async () => {
    const users = usersWith(["Notes", ""], ["zz-note-VALUE-ZZ21", "zz-unnamed-VALUE-ZZ22"]);
    await withDb(async (db) => {
      const r = await runImport({ inputDir: writeExport(specWithUsers(users)), apply: true, db: runnerOf(db) });
      assert.equal(r.status, "imported");
      const raw = await db.query<{ raw: Record<string, unknown> }>("SELECT raw FROM import_raw WHERE sheet = 'Users' AND row_number = 2");
      assert.deepEqual(Object.keys(raw.rows[0].raw).sort(), ["Active", "Company", "FullName", "Role", "Username", "Ward"]);
      const dump = (await db.query<{ t: string }>("SELECT raw::text AS t FROM import_raw WHERE sheet = 'Users'")).rows.map((x) => x.t).join("\n");
      assert.ok(!dump.includes("ZZ21") && !dump.includes("ZZ22"));
      const f = r.report.flags.filter((x) => x.sheet === "Users" && (x.type === "unknown_column" || x.type === "unnamed_column"));
      assert.deepEqual(f.map((x) => `${x.type}:${x.column}`).sort(), ["unknown_column:#7", "unnamed_column:#8"]);
      assert.ok(f.every((x) => x.detail === undefined || /^#\d+$/.test(x.detail))); // ไม่ใส่ชื่อหัวคอลัมน์ ไม่ใส่ค่า
      assert.ok(!(JSON.stringify(r.report) + renderReportText(r.report)).includes("Notes"));
    });
  });

  it("㉒ หัวคอลัมน์รหัสผ่านที่สะกด/เขียนแบบอื่น (Pass word, รหัสผ่าน, pwd, PASSWD, Pass-Word, pass_word) → หยุด ไม่แตะฐาน ไม่มีค่าในข้อความ", async () => {
    for (const header of ["Pass word", "รหัสผ่าน", "pwd", "PASSWD", "Pass-Word", "pass_word", "User Pwd", "PassCode"]) {
      const users = usersWith([header], ["zz-benign-VALUE-ZZ23"]);
      await assert.rejects(runImport({ inputDir: writeExport(specWithUsers(users)), apply: true, db: untouchable }), (e: unknown) => {
        assert.ok(e instanceof ImportStop && e.code === "password_column_present", `header ${header}`);
        assert.ok(!String(e.message).includes("ZZ23"));
        return true;
      });
    }
  });

  it("㉓ ค่ารูปแบบแฮช/รหัสในชีต Users (ฐานสิบหก 64/32/40 ตัว, bcrypt, argon2, base64 ของแฮช) ไม่ว่าอยู่คอลัมน์ไหน → หยุด password_like_value ไม่แตะฐาน ไม่มีค่าในข้อความ/รายงาน", async () => {
    const cases: [string, Rows][] = [
      ["คอลัมน์ไม่มีชื่อ ฐานสิบหก 64", usersWith([""], [HEX64])],
      ["FullName เป็น bcrypt", usersWith([], [], { FullName: BCRYPT_FAKE })],
      ["Username เป็นฐานสิบหก 64", usersWith([], [], { Username: HEX64 })],
      ["คอลัมน์ Notes ฐานสิบหก 32 (md5)", usersWith(["Notes"], ["cd".repeat(16)])],
      ["คอลัมน์ Notes ฐานสิบหก 40 (sha1)", usersWith(["Notes"], ["ef".repeat(20)])],
      ["argon2", usersWith(["Notes"], ["$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$RdescudvJCsgt3ub+b+dWRWJTmaaJObG"])],
      ["base64 ของแฮช 32 ไบต์", usersWith(["Notes"], ["A".repeat(43) + "="])],
    ];
    for (const [label, users] of cases) {
      let thrown: unknown;
      await runImport({ inputDir: writeExport(specWithUsers(users)), apply: true, db: untouchable }).catch((e) => { thrown = e; });
      assert.ok(thrown instanceof ImportStop && thrown.code === "password_like_value", `${label}: ${String((thrown as Error)?.message)}`);
      const msg = String((thrown as Error).message) + String((thrown as Error).stack);
      for (const v of [HEX64, BCRYPT_FAKE, "cd".repeat(16), "ef".repeat(20), "A".repeat(43), "argon2id$v=19"]) assert.ok(!msg.includes(v), `${label}: ข้อความมีค่า`);
      assert.match(String((thrown as Error).message), /แถว \d+ คอลัมน์ \d+/); // บอกตำแหน่ง ไม่บอกค่า
    }
  });

  it("ค่าปกติของชีต Users ไม่ถูกเข้าใจผิดว่าเป็นแฮช (ชื่อ-สกุลไทย, ชื่อหอ, บริษัท, ตัวเลข, สตริงยาวที่ไม่ใช่ฐานสิบหก)", async () => {
    const users: Rows = [
      USER_HEADERS_NO_PW,
      ["nurse.long.username.zz", "พยาบาลสมมติ นามสกุลยาวมากมายหลายคำ ZZ", "ward", "TRUE", "NICU", "บริษัท ทดสอบ จำกัด"],
      ["12345678", "deadbeef", "technician", "1", "ICU", "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-extra"],
    ];
    const r = await runImport({ inputDir: writeExport(specWithUsers(users)), apply: false });
    assert.equal(r.report.sheets.Users.imported, 2);
  });
});

describe("v2 ข้อ 2: error ของฐานข้อมูลไม่เปิดเผยค่า/URL/โฮสต์ และ client.on('error')", () => {
  it("㉔ describeError แสดงเฉพาะชื่อชนิด/รหัส/ชื่อ constraint — ไม่มีค่าข้อมูล ข้อความดิบ หรือ URL", async () => {
    await withDb(async (db) => {
      await db.query("INSERT INTO wards(name) VALUES ('ZZ-secret-ward-name')");
      let err: unknown;
      await db.query("INSERT INTO wards(name) VALUES ('zz-SECRET-ward-name ')").catch((e) => { err = e; });
      const rawText = `${(err as Error).message} ${String((err as { detail?: unknown }).detail ?? "")}`;
      assert.ok(/secret-ward-name/i.test(rawText), "ข้อความ/รายละเอียดดิบของฐานมีค่าข้อมูล (เงื่อนไขตั้งต้นของเทสต์)");
      const text = describeError(err);
      assert.match(text, /code=23505/);
      assert.match(text, /constraint=wards_name_active_uq/);
      assert.ok(!/secret/i.test(text), text);
    });
    const urlErr = Object.assign(new Error("connect failed postgres://zz_user:ZZPW3@zz-host3.example/db detail=ZZVALUE"), { code: "ECONNREFUSED", detail: "Key (x)=(ZZVALUE)" });
    const t2 = describeError(urlErr);
    assert.match(t2, /code=ECONNREFUSED/);
    assert.ok(!/ZZPW3|zz-host3|ZZVALUE|postgres:/.test(t2), t2);
    assert.match(describeError(new ImportStop("some_code", "ข้อความสั้น")), /some_code/);
    assert.ok(!describeError("ZZ-string-error-with-value").includes("ZZ-string"));
  });

  it("㉕ pg client: มีตัวดัก 'error' (การเชื่อมต่อหลุดไม่ทำให้โปรแกรมล้มเงียบ), คำสั่งถัดไปหยุดด้วย connection_lost ที่ไม่มี URL, และ transaction ใช้ BEGIN/COMMIT/ROLLBACK", async () => {
    const SECRET = "postgres://zz_user:ZZPW4@zz-host4.example/zzdb";
    const sql: string[] = [];
    let last: FakeClient | undefined;
    class FakeClient extends EventEmitter {
      ended = false;
      constructor(_opts: { connectionString: string }) { super(); last = this; }
      async connect() {}
      async query(q: string) { sql.push(q); return { rows: [] }; }
      async end() { this.ended = true; }
    }
    const loadDriver = async () => ({ default: { Client: FakeClient } });
    const db = await connectFromEnv({ MIGRATION_DATABASE_URL: SECRET }, { loadDriver });
    await db.transaction(async (tx) => { await tx.query("SELECT 1"); });
    assert.deepEqual(sql, ["BEGIN", "SELECT 1", "COMMIT"]);
    sql.length = 0;
    await assert.rejects(db.transaction(async () => { throw new Error("พัง"); }), /พัง/);
    assert.deepEqual(sql, ["BEGIN", "ROLLBACK"]);
    // การเชื่อมต่อหลุด: emit 'error' ต้องไม่ throw (มีตัวดัก) และคำสั่งต่อไปต้องหยุดอย่างปลอดภัย
    assert.doesNotThrow(() => last!.emit("error", Object.assign(new Error(`lost ${SECRET}`), { code: "ECONNRESET" })));
    await assert.rejects(db.query("SELECT 2"), (e: unknown) => {
      assert.ok(e instanceof ImportStop && e.code === "connection_lost");
      assert.ok(!String(e.message).includes("ZZPW4") && !String(e.message).includes("zz-host4") && !String(e.message).includes("postgres://"));
      return true;
    });
    await db.close?.();
    assert.equal(last!.ended, true);
  });
});

describe("v2 ข้อ 3: ไฟล์รายงานต้องอยู่นอก repo หรือในที่ที่ .gitignore กันไว้", () => {
  const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });
  function repoWith(gitignore: string): string {
    const repo = mkdtempSync(path.join(tmpdir(), "m3-repo-"));
    sh(repo, "init", "-q");
    writeFileSync(path.join(repo, ".gitignore"), gitignore);
    mkdirSync(path.join(repo, "exports"));
    mkdirSync(path.join(repo, "other", "dir"), { recursive: true });
    return repo;
  }

  it("㉖ ปฏิเสธ (report_path_not_ignored) เมื่อเส้นทางรายงานอยู่ใน repo แต่ไม่ถูก ignore ทั้ง .json และ .txt; ผ่านเมื่อถูก ignore หรืออยู่นอก repo", async () => {
    const dir = writeExport(messySpec());
    const repo = repoWith("exports/\n");
    const ok = path.join(repo, "exports", "import-report.json");
    await runImport({ inputDir: dir, reportPath: ok });
    assert.ok(existsSync(ok) && existsSync(ok.replace(/\.json$/, ".txt")));
    for (const bad of [path.join(repo, "import-report.json"), path.join(repo, "other", "dir", "r.json")]) {
      await assert.rejects(runImport({ inputDir: dir, reportPath: bad }), stopCode("report_path_not_ignored"));
      assert.ok(!existsSync(bad), "ต้องไม่เขียนไฟล์ก่อนตรวจ");
    }
    // .json ถูก ignore แต่ .txt ที่คู่กันไม่ถูก ignore → ปฏิเสธ
    const repo2 = repoWith("exports/import-report.json\n");
    await assert.rejects(runImport({ inputDir: dir, reportPath: path.join(repo2, "exports", "import-report.json") }), stopCode("report_path_not_ignored"));
    // นอก repo
    const outside = path.join(mkdtempSync(path.join(tmpdir(), "m3-out-")), "r.json");
    await runImport({ inputDir: dir, reportPath: outside });
    assert.ok(existsSync(outside));
  });

  it("ตรวจ .gitignore ไม่ได้ (ไม่มี git) ขณะอยู่ใน repo → ปฏิเสธ; นอก repo → ผ่าน", async () => {
    const dir = writeExport(messySpec());
    const repo = repoWith("exports/\n");
    await assert.rejects(runImport({ inputDir: dir, reportPath: path.join(repo, "exports", "r.json"), gitBinary: "git-ไม่มีจริง-zz" }), stopCode("report_path_not_ignored"));
    const outside = path.join(mkdtempSync(path.join(tmpdir(), "m3-out2-")), "r.json");
    await runImport({ inputDir: dir, reportPath: outside, gitBinary: "git-ไม่มีจริง-zz" });
    assert.ok(existsSync(outside));
  });
});

describe("v2 ข้อ 4: เข้ากับ Windows", () => {
  it("ไฟล์เทสต์ไม่อ่านพาธจาก URL แบบดิบ (ต้องใช้ fileURLToPath ให้เข้ากับ Windows)", () => {
    const needle = ["", "pathname"].join("."); // ประกอบจากชิ้นส่วน ตัวเทสต์เองจะได้ไม่จับตัวเอง
    for (const f of readdirSync(new URL("./", import.meta.url)).filter((n) => n.endsWith(".ts"))) {
      const code = readFileSync(new URL(`./${f}`, import.meta.url), "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
      assert.ok(!code.includes(needle), `${f} อ่านพาธจาก URL แบบดิบ`);
    }
  });
});
