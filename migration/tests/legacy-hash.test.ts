// งาน 3.1: ย้ายแฮช SHA-256 เดิมของผู้ใช้ไปเป็น users.legacy_sha256 เพื่อให้ /api/rpc ให้ล็อกอินด้วยรหัสเดิมได้ (ทางเลือก A)
// ทุกค่าเป็นค่าสมมติ: แฮชทั้งหมดคำนวณจากข้อความสมมติในไฟล์นี้ ไม่ใช่ข้อมูลจริง
// รัน: node --test "migration/tests/*.test.ts"
process.env.TZ = "Asia/Bangkok";

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { ImportStop, renderReportText, runImport } from "../import.ts";
import { runVerify, renderVerifyText } from "../verify.ts";
import type { VerifyReport } from "../verify.ts";
import { messySpec, runnerOf, untouchable, withDb, writeExport } from "./helpers/fixtures.ts";
import type { ExportSpec, Rows } from "./helpers/fixtures.ts";

const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const H1 = sha("ทดสอบ-ZZ-รหัส1"), H2 = sha("ทดสอบ-ZZ-รหัส2"), H3 = sha("ทดสอบ-ZZ-รหัส3"), H4 = sha("ทดสอบ-ZZ-รหัส4");
const ALL_HASHES = [H1, H2, H3, H4];

// messySpec: ผู้ใช้แถว 2..7 = u_admin, u_nurse, u_tech, U_NURSE (ซ้ำ → ถูกปฏิเสธ), u_x, (ชื่อว่าง → ถูกปฏิเสธ)
function specWithHashes(hashes: string[], header = "legacySha256"): ExportSpec {
  const spec = messySpec();
  const users = spec.Users as Rows;
  spec.Users = users.map((row, i) => [...row, i === 0 ? header : hashes[i - 1] ?? ""]);
  return spec;
}
const GOOD = [H1, "", H2, H3, "", H4]; // u_nurse และ u_x ไม่มีแฮช (รหัสข้อความตรงในชีต → ไม่ส่งออก)

const textOf = (x: unknown) => JSON.stringify(x);

describe("3.1 นำเข้า: แฮชเดิมลง users.legacy_sha256 ที่ API อ่าน", () => {
  it("ผู้ใช้ที่มีแฮชเป็น legacy_sha256 (เก็บค่าตรงตัว, password_hash ว่าง); ผู้ใช้ที่ไม่มีแฮชเป็น must_reset", async () => {
    await withDb(async (db) => {
      await runImport({ inputDir: writeExport(specWithHashes(GOOD)), apply: true, db: runnerOf(db) });
      const u = await db.query<Record<string, unknown>>("SELECT username, password_state, password_hash, legacy_sha256 FROM users ORDER BY username_key");
      const by = Object.fromEntries(u.rows.map((x) => [x.username as string, x]));
      assert.deepEqual(Object.keys(by).sort(), ["u_admin", "u_nurse", "u_tech", "u_x"]);
      assert.equal(by.u_admin.password_state, "legacy_sha256");
      assert.equal(by.u_admin.legacy_sha256, H1);
      assert.equal(by.u_tech.password_state, "legacy_sha256");
      assert.equal(by.u_tech.legacy_sha256, H2); // แถวซ้ำ (H3) ไม่ถูกนำมาใช้
      for (const n of ["u_nurse", "u_x"]) {
        assert.equal(by[n].password_state, "must_reset");
        assert.equal(by[n].legacy_sha256, null);
      }
      for (const x of u.rows) assert.equal(x.password_hash, null); // bcrypt เกิดจากการล็อกอินครั้งแรกเท่านั้น
    });
  });

  it("ไม่มีคอลัมน์ legacySha256 เลย (ไฟล์แบบเดิม) → ทุกคนเป็น must_reset เหมือนเดิม", async () => {
    await withDb(async (db) => {
      await runImport({ inputDir: writeExport(messySpec()), apply: true, db: runnerOf(db) });
      const u = await db.query<{ password_state: string }>("SELECT password_state FROM users");
      assert.ok(u.rows.length > 0 && u.rows.every((x) => x.password_state === "must_reset"));
    });
  });

  it("import_raw ของ Users ไม่มีคีย์/ค่า legacySha256 และไม่มีแฮชในตารางใดนอกจาก users.legacy_sha256", async () => {
    await withDb(async (db) => {
      await runImport({ inputDir: writeExport(specWithHashes(GOOD)), apply: true, db: runnerOf(db) });
      const raw = await db.query<{ raw: Record<string, unknown> }>("SELECT raw FROM import_raw WHERE sheet = 'Users'");
      assert.ok(raw.rows.length > 0);
      for (const r of raw.rows) assert.ok(!Object.keys(r.raw).some((k) => /legacy|sha|password/i.test(k)), Object.keys(r.raw).join(","));
      for (const t of ["wards", "reagent_status", "audit_log", "import_raw"]) {
        const text = (await db.query<{ t: string }>(`SELECT coalesce(string_agg(row_to_json(x)::text, ' '), '') AS t FROM ${t} x`)).rows[0].t;
        for (const h of ALL_HASHES) assert.ok(!text.includes(h), `${t} มีแฮช`);
      }
    });
  });

  it("รายงาน (JSON และข้อความ) นับ legacy_sha256 / must_reset เป็นตัวเลขเท่านั้น ไม่มีแฮช/ชื่อผู้ใช้/ชื่อ-สกุล", async () => {
    await withDb(async (db) => {
      const r = await runImport({ inputDir: writeExport(specWithHashes(GOOD)), apply: true, db: runnerOf(db) });
      assert.deepEqual(r.report.passwords, { legacy_sha256: 2, must_reset: 2 });
      const all = textOf(r.report) + renderReportText(r.report);
      for (const h of ALL_HASHES) assert.ok(!all.includes(h), "รายงานมีแฮช");
      for (const v of ["u_admin", "u_nurse", "u_tech", "u_x", "ZZ1", "ZZ2", "ZZ3", "ZZ7"]) assert.ok(!all.includes(v), `รายงานมี ${v}`);
      assert.match(renderReportText(r.report), /legacy_sha256 = 2/);
      assert.match(renderReportText(r.report), /must_reset = 2/);
      assert.ok(!/ผู้ใช้ทุกคนเข้าเป็น must_reset/.test(renderReportText(r.report)), "หมายเหตุเดิมที่บอกว่าทุกคน must_reset ต้องถูกแก้");
    });
  });

  it("ซ้อมแห้ง (ไม่ apply) ก็นับตัวเลขได้และไม่แตะฐาน", async () => {
    const r = await runImport({ inputDir: writeExport(specWithHashes(GOOD)), apply: false, db: untouchable });
    assert.deepEqual(r.report.passwords, { legacy_sha256: 2, must_reset: 2 });
  });
});

describe("3.1 ค่าในคอลัมน์ legacySha256 ที่ไม่ใช่แฮชตามกฎ → หยุดก่อนแตะฐาน (ไม่แสดงค่า)", () => {
  const bad: [string, string][] = [
    ["ตัวพิมพ์ใหญ่", H1.toUpperCase()],
    ["สั้น 63 ตัว", H1.slice(1)],
    ["ยาว 65 ตัว", H1 + "0"],
    ["มีช่องว่างท้าย", H1 + " "],
    ["รหัสข้อความตรง", "ZZ-plain-pw-1"],
    ["bcrypt", "$2b$12$" + "z".repeat(53)],
  ];
  for (const [label, value] of bad) {
    it(label, async () => {
      let thrown: unknown;
      await runImport({ inputDir: writeExport(specWithHashes([value, ...GOOD.slice(1)])), apply: true, db: untouchable }).catch((e) => { thrown = e; });
      assert.ok(thrown instanceof ImportStop && thrown.code === "legacy_sha256_invalid", String((thrown as Error)?.message));
      const msg = String((thrown as Error).message) + String((thrown as Error).stack);
      assert.ok(!msg.includes(value.trim()) && !msg.includes(H1), "ข้อความมีค่า");
      assert.match(String((thrown as Error).message), /แถว \d+/);
    });
  }

  it("แฮช/ค่าคล้ายแฮชในคอลัมน์อื่นของ Users ยังหยุดเหมือนเดิม แม้มีคอลัมน์ legacySha256 ที่ถูกต้อง", async () => {
    const spec = specWithHashes(GOOD);
    (spec.Users as Rows)[1][1] = H4; // FullName ของแถว 2 เป็นแฮช
    let thrown: unknown;
    await runImport({ inputDir: writeExport(spec), apply: true, db: untouchable }).catch((e) => { thrown = e; });
    assert.ok(thrown instanceof ImportStop && thrown.code === "password_like_value");
    assert.ok(!String((thrown as Error).message).includes(H4));
  });

  it("คอลัมน์ที่ชื่อมีคำว่า password ยังหยุด (legacySha256 เป็นชื่อเดียวที่ยอม)", async () => {
    for (const header of ["Password", "legacyPassword", "Sha256Password"]) {
      let thrown: unknown;
      await runImport({ inputDir: writeExport(specWithHashes(GOOD, header)), apply: true, db: untouchable }).catch((e) => { thrown = e; });
      assert.ok(thrown instanceof ImportStop && thrown.code === "password_column_present", header);
    }
  });

  it("คอลัมน์ชื่อ legacySha256 ในชีตอื่น (Records/Logs/Wards) ไม่ถูกยกเว้น", async () => {
    const spec = specWithHashes(GOOD);
    const wards = spec.Wards as Rows;
    spec.Wards = wards.map((r, i) => [...r, i === 0 ? "legacySha256" : H1]);
    let thrown: unknown;
    await runImport({ inputDir: writeExport(spec), apply: true, db: untouchable }).catch((e) => { thrown = e; });
    assert.ok(thrown instanceof ImportStop, "ต้องหยุด");
  });
});

describe("3.1 verify.ts สอดคล้องกับแฮชเดิม", () => {
  const verify = (dir: string, db: PGlite) => runVerify({ inputDir: dir, db: runnerOf(db) });
  const check = (r: VerifyReport, n: string) => r.checks.find((c) => c.name === n)!;
  const problems = (r: VerifyReport, n: string) => check(r, n).problems.join("\n");
  const setup = async (db: PGlite) => {
    const dir = writeExport(specWithHashes(GOOD));
    await runImport({ inputDir: dir, apply: true, db: runnerOf(db) });
    return dir;
  };

  it("นำเข้าถูกต้อง → ผ่านทุกข้อ (รวม no_password_material) และรายงานเป็นตัวเลข ไม่มีแฮช", async () => {
    await withDb(async (db) => {
      const r = await verify(await setup(db), db);
      assert.equal(r.status, "pass", r.checks.filter((c) => c.status === "fail").map((c) => `${c.name}: ${c.problems.join("; ")}`).join("\n"));
      assert.equal(check(r, "no_password_material").status, "pass");
      const all = textOf(r) + renderVerifyText(r);
      for (const h of ALL_HASHES) assert.ok(!all.includes(h));
      assert.match(all, /legacy_sha256/);
    });
  });

  it("แฮชในฐานต่างจากไฟล์ส่งออก → ล้ม โดยไม่แสดงแฮชทั้งสองค่า", async () => {
    await withDb(async (db) => {
      const dir = await setup(db);
      await db.query("UPDATE users SET legacy_sha256 = $1 WHERE username = 'u_admin'", [H4]);
      const r = await verify(dir, db);
      assert.equal(r.status, "fail");
      assert.equal(check(r, "field_by_field").status, "fail");
      const all = textOf(r) + renderVerifyText(r);
      assert.ok(!all.includes(H1) && !all.includes(H4));
    });
  });

  it("ผู้ใช้ที่ควรเป็น must_reset กลับมีแฮช / ผู้ใช้ที่ควรมีแฮชกลายเป็น must_reset / เป็น bcrypt → ล้ม", async () => {
    const mutations = [
      "UPDATE users SET password_state = 'legacy_sha256', legacy_sha256 = '" + H4 + "' WHERE username = 'u_nurse'",
      "UPDATE users SET password_state = 'must_reset', legacy_sha256 = NULL WHERE username = 'u_admin'",
      "UPDATE users SET password_state = 'bcrypt', legacy_sha256 = NULL, password_hash = '$2b$10$zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz' WHERE username = 'u_admin'",
    ];
    for (const sql of mutations) {
      await withDb(async (db) => {
        const dir = await setup(db);
        await db.query(sql);
        const r = await verify(dir, db);
        assert.equal(r.status, "fail", sql);
      });
    }
  });

  it("แฮชหลุดเข้า import_raw ของ Users (คีย์ใดก็ตาม) → ล้ม", async () => {
    await withDb(async (db) => {
      const dir = await setup(db);
      await db.query(`UPDATE import_raw SET raw = raw || jsonb_build_object('FullName', '${H1}') WHERE sheet = 'Users' AND row_number = 2`);
      const r = await verify(dir, db);
      assert.equal(check(r, "no_password_material").status, "fail");
      assert.ok(!(textOf(r) + problems(r, "no_password_material")).includes(H1));
    });
  });

  it("จำนวน legacy_sha256 / must_reset ในฐานเทียบกับไฟล์ส่งออก (ตัวเลขเท่านั้น)", async () => {
    await withDb(async (db) => {
      const dir = await setup(db);
      await db.query("UPDATE users SET password_state = 'must_reset', legacy_sha256 = NULL WHERE username = 'u_tech'");
      const r = await verify(dir, db);
      assert.equal(check(r, "sums").status, "fail");
      assert.match(problems(r, "sums"), /legacy_sha256/);
    });
  });
});

describe("3.1 ไฟล์ส่งออกจริงมีแฮช ต้องไม่ขึ้น repo", () => {
  it("migration/exports/ และ migration/.env* ถูก .gitignore (git check-ignore)", async () => {
    const { execFileSync } = await import("node:child_process");
    const root = path.resolve(import.meta.dirname, "../..");
    for (const p of ["migration/exports/users.json", "migration/exports/manifest.json", "migration/exports/import-report.json", "migration/.env.local", "bloodgas-export-2026-11-29T00-00-00-000Z/users.json", "migration/bloodgas-export-x/users.json", "frontend/bloodgas-export-x/users.json"]) {
      assert.doesNotThrow(() => execFileSync("git", ["-C", root, "check-ignore", "-q", "--", p]), `${p} ไม่ถูก ignore`);
    }
    const lines = readFileSync(path.join(root, ".gitignore"), "utf8").split(/\r?\n/);
    assert.ok(lines.includes("migration/exports/"));
    assert.ok(lines.includes("bloodgas-export-*/"));
  });
});
