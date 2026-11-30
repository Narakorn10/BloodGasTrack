// ตัวตรวจความครบถ้วนหลังนำเข้า (M4) — เจ้าของรันทุกครั้งหลังนำเข้า ก่อนเปิดใช้หลังบ้านใหม่
// อ่านไฟล์ส่งออกของ M2 ชุดเดียวกับที่นำเข้า → สร้างแผนชุดเดียวกับตัวนำเข้า (M3) → เทียบกับฐานข้อมูลหลังนำเข้า
//
// วิธีใช้ (Node 24 · ใช้การเชื่อมต่อแบบตรง โฮสต์ไม่มี -pooler):
//   ตรวจทั่วไป (อ่านอย่างเดียว):
//     node --env-file=migration/.env.local migration/verify.ts --input migration/exports/<โฟลเดอร์ส่งออก>
//   ตรวจสิทธิ์ role แอปด้วย (เฉพาะ "branch ซ้อมของ Neon" เท่านั้น):
//     เพิ่ม --rehearsal และตั้ง VERIFY_APP_DATABASE_URL = connection string ของ role bgt_app (คนละตัวกับ MIGRATION_DATABASE_URL)
//   โหมดผู้ใช้และหอเท่านั้น: เพิ่ม --sheets Wards,Users (ใช้ค่าเดียวกับตอนนำเข้า) — ตรวจ wards/users/user_wards/import_raw และ no_password_material ครบ
//     ข้ามการตรวจ Records/Logs (รายงานเป็น "ข้าม" ไม่ใช่ผ่าน)
//   ตัวเลือก: --seed <เลข> (สุ่มตัวอย่างให้ทำซ้ำได้ ค่าเริ่มต้น 1) · --sample <จำนวนแถวต่อชีต ค่าเริ่มต้น 20> · --report <ไฟล์.json> · --code <Code.js>
//
// ความปลอดภัย:
//  - ฝั่งเจ้าของใช้ transaction แบบ READ ONLY และ "ย้อน (ROLLBACK) เสมอ" ไม่มีคำสั่งเขียนใด ๆ
//  - การลองลบ/แก้ audit_log ด้วย role แอป ทำเฉพาะเมื่อใส่ --rehearsal และใช้คำสั่ง "WHERE false" (ต่อให้มีสิทธิ์ก็ไม่แตะแถวใด)
//    ภายใน SAVEPOINT ใน transaction ที่ ROLLBACK เสมอ · บัญชีที่ต่อต้องเป็น bgt_app จริง และต้องเป็น connection คนละตัวกับของเจ้าของ
//  - รายงานไม่มีชื่อผู้ใช้/ชื่อ-สกุล/ชื่อผู้บันทึก/comment/รหัส/connection string มีแต่เลขแถว ชื่อคอลัมน์ ชื่อหอ จำนวน และค่า % / วันที่ ในตัวอย่าง
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { AUDIT_COLS, connectFromEnv, describeError, ImportStop, preparePlan, reportPathProblem, STATUS_COLS } from "./import.ts";
import type { Col, DbRunner, Queryable } from "./import.ts";
import { isPasswordHeader, looksLikeHash, parseSheetsOption } from "./lib/convert.ts";
import type { Plan, SheetName } from "./lib/convert.ts";

export interface Check { name: string; status: "pass" | "fail" | "skipped"; summary: string; problems: string[] }
export interface SampleField { name: string; sheet: unknown; db: unknown; match: boolean }
export interface Sample { sheet: string; row: number; match: boolean; fields: SampleField[] }
export interface VerifyReport { status: "pass" | "fail"; batchId: string; seed: number; checks: Check[]; samples: Sample[] }
export interface VerifyOptions {
  inputDir: string;
  db: DbRunner;
  appDb?: DbRunner;
  rehearsal?: boolean;
  seed?: number;
  sampleSize?: number;
  sheets?: readonly SheetName[]; // โหมด --sheets (ต้องตรงกับตอนนำเข้า)
  codePath?: string;
  machineTimeZone?: string;
  reportPath?: string;
  gitBinary?: string;
}

type Row = Record<string, unknown>;
const MAX_PROBLEMS = 200;

export function assertRehearsalGuards(o: { rehearsal: boolean; ownerUrl: string | undefined; appUrl: string | undefined }): void {
  if (!o.rehearsal) return;
  if (!o.appUrl) throw new ImportStop("app_connection_env_missing", "--rehearsal ต้องมีบัญชี role แอป: ตั้ง VERIFY_APP_DATABASE_URL (connection string ของ role bgt_app บน branch ซ้อม) ใน environment");
  if (o.appUrl === o.ownerUrl) throw new ImportStop("same_connection", "VERIFY_APP_DATABASE_URL ต้องเป็นบัญชีของ role แอป (bgt_app) ห้ามเป็น connection เดียวกับของเจ้าของ (MIGRATION_DATABASE_URL)");
}

// ---------- transaction แบบอ่านอย่างเดียว ย้อนเสมอ ----------
class RollbackSignal extends Error {}
async function readOnly<T>(db: DbRunner, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  let out: T | undefined;
  try {
    await db.transaction(async (tx) => {
      await tx.query("SET TRANSACTION READ ONLY");
      out = await fn(tx);
      throw new RollbackSignal(); // ย้อนเสมอ ไม่ commit อะไรเลย
    });
  } catch (e) {
    if (!(e instanceof RollbackSignal)) throw e;
  }
  return out as T;
}

// ---------- ตัวช่วยเทียบ ----------
function canon(x: unknown): string {
  const walk = (v: unknown): unknown => (Array.isArray(v) ? v.map(walk) : v !== null && typeof v === "object" ? Object.fromEntries(Object.keys(v as Row).sort().map((k) => [k, walk((v as Row)[k])])) : v);
  return JSON.stringify(walk(x ?? null));
}
function normValue(c: Col | undefined, name: string, v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (name === "changes") return canon(typeof v === "string" ? JSON.parse(v) : v);
  if (name === "event_types") return JSON.stringify(v);
  if (c?.cast === "numeric") return Math.round(Number(v) * 100) / 100;
  if (c?.cast === "timestamptz") return new Date(String(v)).toISOString();
  return v;
}
const sameValue = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : a === b);
function selectExpr(prefix: string, c: Col): string {
  const col = `${prefix}${c.name}`;
  if (c.cast === "timestamptz") return `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${c.name}`;
  if (c.cast === "date") return `to_char(${col}, 'YYYY-MM-DD') AS ${c.name}`;
  if (c.cast === "numeric") return `${col}::float8 AS ${c.name}`;
  return `${col} AS ${c.name}`;
}
const num = (v: unknown) => Number(v ?? 0);

// ---------- อ่านฐาน (ในโหมดอ่านอย่างเดียว) ----------
const STATUS_DB_COLS = STATUS_COLS.filter((c) => c.name !== "ward_id");
const AUDIT_DB_COLS = AUDIT_COLS.filter((c) => !["id", "ward_id", "actor_user_id"].includes(c.name));
const PCTS = ["reagent_pct", "wash_pct", "qc_pct"];
interface DbData {
  counts: Record<string, number>;
  batches: string[];
  rawBySheet: Record<string, number>;
  rawRows: { sheet: string; row_number: number; raw: Row; flags: string[] }[];
  wards: Row[];
  users: Row[];
  status: Row[];
  audit: Row[];
  sums: Record<"audit_log" | "reagent_status", Row>;
  commentsAudit: number;
  eventTypes: Record<string, number>;
  history: Record<string, { n: number; last: string | null }>;
  userCounts: { total: number; active: number; mustReset: number; legacy: number; byRole: Record<string, number> };
  userWards: Set<string>; // "<username_key>|<ward name_key>" (อ่านเฉพาะโหมด --sheets)
}
async function readDb(tx: Queryable, batchId: string, seed: boolean): Promise<DbData> {
  const q = async (sql: string, p?: unknown[]) => (await tx.query(sql, p)).rows;
  const counts: Record<string, number> = {};
  for (const t of seed ? ["wards", "users", "user_wards", "import_raw"] : ["wards", "users", "reagent_status", "audit_log", "import_raw"]) counts[t] = num((await q(`SELECT count(*)::int AS n FROM ${t}`))[0].n);
  const sumSql = (t: string) => `SELECT ${PCTS.map((p) => `round(coalesce(sum(${p}),0)*100)::bigint::text AS ${p}_sum, count(${p})::int AS ${p}_n`).join(", ")} FROM ${t}`;
  const history: DbData["history"] = {};
  for (const r of await q(`SELECT w.name_key AS k, count(*)::int AS n, to_char(max(a.occurred_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last FROM audit_log a JOIN wards w ON w.id = a.ward_id GROUP BY w.name_key`)) history[String(r.k)] = { n: num(r.n), last: (r.last as string) ?? null };
  const eventTypes: Record<string, number> = {};
  for (const r of await q("SELECT et AS k, count(*)::int AS n FROM audit_log, unnest(event_types) AS et GROUP BY et")) eventTypes[String(r.k)] = num(r.n);
  const byRole: Record<string, number> = {};
  for (const r of await q("SELECT role AS k, count(*)::int AS n FROM users GROUP BY role")) byRole[String(r.k)] = num(r.n);
  const uc = (await q("SELECT count(*)::int AS total, count(*) FILTER (WHERE active)::int AS active, count(*) FILTER (WHERE password_state = 'must_reset')::int AS must_reset, count(*) FILTER (WHERE password_state = 'legacy_sha256')::int AS legacy FROM users"))[0];
  return {
    counts,
    batches: (await q("SELECT DISTINCT batch_id FROM import_raw ORDER BY 1")).map((r) => String(r.batch_id)),
    rawBySheet: Object.fromEntries((await q("SELECT sheet, count(*)::int AS n FROM import_raw WHERE batch_id = $1 GROUP BY sheet", [batchId])).map((r) => [String(r.sheet), num(r.n)])),
    rawRows: (await q("SELECT sheet, row_number, raw, flags FROM import_raw WHERE batch_id = $1", [batchId])).map((r) => ({ sheet: String(r.sheet), row_number: num(r.row_number), raw: r.raw as Row, flags: (r.flags as string[]) ?? [] })),
    wards: await q("SELECT name, name_key, in_wards_sheet FROM wards"),
    users: await q("SELECT u.username, u.username_key, u.full_name, u.role, u.role_raw, u.company, u.active, u.password_state, (u.password_hash IS NOT NULL) AS has_hash, (u.legacy_sha256 IS NOT NULL) AS has_legacy, u.legacy_sha256, w.name_key AS ward_key FROM users u LEFT JOIN wards w ON w.id = u.ward_id"),
    status: await q(`SELECT w.name_key AS ward_key, ${STATUS_DB_COLS.map((c) => selectExpr("s.", c)).join(", ")} FROM reagent_status s JOIN wards w ON w.id = s.ward_id`),
    audit: await q(`SELECT a.id, w.name_key AS ward_key, u.username_key AS actor_key, ${AUDIT_DB_COLS.map((c) => selectExpr("a.", c)).join(", ")} FROM audit_log a JOIN wards w ON w.id = a.ward_id LEFT JOIN users u ON u.id = a.actor_user_id`),
    sums: { audit_log: (await q(sumSql("audit_log")))[0], reagent_status: (await q(sumSql("reagent_status")))[0] },
    commentsAudit: num((await q("SELECT count(*) FILTER (WHERE comment <> '')::int AS n FROM audit_log"))[0].n),
    eventTypes,
    history,
    userCounts: { total: num(uc.total), active: num(uc.active), mustReset: num(uc.must_reset), legacy: num(uc.legacy), byRole },
    userWards: new Set(seed ? (await q("SELECT u.username_key || '|' || w.name_key AS k FROM user_wards uw JOIN users u ON u.id = uw.user_id JOIN wards w ON w.id = uw.ward_id")).map((r) => String(r.k)) : []),
  };
}

// ---------- แถวที่คาดว่าจะอยู่ในฐาน (จากแผนนำเข้า) ----------
const userExpected = (u: Plan["users"][number]): Row => ({ username: u.username, full_name: u.fullName, role: u.role, role_raw: u.roleRaw, company: u.company, active: u.active, password_state: u.legacySha256 === null ? "must_reset" : "legacy_sha256", legacy_sha256: u.legacySha256, ward_key: u.wardKey });

function compareRows(cols: { name: string; col?: Col }[], expected: Row, actual: Row): string[] {
  return cols.filter((c) => !sameValue(normValue(c.col, c.name, expected[c.name]), normValue(c.col, c.name, actual[c.name]))).map((c) => c.name);
}

function pushCapped(list: string[], line: string, extra: { n: number }): void {
  if (list.length < MAX_PROBLEMS) list.push(line);
  else extra.n++;
}
const finish = (name: string, problems: string[], overflow: number, okMsg: string): Check => ({
  name,
  status: problems.length === 0 ? "pass" : "fail",
  summary: problems.length === 0 ? okMsg : `พบปัญหา ${problems.length + overflow} รายการ`,
  problems: overflow > 0 ? [...problems, `… อีก ${overflow} รายการ`] : problems,
});

// ---------- การตรวจแต่ละข้อ ----------
function checkBatch(plan: Plan, d: DbData): Check {
  const ok = d.batches.length === 1 && d.batches[0] === plan.batchId;
  return { name: "import_batch", status: ok ? "pass" : "fail", summary: ok ? "ฐานมีการนำเข้าชุดเดียวและตรงกับไฟล์ส่งออกนี้" : "ชุดนำเข้าในฐานไม่ตรงกับไฟล์ส่งออกนี้", problems: ok ? [] : [`ชุดในฐาน ${d.batches.length} ชุด (ที่ควรมี 1 ชุดตรงกับไฟล์ส่งออกนี้)`] };
}

function checkCounts(plan: Plan, d: DbData): Check {
  const problems: string[] = [];
  for (const [sheet, s] of Object.entries(plan.report.sheets)) if (s.total !== s.imported + s.rejected) problems.push(`${sheet}: แถวในไฟล์ส่งออก ${s.total} ≠ นำเข้า ${s.imported} + ปฏิเสธ ${s.rejected}`);
  for (const [t, want] of Object.entries(plan.report.tables)) if (d.counts[t] !== want) problems.push(`${t}: ที่ควรมี ${want} พบ ${d.counts[t]}`);
  const rawWant: Record<string, number> = {};
  for (const r of plan.raw) rawWant[r.sheet] = (rawWant[r.sheet] ?? 0) + 1;
  for (const sheet of new Set([...Object.keys(rawWant), ...Object.keys(d.rawBySheet)])) if ((rawWant[sheet] ?? 0) !== (d.rawBySheet[sheet] ?? 0)) problems.push(`import_raw ชีต ${sheet}: ที่ควรมี ${rawWant[sheet] ?? 0} พบ ${d.rawBySheet[sheet] ?? 0}`);
  return { name: "row_counts", status: problems.length ? "fail" : "pass", summary: problems.length ? `จำนวนแถวไม่ตรง ${problems.length} รายการ` : "จำนวนแถวต่อชีต/ตารางตรง (นำเข้า + ปฏิเสธ = ที่ส่งออก ทุกชีต)", problems };
}

function checkImportReport(plan: Plan, inputDir: string): Check {
  const f = path.join(inputDir, "import-report.json");
  if (!existsSync(f)) return { name: "import_report_consistent", status: "skipped", summary: "ไม่พบ import-report.json ในโฟลเดอร์ส่งออก จึงไม่ได้เทียบกับรายงานนำเข้า", problems: [] };
  let rep: Row;
  try {
    rep = JSON.parse(readFileSync(f, "utf8")) as Row;
  } catch {
    return { name: "import_report_consistent", status: "fail", summary: "อ่าน import-report.json ไม่ได้", problems: ["import-report.json ไม่ใช่ JSON ที่ถูกต้อง"] };
  }
  const problems: string[] = [];
  const want = plan.report as unknown as Row;
  for (const k of ["batchId", "sheets", "tables", "flagCounts"]) if (canon(rep[k]) !== canon(want[k])) problems.push(`รายงานนำเข้า: ส่วน ${k} ไม่ตรงกับที่คำนวณจากไฟล์ส่งออก`);
  return { name: "import_report_consistent", status: problems.length ? "fail" : "pass", summary: problems.length ? "รายงานนำเข้าไม่ตรงกับไฟล์ส่งออก" : "รายงานนำเข้าตรงกับที่คำนวณจากไฟล์ส่งออก", problems };
}

function checkSums(plan: Plan, d: DbData, seed: boolean): Check {
  const problems: string[] = [];
  const cmp = (label: string, want: number, got: number) => { if (want !== got) problems.push(`${label}: ที่ควรเป็น ${want} พบ ${got}`); };
  const cents = (rows: Row[], p: string) => rows.reduce((a, r) => a + (typeof r[p] === "number" ? Math.round((r[p] as number) * 100) : 0), 0);
  const nonNull = (rows: Row[], p: string) => rows.filter((r) => typeof r[p] === "number").length;
  // โหมด --sheets ไม่ตรวจผลรวม/เหตุการณ์/ประวัติ (ไม่มี Records/Logs) ตรวจเฉพาะส่วนผู้ใช้ด้านล่าง
  if (!seed) for (const [t, rows] of [["audit_log", plan.audit.map((a) => a.values)], ["reagent_status", plan.status.map((s) => s.values)]] as const) {
    for (const p of PCTS) {
      cmp(`ผลรวม ${p} ของ ${t}`, cents(rows, p) / 100, num(d.sums[t][`${p}_sum`]) / 100);
      cmp(`จำนวนค่า ${p} ที่ไม่ว่างของ ${t}`, nonNull(rows, p), num(d.sums[t][`${p}_n`]));
    }
  }
  if (!seed) {
    cmp("จำนวน comment ที่ไม่ว่างของ audit_log", plan.audit.filter((a) => a.values.comment !== "" && a.values.comment !== null && a.values.comment !== undefined).length, d.commentsAudit);
    const wantTypes: Record<string, number> = {};
    for (const a of plan.audit) for (const t of a.values.event_types as string[]) wantTypes[t] = (wantTypes[t] ?? 0) + 1;
    for (const t of new Set([...Object.keys(wantTypes), ...Object.keys(d.eventTypes)])) cmp(`จำนวนเหตุการณ์ชนิด ${t}`, wantTypes[t] ?? 0, d.eventTypes[t] ?? 0);
    const wantHist: Record<string, { n: number; last: string }> = {};
    for (const a of plan.audit) {
      const iso = new Date(String(a.values.occurred_at)).toISOString();
      const h = wantHist[a.wardKey] ?? { n: 0, last: iso };
      h.n++;
      if (iso > h.last) h.last = iso;
      wantHist[a.wardKey] = h;
    }
    const wardName = new Map(plan.wards.map((w) => [w.key, w.name]));
    for (const k of new Set([...Object.keys(wantHist), ...Object.keys(d.history)])) {
      const name = wardName.get(k) ?? k;
      const want = wantHist[k] ?? { n: 0, last: null }, got = d.history[k] ?? { n: 0, last: null };
      if (want.n !== got.n) problems.push(`ประวัติหอ ${name}: จำนวนแถวไม่ตรง (ที่ควรมี ${want.n} พบ ${got.n})`);
      else if (want.last !== got.last) problems.push(`ประวัติหอ ${name}: เวลาล่าสุดไม่ตรง`);
    }
  }
  const wantRole: Record<string, number> = {};
  for (const u of plan.users) wantRole[u.role] = (wantRole[u.role] ?? 0) + 1;
  for (const r of new Set([...Object.keys(wantRole), ...Object.keys(d.userCounts.byRole)])) cmp(`ผู้ใช้ role ${r}`, wantRole[r] ?? 0, d.userCounts.byRole[r] ?? 0);
  cmp("จำนวนผู้ใช้ทั้งหมด", plan.users.length, d.userCounts.total);
  cmp("จำนวนผู้ใช้ที่ใช้งานอยู่ (active)", plan.users.filter((u) => u.active).length, d.userCounts.active);
  cmp("จำนวนผู้ใช้สถานะ legacy_sha256", plan.report.passwords.legacy_sha256, d.userCounts.legacy);
  cmp("จำนวนผู้ใช้สถานะ must_reset", plan.report.passwords.must_reset, d.userCounts.mustReset);
  return { name: "sums", status: problems.length ? "fail" : "pass", summary: problems.length ? `ผลรวม/จำนวนไม่ตรง ${problems.length} รายการ` : "ผลรวม % ทุกชนิด จำนวน comment เหตุการณ์ ประวัติต่อหอ (จำนวน+เวลาล่าสุด) และจำนวนผู้ใช้ตรงกัน", problems };
}

function checkFields(plan: Plan, d: DbData, seed: boolean): Check {
  const problems: string[] = [];
  const extra = { n: 0 };
  const diffs = (label: string, row: number | string, cols: { name: string; col?: Col }[], expected: Row, actual: Row | undefined) => {
    if (!actual) return pushCapped(problems, `${label} ${typeof row === "number" ? `แถว ${row}` : row}: ไม่มีในฐาน`, extra);
    for (const c of compareRows(cols, expected, actual)) pushCapped(problems, `${label} ${typeof row === "number" ? `แถว ${row}` : row}: คอลัมน์ ${c} ไม่ตรง`, extra);
  };
  const extras = (table: string, planKeys: Set<string>, dbKeys: string[]) => {
    const n = dbKeys.filter((k) => !planKeys.has(k)).length;
    if (n > 0) pushCapped(problems, `${table}: มีแถวเกินในฐาน ${n} แถว (ไม่อยู่ในแผนนำเข้า)`, extra);
  };
  const named = (cols: Col[]) => cols.map((c) => ({ name: c.name, col: c }));

  const dbWards = new Map(d.wards.map((r) => [String(r.name_key), r]));
  for (const w of plan.wards) diffs("Wards", w.sheetRow ?? `หอ ${w.name}`, [{ name: "name" }, { name: "in_wards_sheet" }], { name: w.name, in_wards_sheet: w.inWardsSheet }, dbWards.get(w.key));
  extras("wards", new Set(plan.wards.map((w) => w.key)), [...dbWards.keys()]);

  const dbUsers = new Map(d.users.map((r) => [String(r.username_key), r]));
  const userCols = ["username", "full_name", "role", "role_raw", "company", "active", "password_state", "legacy_sha256", "ward_key"].map((name) => ({ name }));
  for (const u of plan.users) diffs("Users", u.sheetRow, userCols, userExpected(u), dbUsers.get(u.username.trim().toLowerCase()));
  extras("users", new Set(plan.users.map((u) => u.username.trim().toLowerCase())), [...dbUsers.keys()]);

  if (seed) {
    // โหมด --sheets: ไม่มี Records/Logs ให้เทียบ — เทียบการผูกหอของช่าง (user_wards) แทน
    const want = new Set(plan.userWards.map((x) => `${x.userKey}|${x.wardKey}`));
    const missing = [...want].filter((k) => !d.userWards.has(k)).length;
    const extraUw = [...d.userWards].filter((k) => !want.has(k)).length;
    if (missing > 0) pushCapped(problems, `user_wards: ขาดการผูกหอที่ควรมี ${missing} รายการ`, extra);
    if (extraUw > 0) pushCapped(problems, `user_wards: มีการผูกหอเกินในฐาน ${extraUw} รายการ (ไม่อยู่ในไฟล์ส่งออก)`, extra);
    return finish("field_by_field", problems, extra.n, "ค่าทุกช่องของ Wards/Users และการผูกหอของช่าง (user_wards) ในฐานตรงกับที่แปลงจากไฟล์ส่งออก");
  }

  const dbStatus = new Map(d.status.map((r) => [String(r.ward_key), r]));
  const statusCols = [{ name: "ward_key" }, ...named(STATUS_DB_COLS)];
  for (const s of plan.status) diffs("Records", s.sheetRow, statusCols, { ...s.values, ward_key: s.wardKey }, dbStatus.get(s.wardKey));
  extras("reagent_status", new Set(plan.status.map((s) => s.wardKey)), [...dbStatus.keys()]);

  const dbAudit = new Map(d.audit.map((r) => [String(r.id), r]));
  const auditCols = [{ name: "ward_key" }, { name: "actor_key" }, ...named(AUDIT_DB_COLS)];
  for (const a of plan.audit) diffs("Logs", Number(a.values.sheet_row_number), auditCols, { ...a.values, ward_key: a.wardKey, actor_key: a.actorKey }, dbAudit.get(String(a.values.id)));
  extras("audit_log", new Set(plan.audit.map((a) => String(a.values.id))), [...dbAudit.keys()]);

  return finish("field_by_field", problems, extra.n, "ค่าทุกช่องของ Wards/Users/Records/Logs ในฐานตรงกับที่แปลงจากไฟล์ส่งออก");
}

function checkFlags(plan: Plan, d: DbData): Check {
  const problems: string[] = [];
  const extra = { n: 0 };
  const have = new Map(d.rawRows.map((r) => [`${r.sheet}:${r.row_number}`, r]));
  for (const r of plan.raw) {
    const got = have.get(`${r.sheet}:${r.rowNumber}`);
    if (!got) { pushCapped(problems, `${r.sheet} แถว ${r.rowNumber}: ไม่มีใน import_raw`, extra); continue; }
    if (canon([...r.flags].sort()) !== canon([...got.flags].sort())) pushCapped(problems, `${r.sheet} แถว ${r.rowNumber}: ธงไม่ตรงกับที่คำนวณจากไฟล์ส่งออก`, extra);
    if (canon(r.raw) !== canon(got.raw)) pushCapped(problems, `${r.sheet} แถว ${r.rowNumber}: ค่าดิบใน import_raw ไม่ตรงกับไฟล์ส่งออก`, extra);
  }
  const planKeys = new Set(plan.raw.map((r) => `${r.sheet}:${r.rowNumber}`));
  const n = [...have.keys()].filter((k) => !planKeys.has(k)).length;
  if (n > 0) pushCapped(problems, `import_raw: มีแถวเกิน ${n} แถว`, extra);
  return finish("flags_consistent", problems, extra.n, "ธงและค่าดิบใน import_raw ตรงกับที่คำนวณจากไฟล์ส่งออกทุกแถว");
}

function checkSecrets(plan: Plan, d: DbData): Check {
  const problems: string[] = [];
  // อนุญาตแฮชเดิม (legacy_sha256) เฉพาะผู้ใช้ที่ไฟล์ส่งออกมีแฮชและค่าตรงกัน; bcrypt/แฮชอื่นห้ามมีหลังนำเข้า (bcrypt เกิดจากการล็อกอินหลังนำเข้าเท่านั้น)
  const planned = new Map(plan.users.map((u) => [u.username.trim().toLowerCase(), u.legacySha256]));
  const bad = d.users.filter((u) => {
    if (u.has_hash === true) return true;
    const want = planned.get(String(u.username_key)) ?? null;
    if (want === null) return u.has_legacy === true || u.password_state !== "must_reset";
    return u.password_state !== "legacy_sha256" || u.legacy_sha256 !== want;
  });
  if (bad.length) problems.push(`users: ${bad.length} แถวมีรหัส/แฮชที่ไม่ตรงกับไฟล์ส่งออก หรือสถานะรหัสผ่านไม่ตรง (ต้องเป็น legacy_sha256 เฉพาะคนที่ไฟล์มีแฮช นอกนั้น must_reset และไม่มี bcrypt)`);
  for (const r of d.rawRows) {
    const keys = Object.keys(r.raw);
    if (keys.some(isPasswordHeader)) problems.push(`import_raw ${r.sheet} แถว ${r.row_number}: มีคีย์ที่ดูเป็นรหัสผ่าน`);
    if (r.sheet === "Users" && Object.values(r.raw).some(looksLikeHash)) problems.push(`import_raw Users แถว ${r.row_number}: มีค่ารูปแบบแฮช/รหัสผ่าน`);
  }
  return { name: "no_password_material", status: problems.length ? "fail" : "pass", summary: problems.length ? "พบรหัส/แฮช หรือร่องรอยของคอลัมน์รหัสผ่านในฐาน" : `users: legacy_sha256 ${plan.report.passwords.legacy_sha256} แถว ตรงกับไฟล์ส่งออก, must_reset ${plan.report.passwords.must_reset} แถว ไม่มี bcrypt · ไม่มีแฮช/คีย์รหัสผ่านใน import_raw`, problems: problems.slice(0, MAX_PROBLEMS) };
}

// ---------- สุ่มตัวอย่าง (seed คงที่) ----------
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function pick<T>(items: T[], n: number, seed: number): T[] {
  const idx = items.map((_, i) => i);
  const rnd = mulberry32(seed);
  const take = Math.min(n, idx.length);
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(rnd() * (idx.length - i));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.slice(0, take).sort((a, b) => a - b).map((i) => items[i]);
}
function sampleOf(sheet: string, row: number, names: string[], expected: Row, actual: Row | undefined, colOf: (n: string) => Col | undefined): Sample {
  const fields: SampleField[] = names.map((name) => {
    const want = normValue(colOf(name), name, expected[name]);
    const got = actual ? normValue(colOf(name), name, actual[name]) : "(ไม่มีในฐาน)";
    return { name, sheet: want, db: got, match: actual !== undefined && sameValue(want, got) };
  });
  return { sheet, row, match: actual !== undefined && fields.every((f) => f.match), fields };
}
function buildSamples(plan: Plan, d: DbData, n: number, seed: number, usersWardsOnly: boolean): { samples: Sample[]; check: Check } {
  const samples: Sample[] = [];
  const statusCol = (x: string) => STATUS_DB_COLS.find((c) => c.name === x);
  const auditCol = (x: string) => AUDIT_DB_COLS.find((c) => c.name === x);
  const dbWards = new Map(d.wards.map((r) => [String(r.name_key), r]));
  for (const w of pick(plan.wards.filter((x) => x.sheetRow !== undefined), n, seed)) {
    const db = dbWards.get(w.key);
    samples.push(sampleOf("Wards", w.sheetRow!, ["ward", "in_wards_sheet"], { ward: w.name, in_wards_sheet: w.inWardsSheet }, db && { ward: db.name, in_wards_sheet: db.in_wards_sheet }, () => undefined));
  }
  const dbUsers = new Map(d.users.map((r) => [String(r.username_key), r]));
  for (const u of pick(plan.users, n, seed + 1)) {
    const db = dbUsers.get(u.username.trim().toLowerCase());
    samples.push(sampleOf("Users", u.sheetRow, ["role", "active", "ward", "password_state"], { role: u.role, active: u.active, ward: u.wardKey, password_state: u.legacySha256 === null ? "must_reset" : "legacy_sha256" }, db && { role: db.role, active: db.active, ward: db.ward_key, password_state: db.password_state }, () => undefined));
  }
  const dbStatus = new Map(d.status.map((r) => [String(r.ward_key), r]));
  if (!usersWardsOnly) {
  const statusNames = ["ward", "updated_at", "reagent_pct", "wash_pct", "qc_pct", "reagent_expiry", "wash_expiry", "qc_expiry"];
  for (const s of pick(plan.status, n, seed + 2)) {
    const db = dbStatus.get(s.wardKey);
    samples.push(sampleOf("Records", s.sheetRow, statusNames, { ...s.values, ward: s.wardKey }, db && { ...db, ward: db.ward_key }, statusCol));
  }
  const dbAudit = new Map(d.audit.map((r) => [String(r.id), r]));
  const auditNames = ["ward", "occurred_at", "reagent_pct", "wash_pct", "qc_pct", "reagent_expiry", "wash_expiry", "qc_expiry", "event_types"];
  for (const a of pick(plan.audit, n, seed + 3)) {
    const db = dbAudit.get(String(a.values.id));
    samples.push(sampleOf("Logs", Number(a.values.sheet_row_number), auditNames, { ...a.values, ward: a.wardKey }, db && { ...db, ward: db.ward_key }, auditCol));
  }
  }
  const bad = samples.filter((s) => !s.match);
  const check: Check = {
    name: "sampling",
    status: bad.length ? "fail" : "pass",
    summary: `สุ่ม ${samples.length} แถว (ชีตละไม่เกิน ${n}, seed ${seed}) ตรง ${samples.length - bad.length}${bad.length ? ` ไม่ตรง ${bad.length}` : ""}`,
    problems: bad.map((s) => `${s.sheet} แถว ${s.row}: ค่าในฐานไม่ตรงกับที่ควรเป็น (ช่อง ${s.fields.filter((f) => !f.match).map((f) => f.name).join(", ")})`),
  };
  return { samples, check };
}

// ---------- ลองสิทธิ์ role แอป (เฉพาะ --rehearsal) ----------
async function probeAppRole(appDb: DbRunner): Promise<Check> {
  const outcomes: { label: string; rejected: boolean; code: string }[] = [];
  const attempts: { label: string; sql: string }[] = [
    { label: "ลบ (DELETE)", sql: "DELETE FROM audit_log WHERE false" },
    { label: "แก้ (UPDATE)", sql: "UPDATE audit_log SET worker = worker WHERE false" },
  ];
  try {
    await appDb.transaction(async (tx) => {
      const who = await tx.query("SELECT current_user AS u");
      if (who.rows[0]?.u !== "bgt_app") throw new ImportStop("not_app_role", "บัญชีที่ต่อใน VERIFY_APP_DATABASE_URL ไม่ใช่ role bgt_app — หยุด ไม่ลองลบ/แก้อะไร (การตรวจสิทธิ์ต้องทำด้วย role แอปจริง)");
      for (const a of attempts) {
        await tx.query("SAVEPOINT probe");
        try {
          await tx.query(a.sql);
          outcomes.push({ label: a.label, rejected: false, code: "" });
        } catch (e) {
          const code = String((e as { code?: unknown })?.code ?? "");
          outcomes.push({ label: a.label, rejected: code === "42501" || /permission denied/i.test(String((e as Error)?.message ?? "")), code });
        }
        await tx.query("ROLLBACK TO SAVEPOINT probe");
      }
      throw new RollbackSignal(); // ย้อนเสมอ
    });
  } catch (e) {
    if (!(e instanceof RollbackSignal)) throw e;
  }
  const bad = outcomes.filter((o) => !o.rejected);
  return {
    name: "app_role_privileges",
    status: bad.length === 0 && outcomes.length === attempts.length ? "pass" : "fail",
    summary: bad.length === 0 ? "role แอป (bgt_app) ลบและแก้ audit_log ไม่ได้ (ถูกปฏิเสธด้วยสิทธิ์ไม่พอ)" : "role แอปไม่ถูกปฏิเสธเมื่อลอง ลบ/แก้ audit_log — สิทธิ์กว้างเกินไป",
    problems: bad.map((o) => `role แอป${o.label} audit_log ได้ (ต้องถูกปฏิเสธ)${o.code ? ` — พบรหัส ${o.code} แทน 42501` : ""}`),
  };
}

// ---------- ตัวหลัก ----------
export async function runVerify(opts: VerifyOptions): Promise<VerifyReport> {
  if (!opts.db) throw new ImportStop("connection_env_missing", "ตัวตรวจต้องมีการเชื่อมต่อฐานข้อมูล (ตั้ง MIGRATION_DATABASE_URL ใน environment)");
  if (opts.reportPath) {
    const problem = reportPathProblem(opts.reportPath, opts.gitBinary ?? "git");
    if (problem) throw new ImportStop("report_path_not_ignored", `${problem} — ใส่ไว้ในโฟลเดอร์ migration/exports/ (ถูกกันไว้แล้ว) หรือนอก repo`);
  }
  if (opts.rehearsal && !opts.appDb) throw new ImportStop("app_connection_env_missing", "--rehearsal ต้องมีบัญชี role แอป (VERIFY_APP_DATABASE_URL)");
  const seed = opts.seed ?? 1;
  const n = opts.sampleSize ?? 20;
  const { plan } = preparePlan(opts);
  const only = opts.sheets !== undefined; // โหมด --sheets Wards,Users

  const data = await readOnly(opts.db, (tx) => readDb(tx, plan.batchId, only));
  const { samples, check: sampling } = buildSamples(plan, data, n, seed, only);
  const checks: Check[] = [checkBatch(plan, data), checkCounts(plan, data), checkImportReport(plan, opts.inputDir), checkSums(plan, data, only), checkFields(plan, data, only), sampling, checkFlags(plan, data), checkSecrets(plan, data)];
  if (only) checks.push({ name: "records_logs", status: "skipped", summary: "โหมด --sheets Wards,Users: ไม่ได้ตรวจ Records/Logs (ไม่ได้นำเข้า) — ไม่ใช่ผ่าน", problems: [] });

  if (opts.rehearsal && opts.appDb) {
    const probe = await probeAppRole(opts.appDb);
    const after = await readOnly(opts.db, async (tx) => num((await tx.query("SELECT count(*)::int AS n FROM audit_log")).rows[0].n));
    if (after !== data.counts.audit_log) probe.problems.push(`จำนวนแถว audit_log เปลี่ยนระหว่างลองสิทธิ์ (${data.counts.audit_log} → ${after}) ตรวจฐานทันที`), (probe.status = "fail");
    checks.push(probe);
  } else {
    checks.push({ name: "app_role_privileges", status: "skipped", summary: "ไม่ได้ตรวจสิทธิ์ role แอป (ทำเฉพาะบน branch ซ้อมด้วย --rehearsal + VERIFY_APP_DATABASE_URL) — ยังไม่ได้พิสูจน์ว่า role แอปลบ/แก้ประวัติไม่ได้", problems: [] });
  }
  const report: VerifyReport = { status: checks.some((c) => c.status === "fail") ? "fail" : "pass", batchId: plan.batchId, seed, checks, samples };
  if (opts.reportPath) {
    writeFileSync(opts.reportPath, JSON.stringify(report, null, 2));
    writeFileSync(opts.reportPath.replace(/\.json$/i, "") + ".txt", renderVerifyText(report));
  }
  return report;
}

export function renderVerifyText(r: VerifyReport): string {
  const L: string[] = [];
  const mark = { pass: "ผ่าน", fail: "ไม่ผ่าน", skipped: "ข้าม (ยังไม่ได้ตรวจ)" } as const;
  L.push(`ผลตรวจความครบถ้วนหลังนำเข้า: ${r.status === "pass" ? "ผ่านทุกข้อที่ตรวจ" : "ไม่ผ่าน"} · ชุด ${r.batchId} · seed ${r.seed}`);
  for (const c of r.checks) {
    L.push("", `[${mark[c.status]}] ${c.name}: ${c.summary}`);
    for (const p of c.problems.slice(0, 40)) L.push(`    - ${p}`);
    if (c.problems.length > 40) L.push(`    … อีก ${c.problems.length - 40} รายการ (ดูไฟล์ JSON)`);
  }
  L.push("", "ตัวอย่างสุ่ม (เทียบค่าที่แปลงจากชีต กับค่าในฐาน — ไม่แสดงชื่อ/comment/รหัส):");
  for (const s of r.samples) L.push(`  ${s.sheet} แถว ${s.row} [${s.match ? "ตรง" : "ไม่ตรง"}] ${s.fields.map((f) => `${f.name}=${f.match ? String(f.sheet ?? "ว่าง") : `ชีต ${String(f.sheet ?? "ว่าง")} ≠ ฐาน ${String(f.db ?? "ว่าง")}`}`).join(" · ")}`);
  if (r.checks.some((c) => c.status === "skipped")) L.push("", "หมายเหตุ: ข้อที่ 'ข้าม' ยังไม่ได้ตรวจ ไม่ใช่ผ่าน");
  return L.join("\n") + "\n";
}

// ---------- บรรทัดคำสั่ง ----------
async function main(argv: string[]): Promise<number> {
  const arg = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const inputDir = arg("--input");
  if (!inputDir) {
    console.error("ต้องระบุ --input <โฟลเดอร์ส่งออก> (ดูวิธีใช้ที่หัวไฟล์ migration/verify.ts)");
    return 1;
  }
  const rehearsal = argv.includes("--rehearsal");
  const dbs: DbRunner[] = [];
  try {
    assertRehearsalGuards({ rehearsal, ownerUrl: process.env.MIGRATION_DATABASE_URL, appUrl: process.env.VERIFY_APP_DATABASE_URL });
    const db = await connectFromEnv(process.env);
    dbs.push(db);
    let appDb: DbRunner | undefined;
    if (rehearsal) {
      appDb = await connectFromEnv(process.env, { envName: "VERIFY_APP_DATABASE_URL" });
      dbs.push(appDb);
    }
    const sheets = parseSheetsOption(arg("--sheets")) ?? undefined;
    const seed = arg("--seed") !== undefined ? Number(arg("--seed")) : undefined;
    const sample = arg("--sample") !== undefined ? Number(arg("--sample")) : undefined;
    if ((seed !== undefined && !Number.isInteger(seed)) || (sample !== undefined && !(Number.isInteger(sample) && sample > 0))) throw new ImportStop("bad_argument", "--seed และ --sample ต้องเป็นจำนวนเต็ม (--sample ต้องมากกว่า 0)");
    const report = await runVerify({ inputDir, db, appDb, rehearsal, sheets, seed, sampleSize: sample, codePath: arg("--code"), reportPath: arg("--report") ?? path.join(inputDir, "verify-report.json") });
    process.stdout.write(renderVerifyText(report));
    return report.status === "pass" ? 0 : 1;
  } catch (e) {
    if (e instanceof ImportStop) console.error(`หยุด [${e.code}]: ${e.message}`);
    else console.error("ผิดพลาดระหว่างตรวจ: " + describeError(e));
    return 1;
  } finally {
    for (const d of dbs) await d.close?.();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
