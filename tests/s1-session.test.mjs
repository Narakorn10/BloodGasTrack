// งานด่วน (S1-a + กันรหัสว่าง): ทุกฟังก์ชันที่หน้าเว็บเรียกตรง ๆ ผ่าน google.script.run ต้องมี session ที่ระบบออกให้จริง
// แอบอ้างด้วยการส่ง {role:'admin'} เข้ามาเองไม่ได้ และรหัสผ่านว่างล็อกอินไม่ได้
// รัน: npm test  (Node 24 ไม่ต้องติดตั้งอะไรเพิ่ม; ใช้ node --test "tests/**/*.test.mjs" เพราะ node --test tests/ ล้มบน Node 24)
// ข้อมูลผู้ใช้ รหัสผ่าน ชื่อหอ ในไฟล์นี้เป็นค่าสมมติทั้งหมด ไม่มีข้อมูลจากชีตจริง
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { loadCode, plain, seedSheets, snapshot, TEST_PASSWORDS } from "./helpers/gas-mock.mjs";

const CODE_URL = new URL("../Code.js", import.meta.url);

function fresh() {
  const env = loadCode(CODE_URL);
  return { ...env, ...seedSheets(env) };
}
// เรียกฟังก์ชันแล้วคืนข้อความ error (หรือ null ถ้าไม่ throw)
function thrown(fn) {
  try {
    fn();
  } catch (e) {
    return String(e && e.message);
  }
  return null;
}
function tokenOf(env, username) {
  const r = env.ctx.login(username, TEST_PASSWORDS[username]);
  assert.equal(r.success, true, `ล็อกอิน ${username} ต้องสำเร็จเพื่อเตรียมเทสต์`);
  return r.sessionToken;
}
function post(env, body) {
  const out = env.ctx.doPost({ postData: { contents: JSON.stringify(body) } });
  return plain(JSON.parse(out.getContent()));
}
const lastRow = (sh) => sh.rows[sh.rows.length - 1];
const colOf = (sh, header) => sh.rows[0].indexOf(header);

const FAKE_ADMIN = { role: "admin", fullName: "x" };
const FAKE_TECH = { role: "technician", ward: "NICU", username: "tech1", fullName: "x", company: "TESTCO" };

describe("S1-a: ต้องมี session จริง", () => {
  it("1) saveRecord ด้วยข้อมูลผู้ใช้ปลอม {role:'admin'} -> Unauthorized และชีตไม่เปลี่ยน", () => {
    const env = fresh();
    const before = snapshot(env.ss);
    assert.equal(thrown(() => env.ctx.saveRecord({ ward: "NICU", reagent: "42" }, FAKE_ADMIN)), "Unauthorized");
    assert.deepEqual(snapshot(env.ss), before);
  });

  it("2) getWardDataBatch ด้วย {role:'admin'} -> Unauthorized", () => {
    const env = fresh();
    assert.equal(thrown(() => env.ctx.getWardDataBatch("NICU", { role: "admin" })), "Unauthorized");
  });

  it("3) getWards ด้วย {role:'admin'} -> Unauthorized", () => {
    const env = fresh();
    assert.equal(thrown(() => env.ctx.getWards({ role: "admin" })), "Unauthorized");
  });

  it("4) getLastRecord / getLogs / saveServiceReport ด้วยข้อมูลผู้ใช้ปลอม -> Unauthorized ทุกตัว (และ token ที่ไม่ใช่ข้อความหรือไม่มีจริง)", () => {
    const env = fresh();
    const before = snapshot(env.ss);
    assert.equal(thrown(() => env.ctx.getLastRecord("NICU", { role: "admin" })), "Unauthorized");
    assert.equal(thrown(() => env.ctx.getLogs({ ward: "NICU" }, { role: "admin" })), "Unauthorized");
    assert.equal(thrown(() => env.ctx.saveServiceReport({ ward: "NICU", serviceWork: "x" }, FAKE_TECH)), "Unauthorized");
    // ค่าที่ไม่ใช่ข้อความ ค่าว่าง และข้อความที่ระบบไม่เคยออกให้ ต้องถูกปฏิเสธทุกฟังก์ชันสาธารณะที่ตรวจ token
    const calls = {
      getWardDataBatch: (t) => env.ctx.getWardDataBatch("NICU", t),
      getWards: (t) => env.ctx.getWards(t),
      getLastRecord: (t) => env.ctx.getLastRecord("NICU", t),
      getLogs: (t) => env.ctx.getLogs({ ward: "NICU" }, t),
      saveRecord: (t) => env.ctx.saveRecord({ ward: "NICU", reagent: "42" }, t),
      saveServiceReport: (t) => env.ctx.saveServiceReport({ ward: "NICU", serviceWork: "x" }, t),
    };
    // อาร์เรย์ที่ห่อ token จริง ([token]) ถูกแปลงเป็นข้อความเท่ากับ token จริงได้ ต้องไม่ถูกรับเพราะไม่ใช่ข้อความ
    const real = tokenOf(env, "nurse1");
    for (const [name, call] of Object.entries(calls)) {
      for (const bad of [undefined, null, "", "not-a-real-token", 123, ["x"], [real], FAKE_ADMIN]) {
        assert.equal(thrown(() => call(bad)), "Unauthorized", `${name}(${JSON.stringify(bad)}) ต้อง Unauthorized`);
      }
    }
    assert.deepEqual(snapshot(env.ss), before);
  });

  it("5) getWardDataBatch('NICU', token จริงของผู้ใช้ NICU) -> ได้ข้อมูล", () => {
    const env = fresh();
    const r = plain(env.ctx.getWardDataBatch("NICU", tokenOf(env, "nurse1")));
    assert.equal(r.success, true);
    assert.deepEqual(r.wards, ["NICU"]);
    assert.ok(Array.isArray(r.logs));
  });

  it("6) saveRecord(..., token จริง) -> บันทึกสำเร็จ และ Logs มี Actor = ผู้ใช้นั้น", () => {
    const env = fresh();
    const r = plain(env.ctx.saveRecord({ ward: "NICU", reagent: "42" }, tokenOf(env, "nurse1")));
    assert.equal(r.success, true);
    assert.equal(lastRow(env.records)[colOf(env.records, "Reagent (%)")], 42);
    assert.equal(lastRow(env.logs)[colOf(env.logs, "Actor Username")], "nurse1");
  });

  it("7) token จริงของผู้ใช้ NICU ขอ/อ่านล็อก/เขียนหอ ICU -> Forbidden ward (ตัวกันพัง)", () => {
    const env = fresh();
    const tok = tokenOf(env, "nurse1");
    assert.equal(thrown(() => env.ctx.getWardDataBatch("ICU", tok)), "Forbidden ward");
    assert.equal(thrown(() => env.ctx.getLastRecord("ICU", tok)), "Forbidden ward");
    assert.equal(thrown(() => env.ctx.getLogs({ ward: "ICU" }, tok)), "Forbidden ward");
    assert.equal(thrown(() => env.ctx.saveRecord({ ward: "ICU", reagent: "42" }, tok)), "Forbidden ward");
  });

  it("8) doPost: 6 action ที่ต้องล็อกอิน + login ทำงานเมื่อมี token / ไม่มี token ได้ Unauthorized (ตัวกันพัง frontend)", () => {
    const env = fresh();
    const nurse = tokenOf(env, "nurse1");
    const tech = tokenOf(env, "tech1");

    const ok = (body) => {
      const r = post(env, body);
      assert.equal(r.success, true, `${body.action} ด้วย token ต้องสำเร็จ แต่ได้ ${JSON.stringify(r)}`);
      return r;
    };
    assert.deepEqual(ok({ action: "getWards", sessionToken: nurse }).wards, ["NICU"]);
    assert.ok(Array.isArray(ok({ action: "getWardDataBatch", ward: "NICU", sessionToken: nurse }).logs));
    ok({ action: "getLastRecord", ward: "NICU", sessionToken: nurse });
    assert.ok(Array.isArray(ok({ action: "getLogs", ward: "NICU", sessionToken: nurse }).logs));
    ok({ action: "saveRecord", data: { ward: "NICU", reagent: "42" }, sessionToken: nurse });
    ok({ action: "saveServiceReport", data: { ward: "NICU", serviceWork: "ตรวจเครื่อง (ทดสอบ)" }, sessionToken: tech });
    const login = ok({ action: "login", username: "nurse1", password: TEST_PASSWORDS.nurse1 });
    assert.equal(typeof login.sessionToken, "string");

    // ไม่มี token (และไม่มีรหัส) -> Unauthorized ทั้ง 6 action
    for (const action of ["getWards", "getWardDataBatch", "getLastRecord", "getLogs", "saveRecord", "saveServiceReport"]) {
      const r = post(env, { action, ward: "NICU", data: { ward: "NICU", reagent: "42", serviceWork: "x" } });
      assert.deepEqual(r, { success: false, message: "Unauthorized" }, `${action} ไม่มี token ต้อง Unauthorized`);
    }

    // frontend ส่ง token เก่า + รหัสมาด้วย -> ระบบออก token ใหม่ให้ (พฤติกรรมเดิมต้องคงอยู่)
    const refreshed = post(env, { action: "getWards", sessionToken: "stale-token", username: "nurse1", password: TEST_PASSWORDS.nurse1 });
    assert.equal(refreshed.success, true);
    assert.equal(typeof refreshed.sessionToken, "string");
  });

  it("9) ฟังก์ชันระดับบนสุดของ Code.js ที่ชื่อไม่ลงท้าย _ มีแค่ 9 ตัวที่อนุญาต", () => {
    const src = readFileSync(CODE_URL, "utf8");
    const names = [];
    for (const m of src.matchAll(/^(?:async\s+)?function\s*\*?\s*([A-Za-z0-9_$]+)\s*\(/gm)) names.push(m[1]);
    // กันฟังก์ชันที่ประกาศเป็นตัวแปรระดับบนสุด เช่น const foo = function ... / const foo = () => ...
    for (const m of src.matchAll(/^(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z0-9_$]+\s*=>)/gm)) names.push(m[1]);
    const publicNames = names.filter((n) => !n.endsWith("_")).sort();
    assert.deepEqual(publicNames, ["doGet", "doPost", "getLastRecord", "getLogs", "getWardDataBatch", "getWards", "login", "saveRecord", "saveServiceReport"]);
  });
});

describe("S1-pw: กันรหัสว่าง", () => {
  it("10) ผู้ใช้ที่ช่อง Password ว่าง: login ด้วยรหัสว่าง / undefined / ช่องว่างล้วน -> ล้มทุกกรณี", () => {
    const env = fresh();
    for (const pw of ["", undefined, null, "   "]) {
      const r = plain(env.ctx.login("blankpw", pw));
      assert.equal(r.success, false, `login('blankpw', ${JSON.stringify(pw)}) ต้องล้ม`);
      assert.equal(r.message, "Invalid credentials");
    }
    // ชื่อผู้ใช้ว่าง / รหัสว่างของผู้ใช้ปกติ ก็ล้ม
    assert.equal(plain(env.ctx.login("", TEST_PASSWORDS.nurse1)).success, false);
    assert.equal(plain(env.ctx.login("   ", TEST_PASSWORDS.nurse1)).success, false);
    assert.equal(plain(env.ctx.login("nurse1", "")).success, false);
    // ทางเดียวกันผ่าน doPost
    assert.equal(post(env, { action: "login", username: "blankpw", password: "" }).success, false);
  });

  it("11) login('nurse1', รหัสถูก) -> สำเร็จ (รวมรหัสที่มีช่องว่างหัวท้าย ต้องไม่ถูกตัดก่อนแฮช) และรหัสผิดล้ม (ตัวกันพัง)", () => {
    const env = fresh();
    assert.equal(plain(env.ctx.login("nurse1", TEST_PASSWORDS.nurse1)).success, true);
    assert.equal(plain(env.ctx.login("padpw", TEST_PASSWORDS.padpw)).success, true);
    assert.equal(plain(env.ctx.login("nurse1", "wrong-pass")).success, false);
  });
});

// รอบแก้ที่ 1 (ผลตรวจ Reviewer): รหัสที่ไม่ใช่ข้อความ เช่น 0 / false ผ่าน hashPassword_ ได้เป็น '' ตรงกับช่องรหัสว่างในชีต
// frontend (api.ts: password?: string) และ index.html ส่งรหัสเป็นข้อความเสมอ จึงปฏิเสธชนิดอื่นได้โดยไม่กระทบผู้ใช้จริง
const INVALID = { success: false, message: "Invalid credentials" };
// ค่าที่ไม่ใช่ข้อความ (รวมอาร์เรย์ที่ห่อรหัสจริง ซึ่ง String() แล้วเท่ากับรหัสจริง)
const NON_STRING_PASSWORDS = () => [0, false, null, undefined, NaN, 1, true, [], [""], {}, [TEST_PASSWORDS.nurse1]];
// ค่าที่ส่งผ่าน JSON ได้ (doPost อ่านจาก JSON ข้ามค่า undefined/NaN)
const JSON_NON_STRING_PASSWORDS = () => [0, false, null, 1, true, [], [""], {}, [TEST_PASSWORDS.nurse1]];

describe("S1-pw รอบแก้ที่ 1: รหัสที่ไม่ใช่ข้อความต้องถูกปฏิเสธ", () => {
  it("12) login() ตรง ๆ: รหัสที่ไม่ใช่ข้อความ (0, false, null, undefined, NaN, อาร์เรย์, อ็อบเจ็กต์) -> Invalid credentials เหมือนกันทุกกรณี ทั้งผู้ใช้รหัสว่างและผู้ใช้ปกติ", () => {
    const env = fresh();
    for (const pw of NON_STRING_PASSWORDS()) {
      for (const user of ["blankpw", "nurse1"]) {
        assert.deepEqual(plain(env.ctx.login(user, pw)), INVALID, `login('${user}', ${String(JSON.stringify(pw))}) ต้อง Invalid credentials`);
      }
    }
    // ข้อความที่ว่างหรือช่องว่างล้วนยังล้มด้วยข้อความเดียวกัน
    for (const pw of ["", "   ", "\t", "\u00a0"]) {
      assert.deepEqual(plain(env.ctx.login("blankpw", pw)), INVALID);
    }
  });

  it("13) doPost action login: ส่ง password เป็น 0 / false / null / อาร์เรย์ / อ็อบเจ็กต์ หรือไม่ส่งเลย -> ไม่ได้ token", () => {
    const env = fresh();
    for (const pw of JSON_NON_STRING_PASSWORDS()) {
      for (const user of ["blankpw", "nurse1"]) {
        assert.deepEqual(post(env, { action: "login", username: user, password: pw }), INVALID, `doPost login ${user} password=${JSON.stringify(pw)}`);
      }
    }
    assert.deepEqual(post(env, { action: "login", username: "blankpw" }), INVALID);
  });

  it("14) เส้นทาง token เก่า + รหัส (authenticateRequest_): รหัสที่ไม่ใช่ข้อความ -> Unauthorized ไม่ได้ข้อมูลและไม่ได้ token ใหม่", () => {
    const env = fresh();
    for (const pw of JSON_NON_STRING_PASSWORDS()) {
      for (const user of ["blankpw", "nurse1"]) {
        const body = { action: "getWards", sessionToken: "stale-token", username: user, password: pw };
        assert.deepEqual(post(env, body), { success: false, message: "Unauthorized" }, `getWards ${user} password=${JSON.stringify(pw)}`);
        assert.equal(env.ctx.authenticateRequest_(JSON.parse(JSON.stringify(body))), null);
      }
    }
    // ไม่มี token เลย + รหัสไม่ใช่ข้อความ ก็เหมือนกัน
    assert.deepEqual(post(env, { action: "getWardDataBatch", ward: "NICU", username: "blankpw", password: 0 }), { success: false, message: "Unauthorized" });
  });
});
