// ตัวช่วยเทสต์ของ M4 (ข้อมูลทดสอบสมมติชุดเดียวกับเทสต์ M3 — แยกไฟล์เพื่อไม่แก้เทสต์ M3)
// ใช้ PGlite ที่รัน 0001_init.sql ของ M1 ไม่ต่อ Neon/ชีตจริง
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { newDb } from "../../../frontend/src/test/pglite.ts";
import { ImportStop } from "../../import.ts";
import type { DbRunner } from "../../import.ts";

// ---------- ข้อมูลทดสอบ ----------
export const RECORD_HEADERS = [
  "Timestamp", "Ward", "Worker", "Reagent (%)", "Reagent Expiry", "Wash (%)", "Wash Expiry", "QC (%)", "QC Expiry", "Comment", "Deprotein", "Condition", "Waste",
  "Reagent Lot", "Wash Lot", "QC Lot", "Reagent Changed At", "Wash Changed At", "QC Changed At",
  "Service Visit", "Service Company", "Service Technician", "Service Work", "Service PM Performed", "Service Reagent Changed", "Service Wash Changed", "Service QC Changed",
];
export const LOG_HEADERS = [...RECORD_HEADERS, "Log ID", "Actor Username", "Actor Name", "Event Types", "Changes JSON", "Schema Version"];
export const USER_HEADERS_NO_PW = ["Username", "FullName", "Role", "Active", "Ward", "Company"];
export const D1 = new Date("2026-01-05T03:04:05.000Z");
export const D2 = new Date("2026-02-06T10:00:00.000Z");
export const EXPIRY = new Date("2026-12-31T17:00:00.000Z"); // = 1 ม.ค. 2027 ตามเวลา Asia/Bangkok

export type CellIn = string | number | boolean | Date | { v: string | number | boolean | Date; f?: string };
export type Rows = CellIn[][];
export const rowFrom = (headers: string[], o: Record<string, CellIn>): CellIn[] => headers.map((h) => (h in o ? o[h] : ""));

export function toSheetData(rows: Rows) {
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

export interface ExportSpec { Wards?: Rows; Users?: Rows; Records?: Rows; Logs?: Rows }
export function writeExport(spec: ExportSpec, o: { tz?: string; exportedAt?: string; perSheetTz?: Record<string, string> } = {}): string {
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
export function messySpec(): ExportSpec {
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

// ชุดข้อมูลสมมติสำหรับโหมด --sheets Wards,Users (งาน 1.1): ไม่มี Records/Logs เลย
// ชื่อหอ/ผู้ใช้ทั้งหมดเป็นค่าสมมติ (ไม่ใช่ข้อมูลจริง) · ช่อง Ward ของ admin เป็นรายชื่อหอหลายหอแบบที่พบในชีตจริง
export const SEED_WARDS = ["หอทดสอบ A", "หอทดสอบ B", "หอทดสอบ C"];
export function seedSpec(): ExportSpec {
  return {
    Wards: [["Ward"], ...SEED_WARDS.map((w) => [w])],
    Users: [
      USER_HEADERS_NO_PW,
      ["seed_admin", "ผู้ดูแลสมมติ", "admin", "TRUE", "หอทดสอบ A, หอทดสอบ B\nหอทดสอบ C", ""],
      ["seed_user_a", "ผู้ใช้สมมติ A", "user", "TRUE", "หอทดสอบ A", ""],
      ["seed_ward_b", "ผู้ใช้สมมติ B", "ward", "TRUE", " หอทดสอบ b ", ""],
      ["seed_tech", "ช่างสมมติ", "technician", "TRUE", "หอทดสอบ A; หอทดสอบ C", "บริษัททดสอบ"],
    ],
  };
}
export const withUsers = (spec: ExportSpec, rows: Rows): ExportSpec => ({ ...spec, Users: [USER_HEADERS_NO_PW, ...rows] });

// ---------- ตัวช่วยฐานข้อมูล ----------
export function runnerOf(db: PGlite): DbRunner {
  return {
    query: (sql, params) => db.query(sql, params) as Promise<{ rows: Record<string, unknown>[] }>,
    transaction: (fn) => db.transaction((tx) => fn({ query: (sql, params) => tx.query(sql, params) as Promise<{ rows: Record<string, unknown>[] }> })),
  };
}
export const untouchable: DbRunner = {
  query: () => { throw new Error("DB_TOUCHED"); },
  transaction: () => { throw new Error("DB_TOUCHED"); },
};
export async function counts(db: PGlite): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of ["wards", "users", "reagent_status", "audit_log", "import_raw"]) out[t] = Number((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);
  return out;
}
export async function withDb<T>(fn: (db: PGlite) => Promise<T>): Promise<T> {
  const db = await newDb();
  try { return await fn(db); } finally { await db.close(); }
}
export const flagsOf = (report: { flags: { type: string; sheet: string; row: number; column?: string; detail?: string }[] }, type: string) => report.flags.filter((f) => f.type === type);
export const stopCode = (code: string) => (e: unknown) => e instanceof ImportStop && e.code === code;
