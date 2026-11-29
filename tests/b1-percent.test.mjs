// B1: ค่า % ต้องไม่ถูกคูณ 100 ซ้ำ (Code.js)
// รัน: node --test tests/b1-percent.test.mjs
// ไฟล์นี้อยู่ได้เอง (มีตัวจำลองชีตในไฟล์) ใช้ Code.js ตัวจริงผ่าน node:vm — ไม่แตะ Apps Script/ชีตจริง
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import vm from "node:vm";
import { createHash, randomUUID } from "node:crypto";

const OLD_COMMIT = "9858529fcbbc7d9bdd41c6e00ad75efdc3f01d47"; // โค้ดก่อนแก้ B1 (ใช้ในฉากย้อนเวอร์ชันเท่านั้น)
const NEW_CODE = readFileSync(new URL("../Code.js", import.meta.url), "utf8");
let oldCode = null;
try {
  oldCode = execFileSync("git", ["show", `${OLD_COMMIT}:Code.js`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
} catch { /* ไม่มี commit เก่าในเครื่อง → ข้ามฉากย้อนเวอร์ชัน */ }

const sha = (s) => createHash("sha256").update(String(s)).digest("hex");

function sheet(rows) {
  const s = {
    rows,
    getLastRow: () => s.rows.length,
    getLastColumn: () => Math.max(0, ...s.rows.map((r) => r.length)),
    getDataRange: () => ({ getValues: () => s.rows.map((r) => r.slice()) }),
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValues: () => s.rows.slice(r - 1, r - 1 + nr).map((x) => {
        const o = x.slice(c - 1, c - 1 + nc);
        while (o.length < nc) o.push("");
        return o;
      }),
      setValues: (v) => v.forEach((row, i) => row.forEach((x, j) => { (s.rows[r - 1 + i] || (s.rows[r - 1 + i] = []))[c - 1 + j] = x; })),
      setValue() {},
    }),
    appendRow: (r) => s.rows.push(r.slice()),
    createTextFinder: (t) => {
      const hits = [];
      s.rows.forEach((row, i) => row.forEach((c) => { if (String(c).toLowerCase() === String(t).toLowerCase()) hits.push({ getRow: () => i + 1 }); }));
      const f = { matchCase: () => f, matchEntireCell: () => f, findAll: () => hits, findNext: () => hits[0] || null };
      return f;
    },
  };
  return s;
}

function env(code, records = [], logs = []) {
  const S = {
    Users: sheet([["Username", "Password", "FullName", "Role", "Active", "Ward", "Company"], ["n", sha("p"), "พยาบาลตัวอย่าง", "ward", "TRUE", "A", ""]]),
    Records: sheet(records),
    Logs: sheet(logs),
    Wards: sheet([["Ward"], ["A"]]),
  };
  const cache = new Map();
  const ctx = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => S[n] || null, insertSheet: (n) => (S[n] = sheet([])) }) },
    Utilities: {
      getUuid: () => randomUUID(),
      DigestAlgorithm: { SHA_256: 1 },
      computeDigest: (_a, s) => Array.from(createHash("sha256").update(String(s)).digest()).map((b) => (b > 127 ? b - 256 : b)),
    },
    CacheService: { getScriptCache: () => ({ put: (k, v) => cache.set(k, v), get: (k) => cache.get(k) ?? null }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 1 } },
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  const post = (b) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(b) } }).text);
  const tok = post({ action: "login", username: "n", password: "p" }).sessionToken;
  const base = {
    reagentExpiry: "", reagentLot: "", reagentPackChanged: false, washExpiry: "", washLot: "", washPackChanged: false,
    qcExpiry: "", qcLot: "", qcPackChanged: false, comment: "", deprotein: false, condition: false,
    waste: "ไม่ได้ทิ้ง Waste", ward: "A", worker: "x", reagent: "", wash: "", qc: "",
  };
  const save = (d) => post({ action: "saveRecord", sessionToken: tok, data: { ...base, ...d } });
  const last = () => post({ action: "getLastRecord", sessionToken: tok, ward: "A" }).record;
  const cell = (sh, h) => {
    const H = S[sh].rows[0];
    const r = S[sh].rows[S[sh].rows.length - 1];
    return r[H.indexOf(h)];
  };
  return { ctx, S, tok, save, last, cell, post };
}

const H = ["Timestamp", "Ward", "Worker", "Reagent (%)", "Reagent Expiry", "Wash (%)", "Wash Expiry", "QC (%)", "QC Expiry", "Comment", "Deprotein", "Condition", "Waste", "Reagent Lot", "Wash Lot", "QC Lot"];
const oldRow = ["2026-11-01T00:00:00Z", "A", "x", 0.42, "", 80, "", 30, "", "", "ไม่ได้ทำ", "ไม่ได้ทำ", "ไม่ได้ทิ้ง Waste", "", "", ""];
// สำเนาใหม่ทุกครั้ง: ตัวจำลองแก้แถวในที่เดิม ถ้าใช้ร่วมกันเทสต์จะกวนกัน
const oldRecords = () => [H.slice(), oldRow.slice()];
// เส้นทางของ index.html (google.script.run.saveRecord) : หลังงานด่วนรับ token · ก่อนงานด่วน (main เดิม) รับ user ที่ได้จาก token
const viaIndexHtml = (e, d) => (/function saveRecord\(data, sessionToken\)/.test(NEW_CODE) ? e.ctx.saveRecord(d, e.tok) : e.ctx.saveRecord(d, e.ctx.getSessionUser_(e.tok)));
const R = (e) => e.cell("Records", "Reagent (%)");

// ---- 1–11: พฤติกรรมหลัก ----
test("1 ส่ง reagent 1 → ชีตเก็บ 1 (ไม่ใช่ 100)", () => { const e = env(NEW_CODE); e.save({ reagent: 1 }); assert.equal(R(e), 1); });
test("2 ส่ง qc 0.5 → ชีตเก็บ 0.5 (ไม่ใช่ 50)", () => { const e = env(NEW_CODE); e.save({ qc: 0.5 }); assert.equal(e.cell("Records", "QC (%)"), 0.5); });
test("3 ข้อความ \"42.5\" → 42.5 และ \"1\" → 1", () => {
  const e = env(NEW_CODE); e.save({ reagent: "42.5", wash: "1" });
  assert.equal(R(e), 42.5); assert.equal(e.cell("Records", "Wash (%)"), 1);
});
test("4 ช่องว่าง → ใช้ค่าเดิม (ตัวกันพัง)", () => { const e = env(NEW_CODE); e.save({ reagent: 60 }); e.save({ wash: 70 }); assert.equal(e.last().reagent, 60); });
test("5 ค่า 150 / -5 / \"12abc\" ถูกปฏิเสธ และชีตไม่เปลี่ยน", () => {
  for (const v of [150, -5, "12abc"]) {
    const e = env(NEW_CODE); const r = e.save({ reagent: v });
    assert.equal(r.success, false, `ต้องปฏิเสธ ${JSON.stringify(v)}`); assert.ok(e.S.Records.rows.length <= 1);
  }
});
test("6 บันทึก 1 แล้วการ์ดแสดง 1", () => { const e = env(NEW_CODE); e.save({ reagent: 1 }); assert.equal(e.last().reagent, 1); });
test("7 บันทึก 1 แล้วบันทึกแค่ Wash → Reagent ยังเป็น 1 (ไม่ถูกคูณซ้ำ)", () => {
  const e = env(NEW_CODE); e.save({ reagent: 1 }); e.save({ wash: 70 });
  assert.equal(R(e), 1); assert.equal(e.last().reagent, 1);
});
test("8 แถวเก่าไม่มีป้าย 0.42 → การ์ดแสดง 42 (ตัวกันพัง)", () => { const e = env(NEW_CODE, oldRecords()); assert.equal(e.last().reagent, 42); });
test("9 แถวเก่า 0.42 แล้วบันทึกแค่ Wash → ชีตเก็บ 42 พร้อมป้าย 0-100", () => {
  const e = env(NEW_CODE, oldRecords()); e.save({ wash: 70 });
  const pf = e.S.Records.rows[0].indexOf("Pct Format");
  assert.equal(R(e), 42); assert.ok(pf >= 0); assert.equal(e.S.Records.rows[1][pf], "0-100");
});
test("10 Logs แถวใหม่มีป้าย และหน้าประวัติอ่าน 1 เป็น 1", () => {
  const e = env(NEW_CODE); e.save({ reagent: 1 });
  const logs = e.post({ action: "getLogs", sessionToken: e.tok, ward: "A" }).logs;
  assert.equal(logs[0].reagent, 1); assert.equal(e.cell("Logs", "Pct Format"), "0-100");
});
test("11 เส้นทาง index.html (saveRecord(data, token)) ได้ผลเดียวกับข้อ 1", () => {
  const e = env(NEW_CODE); viaIndexHtml(e, { reagent: 1, ward: "A" }); assert.equal(R(e), 1);
});

// ---- 12–15: ตัวรับค่า ----
test("12 ข้อความ \".5\" → 0.5 และ \"1e1\" → 10 (รูปแบบที่ช่อง type=number ของ index.html ส่งได้)", () => {
  const e = env(NEW_CODE); const r = e.save({ reagent: ".5", wash: "1e1" });
  assert.equal(r.success, true); assert.equal(R(e), 0.5); assert.equal(e.cell("Records", "Wash (%)"), 10);
});
test("13 เส้นทาง index.html ส่ง \".5\" → ไม่ throw และชีตเก็บ 0.5", () => {
  const e = env(NEW_CODE); viaIndexHtml(e, { reagent: ".5", ward: "A" }); assert.equal(R(e), 0.5);
});
test("14 \"12.345\" / \"0x10\" / true / \"Infinity\" / \"42%\" ถูกปฏิเสธ และชีตไม่เปลี่ยน", () => {
  for (const v of ["12.345", "0x10", true, "Infinity", "42%"]) {
    const e = env(NEW_CODE); const r = e.save({ reagent: v });
    assert.equal(r.success, false, `ต้องปฏิเสธ ${JSON.stringify(v)}`); assert.ok(e.S.Records.rows.length <= 1);
  }
});
test("15 ขอบ 0 / 100 / \"99.99\" / \" 42 \" ผ่านและเก็บตามจริง", () => {
  for (const [v, w] of [[0, 0], [100, 100], ["99.99", 99.99], [" 42 ", 42]]) {
    const e = env(NEW_CODE); const r = e.save({ reagent: v });
    assert.equal(r.success, true); assert.equal(R(e), w);
  }
});

// ---- ข้อควรระวังของ Reviewer ----
test("R-1 \"-0\" / \"-.0\" / ตัวเลข -0 ต้องถูกเก็บเป็น 0 (ไม่ใช่ -0)", () => {
  for (const v of ["-0", "-.0", -0]) {
    const e = env(NEW_CODE); const r = e.save({ reagent: v });
    assert.equal(r.success, true, `ต้องรับ ${JSON.stringify(v)}`);
    assert.ok(Object.is(R(e), 0), `เก็บเป็น ${Object.is(R(e), -0) ? "-0" : R(e)}`);
  }
});
test("R-2 ปัดเป็นทศนิยม 2 ตำแหน่ง: 0.1+0.2 ต้องเก็บ 0.3 ไม่ใช่ 0.30000000000000004", () => {
  const e = env(NEW_CODE); const r = e.save({ reagent: 0.1 + 0.2 });
  assert.equal(r.success, true); assert.equal(R(e), 0.3);
});
test("R-3 รับค่าอื่นที่ช่อง type=number ส่งได้: \"5.\" \"+5\" \"00.5\" \"1E2\" \"1e-1\"", () => {
  for (const [v, w] of [["5.", 5], ["+5", 5], ["00.5", 0.5], ["1E2", 100], ["1e-1", 0.1]]) {
    const e = env(NEW_CODE); const r = e.save({ reagent: v });
    assert.equal(r.success, true, `ต้องรับ ${JSON.stringify(v)}`); assert.equal(R(e), w);
  }
});
test("R-4 ปฏิเสธ \"1e3\" \"100.001\" \"5e-3\" \"1,5\" \".\" แล้วชีตไม่เปลี่ยน", () => {
  for (const v of ["1e3", "100.001", "5e-3", "1,5", "."]) {
    const e = env(NEW_CODE); const r = e.save({ reagent: v });
    assert.equal(r.success, false, `ต้องปฏิเสธ ${JSON.stringify(v)}`); assert.ok(e.S.Records.rows.length <= 1);
  }
});

// ---- 16: ตัวกันพัง ----
test("16 Logs เก่า (ไม่มีป้าย) ยัง isLegacy และอ่าน 0.42 เป็น 42 · แถวมีป้ายที่ % ว่าง (เช่น รายงานช่าง) อ่านเป็น null ไม่ใช่ 0", () => {
  const LH = [...H, "Pct Format", "Schema Version"];
  const legacy = [...oldRow, "", ""]; // ต่อท้ายเป็นแถวใหม่ ไม่แก้ oldRow
  const noPct = ["2026-11-02T00:00:00Z", "A", "x", "", "", "", "", "", "", "", "ไม่ได้ทำ", "ไม่ได้ทำ", "ไม่ได้ทิ้ง Waste", "", "", "", "0-100", ""];
  const e = env(NEW_CODE, [], [LH, legacy, noPct]);
  const logs = e.post({ action: "getLogs", sessionToken: e.tok, ward: "A" }).logs;
  const byTs = (p) => logs.find((l) => l.timestamp.startsWith(p));
  assert.equal(byTs("2026-11-01").isLegacy, true);
  assert.equal(byTs("2026-11-01").reagent, 42);
  assert.equal(byTs("2026-11-02").reagent, null);
});

// ---- ฉากย้อนเวอร์ชัน (บันทึกพฤติกรรม: ค่าที่โค้ดเก่าเขียนระหว่างย้อนจะเสียถาวร) ----
const rb = (name, fn) => test(name, { skip: oldCode ? false : "ไม่มี commit เก่าในเครื่อง (git show ไม่ได้)" }, fn);
rb("R1 ใหม่บันทึก 1 → ย้อนเป็นเก่า → เก่าบันทึกแค่ Wash → เดินหน้ากลับ: ชีตเก็บ 100 ป้ายยังเป็น 0-100 การ์ดแสดง 100", () => {
  const n = env(NEW_CODE); n.save({ reagent: 1 });
  const o = env(oldCode, n.S.Records.rows, n.S.Logs.rows); o.save({ wash: 70 });
  const pf = n.S.Records.rows[0].indexOf("Pct Format");
  const back = env(NEW_CODE, n.S.Records.rows, n.S.Logs.rows);
  assert.equal(n.S.Records.rows[1][3], 100); assert.equal(n.S.Records.rows[1][pf], "0-100"); assert.equal(back.last().reagent, 100);
});
rb("R2 ระหว่างย้อนกลับเก่าบันทึก qc 0.5 → ชีตเก็บ 50 → เดินหน้ากลับการ์ดแสดง 50", () => {
  const n = env(NEW_CODE); n.save({ reagent: 1 });
  const o = env(oldCode, n.S.Records.rows, n.S.Logs.rows); o.save({ qc: 0.5 });
  assert.equal(env(NEW_CODE, n.S.Records.rows, n.S.Logs.rows).last().qc, 50);
});
rb("R3 วิธีหาแถวที่โดน: Logs ที่โค้ดเก่าเขียนมี Pct Format ว่าง ส่วนของโค้ดใหม่เป็น 0-100", () => {
  const n = env(NEW_CODE); n.save({ reagent: 1 });
  const o = env(oldCode, n.S.Records.rows, n.S.Logs.rows); o.save({ wash: 70 });
  const L = n.S.Logs.rows; const pf = L[0].indexOf("Pct Format");
  assert.equal(L.length, 3); assert.equal(L[1][pf], "0-100"); assert.ok(L[2][pf] === "" || L[2][pf] === undefined);
});
rb("R5 ทางแก้: หลังเดินหน้ากลับ ผู้ใช้กรอก 1 ใหม่ทางเว็บ → ชีตเก็บ 1 การ์ดแสดง 1", () => {
  const n = env(NEW_CODE); n.save({ reagent: 1 });
  const o = env(oldCode, n.S.Records.rows, n.S.Logs.rows); o.save({ wash: 70 });
  const back = env(NEW_CODE, n.S.Records.rows, n.S.Logs.rows); back.save({ reagent: 1 });
  assert.equal(n.S.Records.rows[1][3], 1); assert.equal(back.last().reagent, 1);
});
