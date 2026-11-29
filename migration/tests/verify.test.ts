// M4: เทสต์ตัวตรวจความครบถ้วนหลังนำเข้า (migration/verify.ts) — ฐานทดสอบเป็น PGlite ไม่ต่อ Neon/ชีตจริง
// รัน: node --test "migration/tests/*.test.ts"   (ต้องมี frontend/node_modules และโซนเวลาเครื่องเป็นไทย)
// ข้อมูลเป็นค่าสมมติ: "ZZn" ใช้ตรวจว่าค่าส่วนตัวไม่หลุดเข้ารายงาน
process.env.TZ = "Asia/Bangkok";

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { connectFromEnv, ImportStop, runImport } from "../import.ts";
import type { DbRunner } from "../import.ts";
import { assertRehearsalGuards, renderVerifyText, runVerify } from "../verify.ts";
import type { VerifyReport } from "../verify.ts";
import { LOG_HEADERS, RECORD_HEADERS, D1, D2, messySpec, rowFrom, runnerOf, stopCode, withDb, writeExport } from "./helpers/fixtures.ts";
import type { ExportSpec, Rows } from "./helpers/fixtures.ts";

if (Intl.DateTimeFormat().resolvedOptions().timeZone !== "Asia/Bangkok") {
  throw new Error("เทสต์นี้ต้องรันในโซนเวลา Asia/Bangkok: ตั้งโซนเวลาของเครื่องเป็นเวลาไทยแล้วรันใหม่");
}

// ---------- ตัวช่วย ----------
async function importInto(db: PGlite, spec: ExportSpec = messySpec(), opts: { reportPath?: string } = {}): Promise<string> {
  const dir = writeExport(spec);
  await runImport({ inputDir: dir, apply: true, db: runnerOf(db), reportPath: opts.reportPath ? path.join(dir, opts.reportPath) : undefined });
  return dir;
}
const verify = (dir: string, db: PGlite, extra: Record<string, unknown> = {}) => runVerify({ inputDir: dir, db: runnerOf(db), ...extra });
const check = (r: VerifyReport, name: string) => {
  const c = r.checks.find((x) => x.name === name);
  assert.ok(c, `ไม่พบการตรวจ ${name} (มี: ${r.checks.map((x) => x.name).join(", ")})`);
  return c;
};
const problemsText = (r: VerifyReport, name: string) => check(r, name).problems.join("\n");

// runner ที่จดคำสั่งทั้งหมด และจดว่า transaction จบด้วยการย้อน (ROLLBACK) หรือไม่
interface Logged { runner: DbRunner; sql: string[]; txOutcomes: ("committed" | "rolled_back")[] }
function logged(db: PGlite, prelude?: string): Logged {
  const sql: string[] = [];
  const txOutcomes: Logged["txOutcomes"] = [];
  const base = runnerOf(db);
  return {
    sql, txOutcomes,
    runner: {
      query: (q, p) => { sql.push(q); return base.query(q, p); },
      transaction: async (fn) => {
        try {
          const r = await base.transaction(async (tx) => {
            if (prelude) await tx.query(prelude);
            return fn({ query: (q, p) => { sql.push(q); return tx.query(q, p); } });
          });
          txOutcomes.push("committed");
          return r;
        } catch (e) {
          txOutcomes.push("rolled_back");
          throw e;
        }
      },
    },
  };
}
async function dump(db: PGlite): Promise<string> {
  const out: string[] = [];
  for (const t of ["wards", "users", "reagent_status", "audit_log", "import_raw"]) {
    const r = await db.query<{ t: string }>(`SELECT row_to_json(x)::text AS t FROM ${t} x ORDER BY 1`);
    out.push(`${t}:${r.rows.map((x) => x.t).join("|")}`);
  }
  return out.join("\n");
}
// ข้อมูลที่มี Logs จำนวนมาก (ไว้ทดสอบสุ่มตัวอย่าง)
function bigSpec(n: number): ExportSpec {
  const spec = messySpec();
  const logs: Rows = [LOG_HEADERS];
  for (let i = 0; i < n; i++) {
    logs.push(rowFrom(LOG_HEADERS, { Timestamp: new Date(D1.getTime() + i * 3600_000), Ward: i % 2 ? "NICU" : "ICU", Worker: `w${i}-ZZ31`, "Reagent (%)": 10 + (i % 80), "Log ID": `BIG-${i}`, "Event Types": '["status_update"]', "Schema Version": 2 }));
  }
  return { ...spec, Logs: logs };
}

// =====================================================================
describe("ข้อมูลตรง = ผ่าน", () => {
  it("V1 นำเข้าแล้วตรวจ: ผ่านทุกข้อ; ข้อที่ยังไม่ได้ตรวจถูกรายงานเป็น 'ข้าม' ไม่ใช่ผ่าน (สิทธิ์ role แอป ถ้าไม่ได้ --rehearsal; รายงานนำเข้า ถ้าไม่มีไฟล์)", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      const r = await verify(dir, db);
      assert.equal(r.status, "pass", r.checks.filter((c) => c.status === "fail").map((c) => `${c.name}: ${c.problems.join("; ")}`).join("\n"));
      for (const name of ["import_batch", "row_counts", "sums", "field_by_field", "sampling", "flags_consistent", "no_password_material"]) assert.equal(check(r, name).status, "pass", name);
      assert.equal(check(r, "app_role_privileges").status, "skipped");
      assert.equal(check(r, "import_report_consistent").status, "skipped");
      assert.match(renderVerifyText(r), /ข้าม/);
    });
  });
});

describe("ข้อมูลในฐานผิดจากที่ควรเป็น = จับได้", () => {
  it("V2 ① ขาด 1 แถวในฐาน (audit_log) → นับแถวและเทียบทีละช่องล้ม ระบุเลขแถวในชีต", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      await db.query("DELETE FROM audit_log WHERE sheet_row_number = 6");
      const r = await verify(dir, db);
      assert.equal(r.status, "fail");
      assert.equal(check(r, "row_counts").status, "fail");
      assert.equal(check(r, "field_by_field").status, "fail");
      assert.match(problemsText(r, "field_by_field"), /Logs แถว 6: ไม่มีในฐาน/);
      assert.match(problemsText(r, "row_counts"), /audit_log/);
    });
  });

  it("V3 ② % ช่องหนึ่งต่าง (reagent_status และ audit_log) → ผลรวมและเทียบทีละช่องล้ม ระบุชื่อคอลัมน์ ไม่ระบุค่า", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      await db.query("UPDATE reagent_status SET reagent_pct = reagent_pct + 1 WHERE reagent_pct IS NOT NULL AND ward_id = (SELECT id FROM wards WHERE name = 'NICU')");
      await db.query("UPDATE audit_log SET reagent_pct = 77 WHERE sheet_row_number = 2");
      const r = await verify(dir, db);
      assert.equal(r.status, "fail");
      assert.equal(check(r, "sums").status, "fail");
      assert.equal(check(r, "field_by_field").status, "fail");
      const p = problemsText(r, "field_by_field");
      assert.match(p, /Records แถว 4: คอลัมน์ reagent_pct ไม่ตรง/);
      assert.match(p, /Logs แถว 2: คอลัมน์ reagent_pct ไม่ตรง/);
      assert.ok(!/77|91/.test(p), "ไม่ควรแสดงค่า");
    });
  });

  it("V4 ③ วันที่เลื่อน 1 วัน (วันหมดอายุ และเวลาประวัติ) → จับได้", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      await db.query("UPDATE reagent_status SET reagent_expiry = reagent_expiry - 1 WHERE reagent_expiry IS NOT NULL");
      await db.query("UPDATE audit_log SET occurred_at = occurred_at + interval '1 day' WHERE sheet_row_number = 2");
      const r = await verify(dir, db);
      assert.equal(r.status, "fail");
      const p = problemsText(r, "field_by_field");
      assert.match(p, /Records แถว 3: คอลัมน์ reagent_expiry ไม่ตรง/);
      assert.match(p, /Logs แถว 2: คอลัมน์ occurred_at ไม่ตรง/);
      assert.match(problemsText(r, "sums"), /เวลาล่าสุด/); // เวลาล่าสุดของประวัติหอ NICU เปลี่ยน
    });
  });

  it("V5 ④ ประวัติของหอหนึ่งหายทั้งหมด → ตรวจ 'ประวัติต่อหอ' ล้ม ระบุชื่อหอและจำนวน", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      await db.query("DELETE FROM audit_log WHERE ward_id = (SELECT id FROM wards WHERE name = 'ICU')");
      const r = await verify(dir, db);
      assert.equal(r.status, "fail");
      assert.match(problemsText(r, "sums"), /ประวัติหอ ICU: จำนวนแถวไม่ตรง \(ที่ควรมี 2 พบ 0\)/);
    });
  });

  it("V6 ผลรวมไม่ตรง: ค่าผิดค่าเดียว → ตรวจ 'ผลรวม' ล้ม; สลับค่าระหว่างสองแถว (ผลรวมเท่าเดิม) → ผลรวมผ่านแต่ 'เทียบทีละช่อง' ต้องจับได้", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db, bigSpec(10));
      await db.query("UPDATE audit_log SET reagent_pct = 99 WHERE sheet_row_number = 2");
      const r = await verify(dir, db);
      assert.equal(check(r, "sums").status, "fail");
      assert.match(problemsText(r, "sums"), /ผลรวม reagent_pct ของ audit_log/);
      assert.equal(check(r, "field_by_field").status, "fail");
    });
    await withDb(async (db) => {
      const dir = await importInto(db, bigSpec(10));
      const two = await db.query<{ n: number; v: string }>("SELECT sheet_row_number AS n, reagent_pct::text AS v FROM audit_log ORDER BY sheet_row_number LIMIT 2");
      const [x, y] = two.rows;
      assert.notEqual(x.v, y.v);
      await db.query("UPDATE audit_log SET reagent_pct = $2::numeric WHERE sheet_row_number = $1", [x.n, y.v]);
      await db.query("UPDATE audit_log SET reagent_pct = $2::numeric WHERE sheet_row_number = $1", [y.n, x.v]);
      const r = await verify(dir, db);
      assert.equal(check(r, "sums").status, "pass", problemsText(r, "sums"));
      assert.equal(check(r, "field_by_field").status, "fail");
      assert.equal(r.status, "fail");
    });
  });

  it("V7 ธงใน import_raw ไม่ตรงกับที่คำนวณจากไฟล์ส่งออก → ตรวจธงล้ม", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      const hit = await db.query<{ sheet: string; row_number: number }>("SELECT sheet, row_number FROM import_raw WHERE flags <> '{}' ORDER BY sheet, row_number LIMIT 1");
      await db.query("UPDATE import_raw SET flags = '{}' WHERE sheet = $1 AND row_number = $2", [hit.rows[0].sheet, hit.rows[0].row_number]);
      const r = await verify(dir, db);
      assert.equal(r.status, "fail");
      assert.equal(check(r, "flags_consistent").status, "fail");
      assert.match(problemsText(r, "flags_consistent"), new RegExp(`${hit.rows[0].sheet} แถว ${hit.rows[0].row_number}`));
    });
  });

  it("V8 ผู้ใช้/หอในฐานผิด (role เปลี่ยน, หอเปลี่ยน) → เทียบทีละช่องจับได้ และจำนวนต่อ role ไม่ตรง", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      await db.query("UPDATE users SET role = 'admin' WHERE username = 'u_nurse'");
      await db.query("UPDATE wards SET in_wards_sheet = NOT in_wards_sheet WHERE name = 'ICU'");
      const r = await verify(dir, db);
      assert.equal(r.status, "fail");
      assert.match(problemsText(r, "field_by_field"), /Users แถว 3: คอลัมน์ role ไม่ตรง/);
      assert.match(problemsText(r, "field_by_field"), /Wards แถว 3: คอลัมน์ in_wards_sheet ไม่ตรง/);
      assert.match(problemsText(r, "sums"), /ผู้ใช้ role/);
    });
  });
});

describe("ไม่มีรหัส/แฮชในฐาน", () => {
  it("V9 users มีแฮชรหัส/ไม่ใช่ must_reset → ล้ม; import_raw มีค่ารูปแบบแฮชในแถว Users หรือคีย์ที่ดูเป็นรหัส (Pass word) → ล้ม โดยไม่แสดงค่า", async () => {
    const HEX = "ab".repeat(32);
    await withDb(async (db) => {
      const dir = await importInto(db);
      await db.query("UPDATE users SET password_state = 'legacy_sha256', legacy_sha256 = $1 WHERE username = 'u_admin'", [HEX]);
      const r = await verify(dir, db);
      assert.equal(check(r, "no_password_material").status, "fail");
      assert.ok(!problemsText(r, "no_password_material").includes(HEX));
    });
    await withDb(async (db) => {
      const dir = await importInto(db);
      await db.query("UPDATE users SET password_state = 'bcrypt', password_hash = '$2b$10$zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz' WHERE username = 'u_admin'");
      assert.equal(check(await verify(dir, db), "no_password_material").status, "fail");
    });
    await withDb(async (db) => {
      const dir = await importInto(db);
      await db.query(`UPDATE import_raw SET raw = raw || jsonb_build_object('FullName', '${HEX}') WHERE sheet = 'Users' AND row_number = 2`);
      const r = await verify(dir, db);
      assert.equal(check(r, "no_password_material").status, "fail");
      assert.ok(!JSON.stringify(r).includes(HEX));
    });
    await withDb(async (db) => {
      const dir = await importInto(db);
      await db.query("UPDATE import_raw SET raw = raw || jsonb_build_object('Pass word', 'ZZ-benign') WHERE sheet = 'Records' AND row_number = 3");
      const r = await verify(dir, db);
      assert.equal(check(r, "no_password_material").status, "fail");
      assert.ok(!JSON.stringify(r).includes("ZZ-benign"));
    });
  });
});

describe("สิทธิ์ role แอป (เฉพาะ branch ซ้อม)", () => {
  const appRunner = (db: PGlite) => logged(db, "SET ROLE bgt_app");

  it("V10 --rehearsal + role แอปที่ถูกต้อง: DELETE และ UPDATE audit_log ถูกปฏิเสธ → ผ่าน และฐานไม่เปลี่ยนเลย", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      const before = await dump(db);
      const app = appRunner(db);
      const r = await verify(dir, db, { rehearsal: true, appDb: app.runner });
      assert.equal(r.status, "pass");
      assert.equal(check(r, "app_role_privileges").status, "pass");
      assert.equal(await dump(db), before);
      // คำสั่งที่ลองมีแค่ DELETE/UPDATE ... WHERE false ภายใน SAVEPOINT และ transaction จบด้วยการย้อนเสมอ
      const writes = app.sql.filter((q) => /^\s*(DELETE|UPDATE|INSERT|TRUNCATE|DROP|ALTER)/i.test(q));
      assert.ok(writes.length === 2 && writes.every((q) => /WHERE false\s*$/i.test(q)), writes.join(" | "));
      assert.deepEqual(app.txOutcomes, ["rolled_back"]);
    });
  });

  it("V11 role แอปมีสิทธิ์ลบ/แก้ audit_log (จำลองให้สิทธิ์ผิด) → จับได้ รายงานล้ม และไม่มีแถวใดถูกลบ/แก้", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      await db.query("GRANT DELETE, UPDATE ON audit_log TO bgt_app");
      const before = await dump(db);
      const r = await verify(dir, db, { rehearsal: true, appDb: appRunner(db).runner });
      assert.equal(r.status, "fail");
      const c = check(r, "app_role_privileges");
      assert.equal(c.status, "fail");
      assert.match(c.problems.join("\n"), /DELETE/);
      assert.match(c.problems.join("\n"), /UPDATE/);
      assert.equal(await dump(db), before);
    });
  });

  it("V12 ตัวกัน: --rehearsal ต้องมีบัญชี role แอป; ใช้ connection เดียวกับเจ้าของไม่ได้; บัญชีที่ต่อต้องเป็น bgt_app จริง (ไม่งั้นหยุดโดยไม่ลองลบ/แก้)", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      await assert.rejects(verify(dir, db, { rehearsal: true }), stopCode("app_connection_env_missing"));
      assert.throws(() => assertRehearsalGuards({ rehearsal: true, ownerUrl: "u1", appUrl: "u1" }), stopCode("same_connection"));
      assert.throws(() => assertRehearsalGuards({ rehearsal: true, ownerUrl: "u1", appUrl: undefined }), stopCode("app_connection_env_missing"));
      assert.doesNotThrow(() => assertRehearsalGuards({ rehearsal: true, ownerUrl: "u1", appUrl: "u2" }));
      assert.doesNotThrow(() => assertRehearsalGuards({ rehearsal: false, ownerUrl: "u1", appUrl: undefined }));
      // ส่ง runner ของเจ้าของ (ไม่ใช่ bgt_app) มาเป็นบัญชีแอป
      const asOwner = logged(db);
      await assert.rejects(verify(dir, db, { rehearsal: true, appDb: asOwner.runner }), stopCode("not_app_role"));
      assert.ok(!asOwner.sql.some((q) => /^\s*(DELETE|UPDATE)/i.test(q)), "ต้องไม่ลองลบ/แก้ เมื่อบัญชีไม่ใช่ role แอป");
    });
  });

  it("ไม่ใส่ --rehearsal: ไม่แตะบัญชีแอปเลยแม้ส่งมา (ข้ามการตรวจสิทธิ์)", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      const app = appRunner(db);
      const r = await verify(dir, db, { appDb: app.runner });
      assert.equal(check(r, "app_role_privileges").status, "skipped");
      assert.equal(app.sql.length, 0);
    });
  });
});

describe("โหมดอ่านอย่างเดียว และไม่มีการเขียนจริง", () => {
  it("V13 ทุกคำสั่งฝั่งเจ้าของเป็นการอ่าน เริ่มด้วย SET TRANSACTION READ ONLY และจบด้วยการย้อนเสมอ; รันซ้ำแล้วฐานไม่เปลี่ยน", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      const before = await dump(db);
      const owner = logged(db);
      const r1 = await runVerify({ inputDir: dir, db: owner.runner });
      assert.equal(r1.status, "pass");
      assert.ok(owner.sql.length > 5);
      assert.match(owner.sql[0], /^\s*SET TRANSACTION READ ONLY\s*$/i);
      assert.ok(!owner.sql.some((q) => /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE|COPY)\b/i.test(q.replace(/'[^']*'/g, "''"))), "พบคำสั่งเขียน");
      assert.ok(owner.txOutcomes.length >= 1 && owner.txOutcomes.every((o) => o === "rolled_back"), owner.txOutcomes.join(","));
      const r2 = await runVerify({ inputDir: dir, db: runnerOf(db) });
      assert.equal(r2.status, "pass");
      assert.equal(await dump(db), before);
    });
  });
});

describe("ไม่มี connection string / ความเป็นส่วนตัวของรายงาน", () => {
  it("V14 ไม่มี db → หยุด connection_env_missing; ตัวต่อฐานของบัญชีแอปอ่านชื่อตัวแปรแยก (VERIFY_APP_DATABASE_URL) และไม่เปิดเผย URL", async () => {
    const dir = writeExport(messySpec());
    await assert.rejects(runVerify({ inputDir: dir } as never), stopCode("connection_env_missing"));
    await assert.rejects(connectFromEnv({}, { envName: "VERIFY_APP_DATABASE_URL" }), (e: unknown) => e instanceof ImportStop && e.code === "connection_env_missing" && e.message.includes("VERIFY_APP_DATABASE_URL"));
    const secret = "postgres://zz_user:ZZPW5@zz-host5.example/zzdb";
    await assert.rejects(connectFromEnv({ VERIFY_APP_DATABASE_URL: secret }, { envName: "VERIFY_APP_DATABASE_URL" }), (e: unknown) => {
      const msg = String((e as Error).message);
      assert.ok(!msg.includes("ZZPW5") && !msg.includes("zz-host5") && !msg.includes("postgres://"));
      return true;
    });
  });

  it("V15 รายงาน (JSON และข้อความ) ทั้งตอนผ่านและตอนไม่ผ่าน ไม่มีชื่อผู้ใช้/ชื่อ-สกุล/ชื่อผู้บันทึก/comment/รหัส/URL", async () => {
    const FORBIDDEN = ["u_admin", "u_nurse", "u_tech", "u_x", "U_NURSE", "ZZ1", "ZZ2", "ZZ3", "ZZ4", "ZZ5", "ZZ6", "ZZ7", "ZZ8", "ZZ9", "TESTCO", "ZZ-LEAK", "postgres://"];
    await withDb(async (db) => {
      const dir = await importInto(db);
      const ok = await verify(dir, db);
      await db.query("UPDATE reagent_status SET comment = 'ZZ-LEAK-comment', worker = 'ZZ-LEAK-worker'");
      await db.query("UPDATE users SET full_name = 'ZZ-LEAK-name', company = 'ZZ-LEAK-co' WHERE username = 'u_tech'");
      await db.query("UPDATE audit_log SET comment = 'ZZ-LEAK-c2', actor_name = 'ZZ-LEAK-a', worker = 'ZZ-LEAK-w' WHERE sheet_row_number = 2");
      const bad = await verify(dir, db);
      assert.equal(bad.status, "fail");
      for (const r of [ok, bad]) {
        const text = JSON.stringify(r) + "\n" + renderVerifyText(r);
        for (const f of FORBIDDEN) assert.ok(!text.includes(f), `รายงานมี ${f}`);
      }
      assert.match(problemsText(bad, "field_by_field"), /คอลัมน์ comment ไม่ตรง/); // บอกชื่อคอลัมน์ ไม่บอกค่า
    });
  });
});

describe("สุ่มตัวอย่าง 20 แถวต่อชีต (ใส่ seed เพื่อทำซ้ำได้)", () => {
  it("V16 seed เดียวกัน = ตัวอย่างเดียวกัน, seed ต่าง = ต่าง, ชีตละไม่เกิน 20 แถว, เห็นเฉพาะช่องที่ไม่ใช่ข้อมูลส่วนตัว", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db, bigSpec(60));
      const key = (r: VerifyReport) => r.samples.filter((s) => s.sheet === "Logs").map((s) => s.row).join(",");
      const a = await verify(dir, db, { seed: 7 });
      const b = await verify(dir, db, { seed: 7 });
      const c = await verify(dir, db, { seed: 8 });
      assert.equal(key(a), key(b));
      assert.notEqual(key(a), key(c));
      for (const sheet of ["Wards", "Users", "Records", "Logs"]) assert.ok(a.samples.filter((s) => s.sheet === sheet).length <= 20, sheet);
      assert.equal(a.samples.filter((s) => s.sheet === "Logs").length, 20);
      assert.equal(a.seed, 7);
      const allowed = new Set(["ward", "updated_at", "occurred_at", "reagent_pct", "wash_pct", "qc_pct", "reagent_expiry", "wash_expiry", "qc_expiry", "event_types", "in_wards_sheet", "role", "active", "password_state"]);
      for (const s of a.samples) for (const f of s.fields) assert.ok(allowed.has(f.name), `ช่อง ${f.name} ไม่ควรอยู่ในตัวอย่าง`);
      assert.ok(!JSON.stringify(a).includes("ZZ31"));
    });
  });

  it("V17 แถวที่ถูกสุ่มแล้วในฐานผิด → ตัวอย่างนั้นแสดง mismatch และการตรวจ 'สุ่มตัวอย่าง' ล้ม", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db, bigSpec(60));
      const first = await verify(dir, db, { seed: 3 });
      const target = first.samples.filter((s) => s.sheet === "Logs")[0].row;
      await db.query("UPDATE audit_log SET reagent_pct = 1.5 WHERE sheet_row_number = $1", [target]);
      const r = await verify(dir, db, { seed: 3 });
      assert.equal(check(r, "sampling").status, "fail");
      const s = r.samples.find((x) => x.sheet === "Logs" && x.row === target)!;
      assert.equal(s.match, false);
      assert.ok(s.fields.some((f) => f.name === "reagent_pct" && !f.match));
    });
  });
});

describe("รายงานนำเข้า (import-report.json) และตำแหน่งไฟล์รายงาน", () => {
  it("V18 เทียบกับรายงานนำเข้าที่เขียนไว้: ตรง = ผ่าน; แก้จำนวนในไฟล์ = ล้ม", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db, messySpec(), { reportPath: "import-report.json" });
      const ok = await verify(dir, db);
      assert.equal(check(ok, "import_report_consistent").status, "pass", problemsText(ok, "import_report_consistent"));
      const f = path.join(dir, "import-report.json");
      const rep = JSON.parse(readFileSync(f, "utf8"));
      rep.sheets.Logs.imported += 1;
      rep.flagCounts.text_date = (rep.flagCounts.text_date ?? 0) + 5;
      writeFileSync(f, JSON.stringify(rep));
      const bad = await verify(dir, db);
      assert.equal(check(bad, "import_report_consistent").status, "fail");
      assert.equal(bad.status, "fail");
    });
  });

  it("ไฟล์รายงานของตัวตรวจ: ปฏิเสธถ้าอยู่ใน repo ที่ไม่ถูก .gitignore กันไว้ (กฎเดียวกับตัวนำเข้า) และเขียนได้เมื่ออยู่นอก repo", async () => {
    await withDb(async (db) => {
      const dir = await importInto(db);
      const repo = mkdtempSync(path.join(tmpdir(), "m4-repo-"));
      execFileSync("git", ["init", "-q"], { cwd: repo });
      writeFileSync(path.join(repo, ".gitignore"), "exports/\n");
      mkdirSync(path.join(repo, "exports"));
      await assert.rejects(verify(dir, db, { reportPath: path.join(repo, "verify-report.json") }), stopCode("report_path_not_ignored"));
      const okPath = path.join(repo, "exports", "verify-report.json");
      await verify(dir, db, { reportPath: okPath });
      assert.ok(existsSync(okPath) && existsSync(okPath.replace(/\.json$/, ".txt")));
      const outside = path.join(mkdtempSync(path.join(tmpdir(), "m4-out-")), "v.json");
      await verify(dir, db, { reportPath: outside });
      assert.ok(existsSync(outside));
    });
  });
});

describe("บรรทัดคำสั่งและโค้ด", () => {
  it("V19 รัน node migration/verify.ts โดยไม่มี --input หรือไม่มี MIGRATION_DATABASE_URL → จบด้วยรหัส 1 พร้อมข้อความ ไม่เปิดเผย URL", () => {
    const script = fileURLToPath(new URL("../verify.ts", import.meta.url));
    const dir = writeExport(messySpec());
    const noInput = spawnSync(process.execPath, [script], { encoding: "utf8", env: { ...process.env, MIGRATION_DATABASE_URL: "" } });
    assert.equal(noInput.status, 1);
    const noEnv = spawnSync(process.execPath, [script, "--input", dir], { encoding: "utf8", env: { ...process.env, MIGRATION_DATABASE_URL: "" } });
    assert.equal(noEnv.status, 1);
    assert.match(noEnv.stderr, /MIGRATION_DATABASE_URL/);
    const withUrl = spawnSync(process.execPath, [script, "--input", dir], { encoding: "utf8", env: { ...process.env, MIGRATION_DATABASE_URL: "postgres://zz_user:ZZPW6@zz-host6.example/zzdb" } });
    assert.equal(withUrl.status, 1);
    const out = withUrl.stdout + withUrl.stderr;
    assert.ok(!out.includes("ZZPW6") && !out.includes("zz-host6") && !out.includes("postgres://"), out);
  });

  it("โค้ดตัวตรวจไม่เรียกเครือข่าย ไม่ฝัง connection string และไม่มีคำสั่งเขียนนอกจากการลองสิทธิ์แบบ WHERE false", () => {
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const code = strip(readFileSync(new URL("../verify.ts", import.meta.url), "utf8"));
    assert.ok(!/postgres(ql)?:\/\//i.test(code));
    assert.ok(!/\bfetch\s*\(|node:https?|node:net|XMLHttpRequest|WebSocket/.test(code));
    const writes = [...code.matchAll(/["'`]\s*(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT)\b[^"'`]*["'`]/gi)].map((m) => m[0]);
    assert.ok(writes.every((w) => /WHERE false/i.test(w)), writes.join(" | "));
    assert.ok(writes.length <= 2, writes.join(" | "));
  });
});
