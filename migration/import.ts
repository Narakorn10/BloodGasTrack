// ตัวนำเข้าข้อมูลจากไฟล์ส่งออกของชีต (migration/export-sheets.gs) ไป Postgres (Neon) — รันในเครื่องเจ้าของเท่านั้น
//
// วิธีใช้ (Node 24 รัน TypeScript ได้ตรง ๆ):
//   ซ้อมแห้ง (ค่าเริ่มต้น ไม่ต่อฐานข้อมูล ไม่เขียนอะไร มีแต่รายงาน):
//     node migration/import.ts --input migration/exports/<โฟลเดอร์ส่งออก>
//   เขียนจริง (เจ้าของใส่ connection string ใน environment เอง ห้ามใส่ใน repo/แชท/ล็อก):
//     node --env-file=migration/.env.local migration/import.ts --input migration/exports/<โฟลเดอร์ส่งออก> --apply
//   ตัวเลือก: --report <ไฟล์.json> (ค่าเริ่มต้น <โฟลเดอร์ส่งออก>/import-report.json) · --code <ไฟล์ Code.js> (ค่าเริ่มต้น migration/legacy/Code.js — สำเนาอ่านอย่างเดียวจากก่อน PR 25)
//   โหมดผู้ใช้และหอเท่านั้น (ไม่นำเข้าประวัติ): เพิ่ม --sheets Wards,Users — อ่านเฉพาะ wards.json/users.json (ไม่เปิด records.json/logs.json แม้มีอยู่)
//     ไม่เขียน reagent_status/audit_log · หอของผู้ใช้ต้องตรงกับแท็บ Wards (ไม่ตรง = หยุด ไม่สร้างหอเพิ่ม) · admin ไม่ผูกหอ (เห็นทุกหอ)
//     role user = ward · ช่าง (technician) ผูกหลายหอได้ ช่อง Ward แยกด้วย , ; / หรือขึ้นบรรทัดใหม่ → ตาราง user_wards (ต้องรัน migration 0002 ก่อน)
//
// หยุดทันที (ก่อนแตะฐาน) ถ้า: เวลาเครื่องหรือเวลาประจำชีตไม่ใช่ Asia/Bangkok · ไฟล์ส่งออกไม่ครบ/เสีย · พบคอลัมน์ Password ในไฟล์ใด ๆ
//   · หัวคอลัมน์หลักของ Records/Logs ขาด · ตารางปลายทางมีข้อมูลอยู่แล้วโดยไม่ใช่การนำเข้านี้
// เขียนทั้งหมดใน transaction เดียว (ล้มกลางทาง = ไม่เหลืออะไร) · รันซ้ำด้วยไฟล์ส่งออกเดิมจะไม่ซ้ำข้อมูล
// ผู้ใช้ที่ไฟล์ส่งออกมีแฮช SHA-256 เดิม (คอลัมน์ legacySha256) เข้าเป็น legacy_sha256 นอกนั้นเป็น must_reset (ไม่สร้างรหัสชั่วคราว) · รายงานไม่มีชื่อผู้ใช้/ชื่อ-สกุล/รหัส
// ล้างตารางเพื่อซ้อมใหม่: ใช้ frontend/db/migrations/0001_init_rollback.sql แล้ว 0001_init.sql บน branch ซ้อม (ตัวนำเข้านี้ไม่ลบข้อมูล)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildPlan, fileOf, headersWithPassword, ImportStop, invalidLegacySha256Cells, legacyColumnIndex, loadSheetCode, missingRequiredHeaders, parseSheetsOption, passwordLikeCells, REQUIRED_TZ, SHEET_NAMES } from "./lib/convert.ts";
import type { ExportFile, ExportSet, Manifest, Plan, Report, SheetCode, SheetName } from "./lib/convert.ts";

export { ImportStop };

export interface Queryable { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }
export interface DbRunner extends Queryable {
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close?(): Promise<void>;
}
export interface ImportOptions {
  inputDir: string;
  apply?: boolean;
  db?: DbRunner;
  codePath?: string;
  machineTimeZone?: string;
  reportPath?: string;
  sheets?: readonly SheetName[]; // โหมด --sheets (ดูหัวไฟล์) · ไม่ใส่ = ทั้ง 4 ชีตเหมือนเดิม
  gitBinary?: string; // ค่าเริ่มต้น git (ใช้ตรวจว่าไฟล์รายงานถูก .gitignore กันไว้) — ให้เทสต์ใส่ค่าอื่นได้
}
export interface ImportResult { status: "dry-run" | "imported" | "already_imported"; report: Report }

// ---------- อ่านและตรวจไฟล์ส่งออก ----------
function readJson(file: string, what: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new ImportStop("bad_export_file", `อ่านไฟล์ส่งออกไม่ได้หรือไม่ใช่ JSON ที่ถูกต้อง: ${what}`);
  }
}

function readExport(dir: string, scope: readonly SheetName[]): ExportSet {
  const manifest = readJson(path.join(dir, "manifest.json"), "manifest.json") as Manifest;
  if (!manifest || typeof manifest.exportedAt !== "string" || !Array.isArray(manifest.missingSheets)) {
    throw new ImportStop("bad_export_file", "manifest.json มีรูปแบบไม่ถูกต้อง");
  }
  const missing = manifest.missingSheets.filter((s) => (scope as readonly string[]).includes(s));
  if (missing.length > 0) {
    throw new ImportStop("missing_sheets", `ไฟล์ส่งออกไม่มีชีต: ${missing.join(", ")} (ต้องมีครบ ${scope.join(", ")})`);
  }
  const files: Partial<Record<SheetName, ExportFile>> = {};
  for (const name of scope) {
    const f = readJson(path.join(dir, `${name.toLowerCase()}.json`), `${name.toLowerCase()}.json`) as ExportFile;
    const d = f?.data;
    const ok = d && Array.isArray(d.headers) && Array.isArray(d.values) && Array.isArray(d.formulas) && Array.isArray(d.valueTypes) && typeof d.rowCount === "number"
      && d.values.length === d.rowCount && d.formulas.length === d.rowCount && d.valueTypes.length === d.rowCount;
    if (!ok) throw new ImportStop("bad_export_file", `ไฟล์ ${name.toLowerCase()}.json มีรูปแบบไม่ถูกต้อง`);
    files[name] = f;
  }
  return { manifest, files };
}

function preflight(set: ExportSet, machineTz: string, scope: readonly SheetName[]): void {
  if (machineTz !== REQUIRED_TZ) {
    throw new ImportStop("machine_timezone", `เวลาของเครื่องนี้คือ ${machineTz} ต้องเป็น ${REQUIRED_TZ} (ไม่เช่นนั้นวันหมดอายุจะเลื่อน 1 วัน) — ตั้งค่า TZ=${REQUIRED_TZ} แล้วรันใหม่`);
  }
  const bad = [set.manifest.spreadsheetTimeZone, ...scope.map((n) => fileOf(set, n).spreadsheetTimeZone)].filter((tz) => tz !== REQUIRED_TZ);
  if (bad.length > 0) {
    throw new ImportStop("sheet_timezone", `เวลาประจำชีตในไฟล์ส่งออกไม่ใช่ ${REQUIRED_TZ} (พบ ${[...new Set(bad)].join(", ")}) — ตั้งเวลาของชีตเป็น ${REQUIRED_TZ} แล้วส่งออกใหม่`);
  }
  if (scope.some((n) => fileOf(set, n).exportedAt !== set.manifest.exportedAt)) {
    throw new ImportStop("bad_export_file", "ไฟล์ในโฟลเดอร์ส่งออกมาจากการส่งออกคนละครั้ง (เวลาส่งออกไม่ตรงกัน)");
  }
  for (const n of scope) {
    const pw = headersWithPassword(fileOf(set, n));
    if (pw.length > 0) {
      throw new ImportStop("password_column_present", `พบคอลัมน์ที่ชื่อดูเป็นรหัสผ่าน (password/passwd/pwd/รหัสผ่าน ฯลฯ) ในไฟล์ส่งออกชีต ${n} (หัวคอลัมน์: ${pw.map((h) => JSON.stringify(h)).join(", ")}) — หยุดทันที ไม่นำเข้า ต้องส่งออกใหม่โดยไม่มีคอลัมน์นี้`);
    }
  }
  // คอลัมน์ legacySha256 (แฮช SHA-256 เดิม) ยอมเฉพาะชีต Users และต้องเป็นแฮชตัวพิมพ์เล็ก 64 ตัวหรือว่างเท่านั้น (บอกแค่ตำแหน่ง ไม่บอกค่า)
  const misplaced = scope.filter((n) => n !== "Users" && legacyColumnIndex(fileOf(set, n)) >= 0);
  if (misplaced.length > 0) {
    throw new ImportStop("legacy_sha256_misplaced", `พบคอลัมน์ legacySha256 ในชีต ${misplaced.join(", ")} — ใช้ได้เฉพาะชีต Users หยุดทันที ไม่นำเข้า ส่งออกใหม่ด้วยสคริปต์ล่าสุด`);
  }
  const badLegacy = invalidLegacySha256Cells(fileOf(set, "Users"));
  if (badLegacy.length > 0) {
    const where = badLegacy.slice(0, 10).map((c) => `แถว ${c.row} คอลัมน์ ${c.column}`).join(", ");
    throw new ImportStop("legacy_sha256_invalid", `คอลัมน์ legacySha256 ของชีต Users มีค่าที่ไม่ใช่แฮช SHA-256 ตัวพิมพ์เล็ก 64 ตัว จำนวน ${badLegacy.length} เซลล์ (${where}${badLegacy.length > 10 ? " …" : ""}) — หยุดทันที ไม่นำเข้า ไม่แสดงค่า ส่งออกใหม่ด้วยสคริปต์ล่าสุด (ค่าที่ไม่ใช่แฮชจะไม่ถูกส่งออก)`);
  }
  // ชีต Users: ค่าที่มีรูปร่างเหมือนแฮช/รหัส (ฐานสิบหกยาวแบบแฮช, bcrypt, argon2, base64 ของแฮช ฯลฯ) ในคอลัมน์ใดก็ตาม → หยุด (บอกแค่ตำแหน่ง ไม่บอกค่า)
  const cells = passwordLikeCells(fileOf(set, "Users"));
  if (cells.length > 0) {
    const where = cells.slice(0, 10).map((c) => `แถว ${c.row} คอลัมน์ ${c.column}`).join(", ");
    throw new ImportStop("password_like_value", `พบค่าที่มีรูปร่างเหมือนแฮช/รหัสผ่านในชีต Users จำนวน ${cells.length} เซลล์ (${where}${cells.length > 10 ? " …" : ""}) — หยุดทันที ไม่นำเข้า ไม่แสดงค่า ตรวจไฟล์ส่งออกแล้วส่งออกใหม่โดยไม่มีคอลัมน์/ค่านี้`);
  }
}

// ไฟล์รายงานต้องอยู่นอก repo หรือในที่ที่ .gitignore กันไว้ (ทั้ง .json และ .txt ที่คู่กัน) — กันรายงานหลุดขึ้น repo สาธารณะ
export function reportPathProblem(reportPath: string, git: string): string | null {
  const abs = path.resolve(reportPath);
  const dir = path.dirname(abs);
  if (!existsSync(dir)) return null; // เขียนไม่ได้อยู่แล้ว (ล้มตอนเขียน)
  let inRepo = false;
  for (let d = dir; ; d = path.dirname(d)) {
    if (existsSync(path.join(d, ".git"))) { inRepo = true; break; }
    if (path.dirname(d) === d) break;
  }
  for (const f of [abs, abs.replace(/\.json$/i, "") + ".txt"]) {
    try {
      execFileSync(git, ["-C", dir, "check-ignore", "-q", "--", f], { stdio: "ignore" }); // exit 0 = ถูก ignore
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 1) return `ไฟล์รายงาน ${path.basename(f)} อยู่ใน repo แต่ไม่ถูก .gitignore กันไว้`;
      if (inRepo) return `ตรวจ .gitignore ของไฟล์รายงาน ${path.basename(f)} ไม่ได้ (ต้องมี git) ขณะอยู่ใน repo`;
      // นอก repo (git บอกว่าไม่ใช่ repo หรือไม่มี git ในเครื่องที่ไม่มี repo) → ปลอดภัย
    }
  }
  return null;
}

// ---------- เขียนฐาน ----------
export interface Col { name: string; cast?: string }
async function insertMany(tx: Queryable, table: string, cols: Col[], rows: unknown[][], returning?: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  const size = Math.max(1, Math.floor(30000 / cols.length)); // จำกัดจำนวนพารามิเตอร์ต่อคำสั่ง
  for (let i = 0; i < rows.length; i += size) {
    const params: unknown[] = [];
    const tuples = rows.slice(i, i + size).map((row) => `(${row.map((v, ci) => { params.push(v); return `$${params.length}${cols[ci].cast ? `::${cols[ci].cast}` : ""}`; }).join(",")})`);
    const res = await tx.query(`INSERT INTO ${table} (${cols.map((c) => c.name).join(",")}) VALUES ${tuples.join(",")}${returning ? ` RETURNING ${returning}` : ""}`, params);
    out.push(...res.rows);
  }
  return out;
}

const PCT = (n: string): Col => ({ name: n, cast: "numeric" });
const DATE = (n: string): Col => ({ name: n, cast: "date" });
const TS = (n: string): Col => ({ name: n, cast: "timestamptz" });
const LOTS_DATES = (p: string): Col[] => [PCT(`${p}_pct`), DATE(`${p}_expiry`), { name: `${p}_lot` }, TS(`${p}_changed_at`)];
export const STATUS_COLS: Col[] = [
  { name: "ward_id" }, TS("updated_at"), { name: "worker" }, ...LOTS_DATES("reagent"), ...LOTS_DATES("wash"), ...LOTS_DATES("qc"),
  { name: "comment" }, { name: "deprotein" }, { name: "condition" }, { name: "waste" },
  { name: "service_reagent_changed" }, { name: "service_wash_changed" }, { name: "service_qc_changed" },
  { name: "service_visit" }, { name: "service_company" }, { name: "service_technician" }, { name: "service_work" }, { name: "service_pm_performed" },
];
const STATUS_FIELDS = STATUS_COLS.slice(1).map((c) => c.name);
export const AUDIT_COLS: Col[] = [
  { name: "id" }, { name: "ward_id" }, TS("occurred_at"), { name: "worker" }, { name: "actor_username" }, { name: "actor_name" }, { name: "actor_user_id" },
  { name: "event_types", cast: "text[]" }, { name: "changes", cast: "jsonb" }, { name: "schema_version" }, { name: "is_legacy" }, { name: "source" }, { name: "sheet_row_number" },
  ...LOTS_DATES("reagent"), ...LOTS_DATES("wash"), ...LOTS_DATES("qc"),
  { name: "comment" }, { name: "deprotein" }, { name: "condition" }, { name: "waste" },
  { name: "service_visit" }, { name: "service_company" }, { name: "service_technician" }, { name: "service_work" }, { name: "service_pm_performed" },
  { name: "service_reagent_changed" }, { name: "service_wash_changed" }, { name: "service_qc_changed" },
];
const TABLES = ["wards", "users", "reagent_status", "audit_log", "import_raw"] as const;
// โหมด --sheets ต้องมีตาราง user_wards (migration 0002) ด้วย; โหมดเดิมไม่แตะตารางนี้
const tablesOf = (seed: boolean): readonly string[] => (seed ? [...TABLES, "user_wards"] : TABLES);

async function tableCounts(tx: Queryable, tables: readonly string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of tables) out[t] = Number((await tx.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);
  return out;
}

async function writePlan(db: DbRunner, plan: Plan, seed: boolean): Promise<"imported" | "already_imported"> {
  const tables = tablesOf(seed);
  return db.transaction(async (tx) => {
    const have = await tableCounts(tx, tables);
    const want: Record<string, number> = { wards: plan.wards.length, users: plan.users.length, reagent_status: plan.status.length, audit_log: plan.audit.length, import_raw: plan.raw.length, user_wards: plan.userWards.length };
    const sameBatch = Number((await tx.query("SELECT count(*)::int AS n FROM import_raw WHERE batch_id = $1", [plan.batchId])).rows[0].n);
    if (sameBatch > 0) {
      if (tables.every((t) => have[t] === want[t])) return "already_imported"; // นำเข้าชุดนี้ไปแล้วครบ ไม่ทำซ้ำ
      throw new ImportStop("target_not_empty", "ตารางปลายทางมีข้อมูลของการนำเข้าชุดนี้อยู่แต่จำนวนไม่ตรงกับไฟล์ — ไม่เขียนทับ ให้ย้อนกลับ (0001_init_rollback.sql) แล้วซ้อมใหม่บน branch ซ้อม");
    }
    if (tables.some((t) => have[t] > 0)) {
      throw new ImportStop("target_not_empty", "ตารางปลายทางมีข้อมูลอยู่แล้ว (ไม่ใช่จากการนำเข้านี้) — ไม่เขียนทับ ถ้าเป็น branch ซ้อมให้ย้อนกลับ (0001_init_rollback.sql) แล้วรัน 0001_init.sql ใหม่");
    }

    const wardRows = await insertMany(tx, "wards", [{ name: "name" }, { name: "in_wards_sheet" }], plan.wards.map((w) => [w.name, w.inWardsSheet]), "id, name_key");
    const wardId = new Map(wardRows.map((r) => [String(r.name_key), Number(r.id)]));
    const userRows = await insertMany(
      tx, "users",
      [{ name: "username" }, { name: "full_name" }, { name: "role" }, { name: "role_raw" }, { name: "ward_id" }, { name: "company" }, { name: "active" }, { name: "password_state" }, { name: "legacy_sha256" }],
      plan.users.map((u) => [u.username, u.fullName, u.role, u.roleRaw, u.wardKey === null ? null : wardId.get(u.wardKey), u.company, u.active, u.legacySha256 === null ? "must_reset" : "legacy_sha256", u.legacySha256]),
      "id, username_key",
    );
    const userId = new Map(userRows.map((r) => [String(r.username_key), Number(r.id)]));
    if (plan.userWards.length > 0) {
      await insertMany(tx, "user_wards", [{ name: "user_id" }, { name: "ward_id" }], plan.userWards.map((x) => [userId.get(x.userKey), wardId.get(x.wardKey)]));
    }
    await insertMany(tx, "reagent_status", STATUS_COLS, plan.status.map((s) => [wardId.get(s.wardKey), ...STATUS_FIELDS.map((f) => s.values[f] ?? null)]));
    const auditFields = AUDIT_COLS.map((c) => c.name);
    await insertMany(tx, "audit_log", AUDIT_COLS, plan.audit.map((a) => auditFields.map((f) => (f === "ward_id" ? wardId.get(a.wardKey) : f === "actor_user_id" ? (a.actorKey === null ? null : userId.get(a.actorKey) ?? null) : a.values[f] ?? null))));
    await insertMany(
      tx, "import_raw",
      [{ name: "batch_id" }, { name: "sheet" }, { name: "row_number" }, { name: "raw", cast: "jsonb" }, { name: "flags", cast: "text[]" }],
      plan.raw.map((r) => [plan.batchId, r.sheet, r.rowNumber, JSON.stringify(r.raw), r.flags]),
    );

    const after = await tableCounts(tx, tables);
    if (!tables.every((t) => after[t] === want[t])) throw new Error("ตรวจนับหลังเขียนไม่ตรงกับแผน (ย้อนทั้งหมด)");
    return "imported";
  });
}

// ---------- รายงาน ----------
export function renderReportText(report: Report): string {
  const L: string[] = [];
  L.push(`รายงานการนำเข้า (${report.mode === "apply" ? "เขียนจริง" : "ซ้อมแห้ง ไม่ได้เขียนฐาน"}) ชุด ${report.batchId}`);
  L.push(`เวลา: เครื่อง ${report.timeZone.machine} · ชีต ${report.timeZone.sheet}`);
  if (report.skippedSheets && report.skippedSheets.length > 0) L.push(`โหมด --sheets: ข้าม ${report.skippedSheets.join(", ")} (ไม่ได้อ่าน ไม่ได้นำเข้า)`);
  L.push("", "จำนวนแถวต่อชีต (แถวข้อมูล = นำเข้า + ปฏิเสธ):");
  for (const [name, s] of Object.entries(report.sheets)) {
    const why = Object.entries(s.rejectReasons).map(([k, n]) => `${k}=${n}`).join(", ");
    L.push(`  ${name}: ${s.total} = นำเข้า ${s.imported} + ปฏิเสธ ${s.rejected}${why ? ` (${why})` : ""}`);
  }
  L.push("", "จำนวนแถวที่จะอยู่ในตาราง: " + Object.entries(report.tables).map(([k, n]) => `${k}=${n}`).join(", "));
  const types = Object.keys(report.flagCounts).sort();
  L.push("", types.length ? "ธง (ให้เจ้าของตรวจ):" : "ไม่มีธง");
  for (const t of types) {
    L.push(`  ${t}: ${report.flagCounts[t]} รายการ`);
    const items = report.flags.filter((f) => f.type === t);
    for (const f of items.slice(0, 50)) L.push(`    ${f.sheet} แถว ${f.row}${f.column ? ` คอลัมน์ ${f.column}` : ""}${f.detail ? ` — ${f.detail}` : ""}`);
    if (items.length > 50) L.push(`    … อีก ${items.length - 50} รายการ (ดูไฟล์ JSON)`);
  }
  if (report.rejects.length) {
    L.push("", "แถวที่ถูกปฏิเสธ (เลขแถวในชีต + เหตุผล):");
    const byReason = new Map<string, string[]>();
    for (const r of report.rejects) byReason.set(`${r.sheet}/${r.reason}`, [...(byReason.get(`${r.sheet}/${r.reason}`) ?? []), String(r.row)]);
    for (const [k, rows] of byReason) L.push(`  ${k}: แถว ${rows.slice(0, 100).join(", ")}${rows.length > 100 ? ` … อีก ${rows.length - 100}` : ""}`);
  }
  L.push("", `รหัสผ่านผู้ใช้ (จำนวนเท่านั้น): legacy_sha256 = ${report.passwords.legacy_sha256} (ล็อกอินด้วยรหัสเดิมได้ แล้วระบบเปลี่ยนเป็น bcrypt เอง) · must_reset = ${report.passwords.must_reset} (ไม่มีแฮช ต้องตั้งรหัสใหม่/ให้ admin ออกรหัสชั่วคราว)`);
  L.push("หมายเหตุ: ค่าดิบของทุกแถวอยู่ในตาราง import_raw (ไม่มีแฮชรหัสผ่าน) · ไฟล์ส่งออกมีแฮช ต้องลบหลังนำเข้าและตรวจผ่านแล้ว");
  return L.join("\n") + "\n";
}

// ---------- ตัวหลัก ----------
// อ่านไฟล์ส่งออก + ตรวจก่อนเริ่ม + สร้างแผน (ไม่แตะฐาน) — M4 (verify.ts) ใช้ฟังก์ชันนี้สร้างแผนเดียวกันมาเทียบกับฐาน
export function preparePlan(opts: Pick<ImportOptions, "inputDir" | "codePath" | "machineTimeZone" | "sheets">): { set: ExportSet; code: SheetCode; plan: Plan; machineTz: string } {
  const machineTz = opts.machineTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const scope = opts.sheets ?? SHEET_NAMES;
  const set = readExport(opts.inputDir, scope);
  preflight(set, machineTz, scope);
  const codePath = opts.codePath ?? fileURLToPath(new URL("legacy/Code.js", import.meta.url));
  let source: string;
  try {
    source = readFileSync(codePath, "utf8");
  } catch {
    throw new ImportStop("code_not_found", `อ่าน Code.js ไม่ได้ (${path.basename(codePath)}) — ใช้ --code ชี้ไปที่ไฟล์`);
  }
  const code = loadSheetCode(source);
  const missing = missingRequiredHeaders(set, code, scope);
  if (Object.keys(missing).length > 0) {
    throw new ImportStop("required_headers_missing", "หัวคอลัมน์ที่จำเป็นขาด: " + Object.entries(missing).map(([s, h]) => `${s} (${h.join(", ")})`).join("; "));
  }
  return { set, code, plan: buildPlan(set, code, machineTz, opts.sheets), machineTz };
}

export async function runImport(opts: ImportOptions): Promise<ImportResult> {
  const apply = opts.apply === true; // ค่าเริ่มต้น = ซ้อมแห้ง
  if (opts.reportPath) {
    const problem = reportPathProblem(opts.reportPath, opts.gitBinary ?? "git");
    if (problem) throw new ImportStop("report_path_not_ignored", `${problem} — ใส่ไว้ในโฟลเดอร์ migration/exports/ (ถูกกันไว้แล้ว) หรือนอก repo`);
  }
  const { plan } = preparePlan(opts);
  let status: ImportResult["status"] = "dry-run";
  if (apply) {
    if (!opts.db) throw new ImportStop("connection_env_missing", "เขียนจริงต้องมีการเชื่อมต่อฐานข้อมูล (ตั้ง MIGRATION_DATABASE_URL ใน environment)");
    plan.report.mode = "apply";
    status = await writePlan(opts.db, plan, opts.sheets !== undefined);
  }
  if (opts.reportPath) {
    writeFileSync(opts.reportPath, JSON.stringify(plan.report, null, 2));
    writeFileSync(opts.reportPath.replace(/\.json$/i, "") + ".txt", renderReportText(plan.report));
  }
  return { status, report: plan.report };
}

// สรุป error แบบปลอดภัย: ชื่อชนิด + รหัส + ชื่อ constraint/ตาราง/คอลัมน์ ของ Postgres เท่านั้น
// ไม่แสดงข้อความดิบ/รายละเอียดที่มีค่าข้อมูล (เช่น Key (x)=(ค่า)) และไม่มี URL/โฮสต์/รหัส
export function describeError(e: unknown): string {
  if (e instanceof ImportStop) return `[${e.code}] ${e.message}`;
  const o = (e !== null && typeof e === "object" ? e : {}) as Record<string, unknown>;
  const safe = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_.$-]{1,63}$/.test(v) ? v : null);
  const parts = [safe(o.name) ?? "Error"];
  for (const k of ["code", "constraint", "schema", "table", "column"]) {
    const v = safe(o[k]);
    if (v) parts.push(`${k}=${v}`);
  }
  return parts.join(" ");
}

// ---------- ต่อฐานข้อมูลจริง (ใช้เฉพาะ --apply และตัวตรวจ M4) ----------
// ใช้ไดรเวอร์ pg ที่เจ้าของติดตั้งเอง (ไม่ได้เพิ่มเป็น dependency ของ repo): npm install pg@8 ในโฟลเดอร์ migration/
// ใช้การเชื่อมต่อแบบตรง (โฮสต์ไม่มี -pooler) · ข้อความ error ไม่มี connection string/โฮสต์/รหัส
export interface ConnectOptions {
  envName?: string; // ชื่อตัวแปร environment ที่เก็บ connection string (ค่าเริ่มต้น MIGRATION_DATABASE_URL)
  loadDriver?: () => Promise<Record<string, unknown>>; // ให้เทสต์ใส่ไดรเวอร์จำลอง
}
type PgClient = {
  connect(): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
  on(event: "error", cb: (e: unknown) => void): unknown;
};
export async function connectFromEnv(env: Record<string, string | undefined> = process.env, opts: ConnectOptions = {}): Promise<DbRunner> {
  const envName = opts.envName ?? "MIGRATION_DATABASE_URL";
  const url = env[envName];
  if (!url) throw new ImportStop("connection_env_missing", `ไม่พบ ${envName} ใน environment (ใส่ใน migration/.env.local ของเครื่องเจ้าของ แล้วรันด้วย node --env-file=migration/.env.local …)`);
  const driverName = "pg";
  let mod: Record<string, unknown>;
  try {
    mod = await (opts.loadDriver ? opts.loadDriver() : (import(driverName) as Promise<Record<string, unknown>>));
  } catch {
    throw new ImportStop("driver_missing", "ยังไม่ได้ติดตั้งไดรเวอร์ฐานข้อมูล pg (ติดตั้งในเครื่องเจ้าของด้วย npm install pg@8 ในโฟลเดอร์ migration/ ก่อนเขียนจริง)");
  }
  const Client = ((mod.default as Record<string, unknown> | undefined)?.Client ?? mod.Client) as new (o: { connectionString: string }) => PgClient;
  const client = new Client({ connectionString: url });
  // การเชื่อมต่อที่หลุดระหว่างทางส่ง event 'error' — ถ้าไม่มีตัวดักโปรแกรมจะล้มด้วยข้อความดิบ ตัวดักนี้เก็บเฉพาะรหัสแล้วให้คำสั่งถัดไปหยุดอย่างปลอดภัย
  let lost: string | null = null;
  client.on("error", (e) => {
    const code = (e as { code?: unknown } | null)?.code;
    lost = typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? ` (รหัส ${code})` : "";
  });
  try {
    await client.connect();
  } catch (e) {
    const code = (e as { code?: unknown })?.code;
    throw new ImportStop("connection_failed", `เชื่อมต่อฐานข้อมูลไม่ได้${typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? ` (รหัส ${code})` : ""} — ตรวจ ${envName}`);
  }
  const alive = () => {
    if (lost !== null) throw new ImportStop("connection_lost", `การเชื่อมต่อฐานข้อมูลหลุดระหว่างทาง${lost} — ไม่ได้บันทึกอะไรที่ยังไม่ commit ให้ตรวจเครือข่ายแล้วรันใหม่`);
  };
  const query = async (sql: string, params?: unknown[]) => {
    alive();
    return client.query(sql, params);
  };
  return {
    query,
    transaction: async (fn) => {
      await query("BEGIN");
      try {
        const r = await fn({ query });
        await query("COMMIT");
        return r;
      } catch (e) {
        try { await client.query("ROLLBACK"); } catch { /* การเชื่อมต่อหลุดไปแล้ว ฐานจะย้อนเอง */ }
        throw e;
      }
    },
    close: () => client.end(),
  };
}

// ---------- บรรทัดคำสั่ง ----------
async function main(argv: string[]): Promise<number> {
  const arg = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const inputDir = arg("--input");
  if (!inputDir) {
    console.error("ต้องระบุ --input <โฟลเดอร์ส่งออก> (ดูวิธีใช้ที่หัวไฟล์ migration/import.ts)");
    return 1;
  }
  const apply = argv.includes("--apply");
  let db: DbRunner | undefined;
  try {
    const sheets = parseSheetsOption(arg("--sheets")) ?? undefined;
    if (apply) db = await connectFromEnv();
    const result = await runImport({ inputDir, apply, db, sheets, codePath: arg("--code"), reportPath: arg("--report") ?? path.join(inputDir, "import-report.json") });
    process.stdout.write(renderReportText(result.report));
    console.log(result.status === "dry-run" ? "ซ้อมแห้งเสร็จ: ยังไม่ได้เขียนฐานข้อมูล (เพิ่ม --apply เมื่อพร้อม)" : result.status === "already_imported" ? "ชุดนี้นำเข้าไปแล้ว ไม่ทำซ้ำ" : "นำเข้าเสร็จ");
    return 0;
  } catch (e) {
    if (e instanceof ImportStop) console.error(`หยุด [${e.code}]: ${e.message}`);
    else console.error("ผิดพลาดระหว่างนำเข้า (ย้อนการเขียนทั้งหมดแล้ว): " + describeError(e));
    return 1;
  } finally {
    await db?.close?.();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
