// งาน 1.1: ตัวนำเข้า/ตัวตรวจโหมด --sheets Wards,Users (นำเข้าเฉพาะผู้ใช้และหอ ไม่นำเข้าประวัติ)
// ฐานทดสอบเป็น PGlite ไม่ต่อ Neon · ข้อมูลทั้งหมดเป็นค่าสมมติ (ดู seedSpec ใน helpers/fixtures.ts) · ไม่มีข้อมูลจริง
// รัน: node --test "migration/tests/*.test.ts"
process.env.TZ = "Asia/Bangkok";

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { ImportStop, renderReportText, runImport } from "../import.ts";
import { parseSheetsOption } from "../lib/convert.ts";
import { renderVerifyText, runVerify } from "../verify.ts";
import { counts, flagsOf, messySpec, runnerOf, SEED_WARDS, seedSpec, stopCode, untouchable, withDb, withUsers, writeExport } from "./helpers/fixtures.ts";
import type { Rows } from "./helpers/fixtures.ts";

const SHEETS = ["Wards", "Users"] as const;
const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const TXT = (x: unknown) => JSON.stringify(x);

describe("1.1 --sheets Wards,Users: อ่านเฉพาะ Wards/Users และไม่เขียนประวัติ", () => {
  it("โฟลเดอร์ที่ไม่มี records.json/logs.json ไม่หยุด; เขียน wards/users/user_wards/import_raw; ไม่เขียน reagent_status/audit_log", async () => {
    await withDb(async (db) => {
      const dir = writeExport(seedSpec());
      const res = await runImport({ inputDir: dir, apply: true, db: runnerOf(db), sheets: SHEETS });
      assert.equal(res.status, "imported");
      assert.deepEqual(await counts(db), { wards: 3, users: 4, reagent_status: 0, audit_log: 0, import_raw: 3 + 4 });
      const uw = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM user_wards");
      assert.equal(uw.rows[0].n, 2);
      assert.deepEqual(Object.keys(res.report.sheets), ["Wards", "Users"]);
    });
  });

  it("โฟลเดอร์ที่ มี records.json/logs.json: ไม่อ่านไฟล์นั้นเลย (ไฟล์เสียก็ผ่าน) และรายงานบอก 'ข้าม Records, Logs'", async () => {
    const dir = writeExport({ ...seedSpec(), Records: messySpec().Records, Logs: messySpec().Logs });
    writeFileSync(path.join(dir, "records.json"), "{ไม่ใช่ json");
    writeFileSync(path.join(dir, "logs.json"), "");
    await withDb(async (db) => {
      const res = await runImport({ inputDir: dir, apply: true, db: runnerOf(db), sheets: SHEETS });
      assert.deepEqual(res.report.skippedSheets, ["Records", "Logs"]);
      assert.match(renderReportText(res.report), /ข้าม Records, Logs/);
      assert.equal((await counts(db)).reagent_status, 0);
    });
    // เทียบ: โหมดเดิม (ไม่ใส่ --sheets) อ่านไฟล์เหล่านี้และหยุด
    await assert.rejects(runImport({ inputDir: dir, db: untouchable }), stopCode("bad_export_file"));
  });

  it("ไม่ใส่ --sheets: โหมดเดิมยังต้องมีครบ 4 ชีต (ไม่มี Records/Logs → หยุด missing_sheets)", async () => {
    await assert.rejects(runImport({ inputDir: writeExport(seedSpec()), db: untouchable }), stopCode("missing_sheets"));
  });

  it("ซ้อมแห้งในโหมดนี้ไม่แตะฐาน", async () => {
    const res = await runImport({ inputDir: writeExport(seedSpec()), db: untouchable, sheets: SHEETS });
    assert.equal(res.status, "dry-run");
    assert.equal(res.report.tables.user_wards, 2);
  });

  it("ตรวจก่อนเริ่มยังทำงานกับ Wards/Users: คอลัมน์ Password → หยุดโดยไม่แตะฐาน", async () => {
    const spec = seedSpec();
    spec.Users = (spec.Users as Rows).map((r, i) => [...r, i === 0 ? "Password" : "x"]);
    await assert.rejects(runImport({ inputDir: writeExport(spec), db: untouchable, sheets: SHEETS }), stopCode("password_column_present"));
  });

  it("รันซ้ำด้วยไฟล์เดิม → already_imported ไม่ซ้ำข้อมูล (รวม user_wards)", async () => {
    await withDb(async (db) => {
      const dir = writeExport(seedSpec());
      await runImport({ inputDir: dir, apply: true, db: runnerOf(db), sheets: SHEETS });
      const again = await runImport({ inputDir: dir, apply: true, db: runnerOf(db), sheets: SHEETS });
      assert.equal(again.status, "already_imported");
      const uw = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM user_wards");
      assert.equal(uw.rows[0].n, 2);
    });
  });
});

describe("1.1 กฎหอและ role ในโหมด --sheets Wards,Users", () => {
  const run = (spec = seedSpec()) => withDb(async (db) => {
    const res = await runImport({ inputDir: writeExport(spec), apply: true, db: runnerOf(db), sheets: SHEETS });
    const users = (await db.query<Record<string, unknown>>("SELECT u.username, u.role, u.role_raw, w.name AS ward FROM users u LEFT JOIN wards w ON w.id = u.ward_id ORDER BY u.id")).rows;
    const wards = (await db.query<{ name: string }>("SELECT name FROM wards ORDER BY id")).rows.map((r) => r.name);
    const uw = (await db.query<{ username: string; ward: string }>("SELECT u.username, w.name AS ward FROM user_wards uw JOIN users u ON u.id = uw.user_id JOIN wards w ON w.id = uw.ward_id ORDER BY u.username, w.id")).rows;
    return { res, users, wards, uw };
  });

  it("admin ที่ช่อง Ward มีค่า (รายชื่อหลายหอ) → ward_id = NULL ไม่สร้างหอเพิ่ม และขึ้นธง admin_ward_ignored", async () => {
    const { res, users, wards } = await run();
    assert.deepEqual(wards, SEED_WARDS);
    const admin = users.find((u) => u.username === "seed_admin")!;
    assert.equal(admin.role, "admin");
    assert.equal(admin.ward, null);
    assert.equal(flagsOf(res.report, "admin_ward_ignored").length, 1);
    assert.equal(flagsOf(res.report, "ward_not_in_wards_sheet").length, 0);
    assert.ok(!TXT(res.report).includes("หอทดสอบ A, หอทดสอบ B"), "รายงานไม่ควรมีค่าช่อง Ward ของ admin");
  });

  it("admin ที่ช่อง Ward ว่าง → ไม่ขึ้นธง", async () => {
    const { res } = await run(withUsers(seedSpec(), [["seed_admin", "ผู้ดูแลสมมติ", "admin", "TRUE", "", ""]]));
    assert.equal(flagsOf(res.report, "admin_ward_ignored").length, 0);
  });

  it("role user → role='ward' ไม่ขึ้น role_unrecognized; role อื่นที่ไม่รู้จัก → ยังขึ้นธงเหมือนเดิม (และเป็น ward)", async () => {
    const { res, users } = await run(withUsers(seedSpec(), [
      ["seed_u1", "ผู้ใช้สมมติ 1", "user", "TRUE", "หอทดสอบ A", ""],
      ["seed_u2", "ผู้ใช้สมมติ 2", "USER", "TRUE", "หอทดสอบ B", ""],
      ["seed_u3", "ผู้ใช้สมมติ 3", "nurse", "TRUE", "หอทดสอบ C", ""],
    ]));
    assert.deepEqual(users.map((u) => [u.username, u.role, u.role_raw]), [["seed_u1", "ward", "user"], ["seed_u2", "ward", "USER"], ["seed_u3", "ward", "nurse"]]);
    const flagged = flagsOf(res.report, "role_unrecognized");
    assert.equal(flagged.length, 1);
    assert.equal(flagged[0].row, 4);
  });

  it("role ward: ชื่อหอจับคู่แบบไม่สนตัวพิมพ์/ช่องว่าง และได้ชื่อหอตามแท็บ Wards", async () => {
    const { users } = await run();
    assert.equal(users.find((u) => u.username === "seed_ward_b")!.ward, "หอทดสอบ B");
    assert.equal(users.find((u) => u.username === "seed_user_a")!.ward, "หอทดสอบ A");
  });

  for (const [label, ward] of [["ชื่อหอที่ไม่มีในแท็บ Wards", "หอที่ไม่มีจริง"], ["ช่อง Ward ว่าง", ""]] as const) {
    it(`ผู้ใช้ role ward กับ${label} → หยุด ward_unknown_for_user ไม่เขียนอะไรและไม่สร้างหอ (บอกเลขแถว ไม่บอกชื่อ)`, async () => {
      await withDb(async (db) => {
        const spec = withUsers(seedSpec(), [["seed_u1", "ผู้ใช้สมมติ", "ward", "TRUE", ward, ""]]);
        await assert.rejects(runImport({ inputDir: writeExport(spec), apply: true, db: runnerOf(db), sheets: SHEETS }), (e: unknown) => {
          assert.ok(e instanceof ImportStop && e.code === "ward_unknown_for_user");
          assert.match(e.message, /แถว 2/);
          assert.ok(ward === "" || !e.message.includes(ward));
          return true;
        });
        assert.deepEqual(await counts(db), { wards: 0, users: 0, reagent_status: 0, audit_log: 0, import_raw: 0 });
      });
    });
  }

  it("ช่าง: ช่อง Ward แยกด้วย , ; / หรือขึ้นบรรทัดใหม่ ตัดช่องว่าง → เขียน user_wards ครบ และ users.ward_id = NULL", async () => {
    const { users, uw } = await run(withUsers(seedSpec(), [
      ["t_comma", "ช่างสมมติ 1", "technician", "TRUE", "หอทดสอบ A,หอทดสอบ B", ""],
      ["t_semi", "ช่างสมมติ 2", "Technician", "TRUE", " หอทดสอบ B ; หอทดสอบ C ", ""],
      ["t_slash", "ช่างสมมติ 3", "technician", "TRUE", "หอทดสอบ A / หอทดสอบ c", ""],
      ["t_nl", "ช่างสมมติ 4", "technician", "TRUE", "หอทดสอบ A\nหอทดสอบ B\r\nหอทดสอบ C", ""],
      ["t_one", "ช่างสมมติ 5", "technician", "TRUE", "หอทดสอบ C", ""],
      ["t_dup", "ช่างสมมติ 6", "technician", "TRUE", "หอทดสอบ A, หอทดสอบ a ,", ""],
    ]));
    const by = (n: string) => uw.filter((x) => x.username === n).map((x) => x.ward);
    assert.deepEqual(by("t_comma"), ["หอทดสอบ A", "หอทดสอบ B"]);
    assert.deepEqual(by("t_semi"), ["หอทดสอบ B", "หอทดสอบ C"]);
    assert.deepEqual(by("t_slash"), ["หอทดสอบ A", "หอทดสอบ C"]);
    assert.deepEqual(by("t_nl"), SEED_WARDS);
    assert.deepEqual(by("t_one"), ["หอทดสอบ C"]);
    assert.deepEqual(by("t_dup"), ["หอทดสอบ A"]);
    for (const u of users) assert.equal(u.ward, null, `${u.username} ต้องไม่มี users.ward_id`);
  });

  it("ช่าง: ชื่อหอใดชื่อหนึ่งไม่ตรงแท็บ Wards → หยุด ward_unknown_for_user (ไม่เขียนบางส่วน)", async () => {
    await withDb(async (db) => {
      const spec = withUsers(seedSpec(), [["t1", "ช่างสมมติ", "technician", "TRUE", "หอทดสอบ A, หอที่ไม่มีจริง", ""]]);
      await assert.rejects(runImport({ inputDir: writeExport(spec), apply: true, db: runnerOf(db), sheets: SHEETS }), stopCode("ward_unknown_for_user"));
      assert.equal((await counts(db)).users, 0);
    });
  });

  it("ช่าง: ช่อง Ward ว่างหรือมีแต่ตัวคั่น → หยุด technician_no_ward (ไม่ตีความว่าเข้าได้ทุกหอ)", async () => {
    for (const cell of ["", "   ", " , ; "]) {
      const spec = withUsers(seedSpec(), [["t1", "ช่างสมมติ", "technician", "TRUE", cell, ""]]);
      await assert.rejects(runImport({ inputDir: writeExport(spec), db: untouchable, sheets: SHEETS }), stopCode("technician_no_ward"), JSON.stringify(cell));
    }
  });

  it("แถวผู้ใช้ที่ซ้ำ/ไม่มี username ไม่ถูกตรวจหอ (ถูกปฏิเสธตามเดิม)", async () => {
    const { res } = await run(withUsers(seedSpec(), [
      ["u1", "ผู้ใช้สมมติ", "ward", "TRUE", "หอทดสอบ A", ""],
      ["U1", "ซ้ำสมมติ", "ward", "TRUE", "หอที่ไม่มีจริง", ""],
      ["", "ไม่มีชื่อ", "ward", "TRUE", "หอที่ไม่มีจริง", ""],
    ]));
    assert.deepEqual(res.report.sheets.Users.rejectReasons, { username_duplicate: 1, username_empty: 1 });
  });

  it("ผู้ใช้เกิดจากแฮช legacySha256 ได้เหมือนโหมดเดิม (legacy_sha256 / must_reset) และแฮชไม่เข้ารายงาน", async () => {
    const h1 = sha("ทดสอบ-ZZ-รหัส-seed");
    const spec = seedSpec();
    spec.Users = (spec.Users as Rows).map((r, i) => [...r, i === 0 ? "legacySha256" : i === 1 ? h1 : ""]);
    await withDb(async (db) => {
      const res = await runImport({ inputDir: writeExport(spec), apply: true, db: runnerOf(db), sheets: SHEETS });
      const u = (await db.query<{ username: string; password_state: string; legacy_sha256: string | null }>("SELECT username, password_state, legacy_sha256 FROM users ORDER BY id")).rows;
      assert.equal(u[0].password_state, "legacy_sha256");
      assert.equal(u[0].legacy_sha256, h1);
      assert.ok(u.slice(1).every((x) => x.password_state === "must_reset"));
      assert.deepEqual(res.report.passwords, { legacy_sha256: 1, must_reset: 3 });
      assert.ok(!TXT(res.report).includes(h1) && !renderReportText(res.report).includes(h1));
    });
  });
});

describe("1.1 ตัวเลือก --sheets", () => {
  it("รับเฉพาะ Wards,Users (ไม่สนลำดับ/ช่องว่าง/ตัวพิมพ์); ไม่ใส่ = null (โหมดเดิม)", () => {
    assert.equal(parseSheetsOption(undefined), null);
    assert.deepEqual(parseSheetsOption("Wards,Users"), ["Wards", "Users"]);
    assert.deepEqual(parseSheetsOption(" users , WARDS "), ["Wards", "Users"]);
  });
  it("ค่าอื่น (ชีตอื่น ขาดชีต เกินชีต ว่าง ซ้ำ) → หยุด sheets_unsupported", () => {
    for (const bad of ["Records", "Wards", "Users", "Wards,Users,Records", "Wards,Foo", "", ",", "Wards,Wards"]) {
      assert.throws(() => parseSheetsOption(bad), stopCode("sheets_unsupported"), JSON.stringify(bad));
    }
  });
  it("บรรทัดคำสั่ง: node migration/import.ts --input <dir> --sheets Wards,Users ซ้อมแห้งผ่าน และ --sheets ที่ผิดหยุดด้วยรหัสออก 1", () => {
    const script = fileURLToPath(new URL("../import.ts", import.meta.url));
    const dir = writeExport(seedSpec());
    const ok = spawnSync(process.execPath, [script, "--input", dir, "--sheets", "Wards,Users"], { encoding: "utf8", env: { ...process.env, TZ: "Asia/Bangkok" } });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /ข้าม Records, Logs/);
    assert.ok(existsSync(path.join(dir, "import-report.json")));
    const bad = spawnSync(process.execPath, [script, "--input", dir, "--sheets", "Records"], { encoding: "utf8", env: { ...process.env, TZ: "Asia/Bangkok" } });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /sheets_unsupported/);
  });
});

describe("1.1 verify.ts --sheets Wards,Users", () => {
  const verify = (dir: string, db: Parameters<typeof runnerOf>[0]) => runVerify({ inputDir: dir, db: runnerOf(db), sheets: SHEETS, reportPath: undefined });
  const check = (r: Awaited<ReturnType<typeof runVerify>>, name: string) => r.checks.find((c) => c.name === name)!;
  const seeded = async (db: Parameters<typeof runnerOf>[0], spec = seedSpec()) => {
    const dir = writeExport(spec);
    await runImport({ inputDir: dir, apply: true, db: runnerOf(db), sheets: SHEETS });
    return dir;
  };

  it("นำเข้าแล้วตรวจ → ผ่านทุกข้อที่ตรวจ; ข้ามการตรวจ Records/Logs (รายงานเป็น 'ข้าม' ไม่ใช่ผ่าน); ตรวจ no_password_material ครบ", async () => {
    await withDb(async (db) => {
      const r = await verify(await seeded(db), db);
      assert.equal(r.status, "pass", r.checks.filter((c) => c.status === "fail").map((c) => `${c.name}: ${c.problems.join("; ")}`).join("\n"));
      for (const name of ["import_batch", "row_counts", "sums", "field_by_field", "sampling", "flags_consistent", "no_password_material"]) assert.equal(check(r, name).status, "pass", name);
      assert.equal(check(r, "records_logs").status, "skipped");
      assert.match(renderVerifyText(r), /ข้าม/);
      assert.deepEqual([...new Set(r.samples.map((s) => s.sheet))].sort(), ["Users", "Wards"]);
    });
  });

  it("ไม่ได้ตรวจ Records/Logs: มีข้อมูลสถานะ/ประวัติในฐานภายหลัง ไม่ทำให้ตรวจล้ม", async () => {
    await withDb(async (db) => {
      const dir = await seeded(db);
      const w = (await db.query<{ id: number }>("SELECT id FROM wards LIMIT 1")).rows[0].id;
      await db.query("INSERT INTO reagent_status(ward_id, updated_at) VALUES ($1, now())", [w]);
      await db.query("INSERT INTO audit_log(id, ward_id, occurred_at, source) VALUES ('x1', $1, now(), 'web')", [w]);
      assert.equal((await verify(dir, db)).status, "pass");
    });
  });

  it("การผูกหอของช่างในฐานต่างจากไฟล์ (ขาด/เกิน/สลับ) → จับได้", async () => {
    await withDb(async (db) => {
      const dir = await seeded(db);
      await db.query("DELETE FROM user_wards WHERE ward_id = (SELECT id FROM wards WHERE name = 'หอทดสอบ C')");
      const r = await verify(dir, db);
      assert.equal(r.status, "fail");
      assert.equal(check(r, "row_counts").status, "fail");
      assert.equal(check(r, "field_by_field").status, "fail");
    });
    await withDb(async (db) => {
      const dir = await seeded(db);
      await db.query("INSERT INTO user_wards SELECT u.id, w.id FROM users u, wards w WHERE u.username = 'seed_user_a' AND w.name = 'หอทดสอบ B'");
      assert.equal(check(await verify(dir, db), "field_by_field").status, "fail");
    });
  });

  it("ผู้ใช้มี bcrypt/แฮชที่ไม่ตรงไฟล์ในฐาน → no_password_material ล้ม", async () => {
    await withDb(async (db) => {
      const dir = await seeded(db);
      await db.query("UPDATE users SET password_state = 'bcrypt', password_hash = '$2b$10$' || repeat('a', 53) WHERE username = 'seed_user_a'");
      const r = await verify(dir, db);
      assert.equal(check(r, "no_password_material").status, "fail");
    });
  });

  it("ผู้ใช้เปลี่ยน role/หอของ admin ในฐาน → จับได้", async () => {
    await withDb(async (db) => {
      const dir = await seeded(db);
      await db.query("UPDATE users SET ward_id = (SELECT id FROM wards LIMIT 1) WHERE username = 'seed_admin'");
      assert.equal(check(await verify(dir, db), "field_by_field").status, "fail");
    });
  });
});

