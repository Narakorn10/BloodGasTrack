// S2: ค่าแฮชที่เก็บในชีต Users ต้องใช้แทนรหัสผ่านตอนล็อกอินไม่ได้
// ข้อมูลผู้ใช้และรหัสในไฟล์นี้เป็นค่าสมมติทั้งหมด ไม่มีข้อมูลจากชีตจริง
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadCode, plain, seedSheets, TEST_PASSWORDS } from "./helpers/gas-mock.mjs";

const CODE_URL = new URL("../Code.js", import.meta.url);

function fresh() {
  const env = loadCode(CODE_URL);
  return { ...env, ...seedSheets(env) };
}
const storedOf = (env, username) => env.users.rows.find((r) => String(r[0]) === username)[1];
const addUser = (env, username, storedPassword) =>
  env.users.appendRow([username, storedPassword, `${username} (test)`, "nurse", "TRUE", "NICU", ""]);

describe("S2: แฮชในชีตใช้แทนรหัสผ่านไม่ได้", () => {
  it("1) ส่งค่าแฮชที่เก็บในชีตเป็นรหัส -> ปฏิเสธ (ทั้ง login ตรง ๆ และ doPost) แม้เป็นแอดมิน", () => {
    const env = fresh();
    for (const username of ["nurse1", "admin1"]) {
      const stored = storedOf(env, username);
      assert.match(stored, /^[0-9a-f]{64}$/, "ข้อมูลทดสอบต้องเก็บเป็นแฮช");
      const r = plain(env.ctx.login(username, stored));
      assert.equal(r.success, false);
      assert.equal(r.message, "Invalid credentials");
      assert.equal(r.sessionToken, undefined);
      const out = JSON.parse(env.ctx.doPost({ postData: { contents: JSON.stringify({ action: "login", username, password: stored }) } }).getContent());
      assert.equal(out.success, false);
      assert.equal(out.sessionToken, undefined);
    }
  });

  it("2) รหัสถูกต้องของผู้ใช้ที่เก็บเป็นแฮช -> ผ่าน", () => {
    const env = fresh();
    for (const username of ["nurse1", "admin1", "padpw"]) {
      assert.equal(plain(env.ctx.login(username, TEST_PASSWORDS[username])).success, true, username);
    }
  });

  it("3) รหัสผิด -> ปฏิเสธ (ทั้งผู้ใช้แบบแฮชและแบบข้อความตรง ๆ)", () => {
    const env = fresh();
    addUser(env, "legacy1", "legacy-pass-test");
    assert.equal(plain(env.ctx.login("nurse1", "wrong-pass")).success, false);
    assert.equal(plain(env.ctx.login("legacy1", "wrong-pass")).success, false);
  });

  it("4) ข้อจำกัดที่ยอมรับชั่วคราว: รหัสข้อความตรง ๆ แบบเก่า (ไม่ใช่แฮช) ยังล็อกอินได้ จนกว่าเจ้าของรัน migratePasswordsToHash_", () => {
    const env = fresh();
    addUser(env, "legacy1", "legacy-pass-test");
    assert.equal(plain(env.ctx.login("legacy1", "legacy-pass-test")).success, true);
  });

  it("5) กรณีขอบ: รหัสข้อความตรง ๆ ที่หน้าตาเหมือนแฮช 64 hex ถูกถือเป็นแฮช -> ล็อกอินด้วยตัวมันเองไม่ได้", () => {
    const env = fresh();
    const lookalike = "a".repeat(64);
    addUser(env, "edge1", lookalike);
    assert.equal(plain(env.ctx.login("edge1", lookalike)).success, false);
  });

  it("6) ไม่เขียนชีตตอนล็อกอิน (ไม่แปลงอัตโนมัติ)", () => {
    const env = fresh();
    addUser(env, "legacy1", "legacy-pass-test");
    const before = JSON.stringify(env.users.rows);
    env.ctx.login("legacy1", "legacy-pass-test");
    env.ctx.login("nurse1", TEST_PASSWORDS.nurse1);
    assert.equal(JSON.stringify(env.users.rows), before);
  });
});
