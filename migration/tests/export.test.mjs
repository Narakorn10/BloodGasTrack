// M2: เทสต์สคริปต์ส่งออกจากชีต (migration/export-sheets.gs) — อ่านอย่างเดียว ไม่ต่อชีตจริง ไม่ต่อเครือข่าย
// รัน: node --test "migration/tests/*.test.mjs"   (Node 24; ใช้ glob เพราะ node --test <โฟลเดอร์> ล้มบน Node 24)
// ตัวจำลอง Apps Script อยู่ในไฟล์นี้เอง (ไม่พึ่ง tests/helpers ของแพตช์งานด่วน) ข้อมูลทั้งหมดเป็นค่าสมมติ
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";

const SCRIPT_URL = new URL("../export-sheets.gs", import.meta.url);
const GITIGNORE_URL = new URL("../../.gitignore", import.meta.url);
const plain = (x) => JSON.parse(JSON.stringify(x));

// ---------- ตัวจำลอง: ทุกเมธอดที่ไม่ใช่การอ่านจะ throw ----------
const SHEET_READS = new Set(["getName", "getLastRow", "getLastColumn", "getRange", "getDataRange"]);
const RANGE_READS = new Set(["getValues", "getDisplayValues", "getFormulas", "getNumberFormats"]);
const SS_READS = new Set(["getSheets", "getSheetByName", "getSpreadsheetTimeZone", "getName"]);

function strict(target, allowed, label, log) {
  return new Proxy(target, {
    get(t, prop) {
      if (typeof prop === "symbol" || prop === "then") return t[prop];
      if (!allowed.has(prop)) {
        return () => {
          throw new Error(`ห้ามเรียก ${label}.${String(prop)} (ไม่ใช่การอ่าน)`);
        };
      }
      return (...args) => {
        log.push(`${label}.${prop}`);
        return t[prop](...args);
      };
    },
  });
}

// cell: ค่าธรรมดา หรือ { v, d, f, n } = ค่าดิบ, ค่าแสดง, สูตร, รูปแบบตัวเลข
const norm = (c) => (c !== null && typeof c === "object" && !(c instanceof Date) && "v" in c ? { v: c.v, d: c.d ?? (c.v instanceof Date ? c.v.toISOString() : String(c.v)), f: c.f ?? "", n: c.n ?? "General" } : { v: c, d: c instanceof Date ? c.toISOString() : String(c), f: "", n: "General" });

function fakeSheet(name, rows, log) {
  const grid = rows.map((r) => r.map(norm));
  const lastColumn = grid.reduce((m, r) => Math.max(m, r.length), 0);
  const cell = (r, c) => (grid[r] && grid[r][c]) || { v: "", d: "", f: "", n: "General" };
  const pick = (key, r0, c0, nr, nc) => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cell(r0 - 1 + i, c0 - 1 + j)[key]));
  const mkRange = (r0, c0, nr, nc) =>
    strict(
      {
        getValues: () => pick("v", r0, c0, nr, nc),
        getDisplayValues: () => pick("d", r0, c0, nr, nc),
        getFormulas: () => pick("f", r0, c0, nr, nc),
        getNumberFormats: () => pick("n", r0, c0, nr, nc),
      },
      RANGE_READS,
      "Range",
      log,
    );
  const sheet = {
    getName: () => name,
    getLastRow: () => grid.length,
    getLastColumn: () => lastColumn,
    getRange: (r, c, nr = 1, nc = 1) => mkRange(r, c, nr, nc),
    getDataRange: () => mkRange(1, 1, Math.max(1, grid.length), Math.max(1, lastColumn)),
  };
  return strict(sheet, SHEET_READS, "Sheet", log);
}

function makeEnv({ sheets, timeZone = "Asia/Bangkok", scriptTimeZone = "America/Los_Angeles", spreadsheetId = "FAKE-SPREADSHEET-ID-FOR-TEST" }) {
  const log = [];
  const driveCalls = [];
  const logger = [];
  const files = [];
  const ss = strict(
    {
      getSheets: () => sheets.map(([n, rows]) => fakeSheet(n, rows, log)),
      getSheetByName: (n) => {
        const f = sheets.find(([name]) => name === n);
        return f ? fakeSheet(n, f[1], log) : null;
      },
      getSpreadsheetTimeZone: () => timeZone,
      getName: () => "ชีตสมมติ",
    },
    SS_READS,
    "Spreadsheet",
    log,
  );
  const folder = strict(
    {
      createFile: (name, content, mime) => {
        files.push({ name, content, mime });
        return {};
      },
    },
    new Set(["createFile"]),
    "Folder",
    driveCalls,
  );
  const sandbox = {
    SpreadsheetApp: { openById: (id) => (log.push("SpreadsheetApp.openById"), (sandbox.__openedId = id), ss) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === "SPREADSHEET_ID" ? spreadsheetId : null) }) },
    DriveApp: strict({ createFolder: () => folder }, new Set(["createFolder"]), "DriveApp", driveCalls),
    Session: { getScriptTimeZone: () => scriptTimeZone },
    MimeType: { PLAIN_TEXT: "text/plain" },
    Logger: { log: (m) => logger.push(String(m)) },
  };
  return { sandbox, log, driveCalls, files, logger };
}

function load(env) {
  const ctx = vm.createContext(env.sandbox);
  vm.runInContext(readFileSync(SCRIPT_URL, "utf8"), ctx, { filename: "export-sheets.gs" });
  return ctx;
}

// ---------- ข้อมูลทดสอบสมมติ ----------
const D_TS = new Date("2026-01-05T03:04:05.000Z");
const D_EXPIRY = new Date("2026-12-31T17:00:00.000Z"); // = 2027-01-01 00:00 เวลา Asia/Bangkok (ชีตเก็บวันที่ล้วนเป็นเที่ยงคืนตามเวลาของชีต)
const FAKE_PW_1 = "fakehash-AAAA1111-ไม่ใช่รหัสจริง";
const FAKE_PW_2 = "fakehash-BBBB2222-ไม่ใช่รหัสจริง";

const RECORDS = [
  ["Timestamp", " Ward ", "Worker", "Reagent (%)", "Reagent Expiry", "Comment"],
  [{ v: D_TS, f: "" }, "NICU", "พยาบาลสมมติ", { v: 0.42, d: "42%", n: "0%" }, { v: D_EXPIRY, d: "01/01/2027", n: "dd/mm/yyyy" }, "ปกติ"],
  [D_TS, "ICU", "x", { v: 84, d: "84", f: "=B2*2", n: "0" }, "05/12/2026", ""],
];
const LOGS = [
  ["Timestamp", "Ward", "Log ID", "Changes JSON"],
  [D_TS, "NICU", "L-1", '[{"field":"reagent"}]'],
];
const USERS = [
  ["Username", "Password", "FullName", "Role", "Active", "Ward", "Company"],
  ["nurse1", FAKE_PW_1, "พยาบาล หนึ่ง (สมมติ)", "nurse", "TRUE", "NICU", ""],
  ["admin1", { v: FAKE_PW_2, d: FAKE_PW_2, f: `="${FAKE_PW_2}"`, n: "@" }, "ผู้ดูแล (สมมติ)", "admin", "", "", ""],
];
const WARDS = [["Ward"], ["NICU"], ["ICU"]];
const standardSheets = () => [["Records", RECORDS], ["Logs", LOGS], ["Users", USERS], ["Wards", WARDS]];

const isoFix = (rows) => rows.map((r) => r.map((c) => { const n = norm(c).v; return n instanceof Date ? n.toISOString() : n; }));

// ---------- ข้อ 1: ส่งออกครบ ----------
describe("① ได้ค่าดิบ ค่าแสดง สูตร รูปแบบตัวเลข และเวลาประจำชีตครบ", () => {
  it("ทุกชีตมี values / displayValues / formulas / numberFormats / valueTypes ตรงกับต้นฉบับ และบอกเวลาประจำชีต", () => {
    const env = makeEnv({ sheets: standardSheets() });
    const ctx = load(env);
    const out = plain(ctx.buildExport_(ctx.SpreadsheetApp.openById("x"), "2026-11-29T00:00:00.000Z"));
    assert.equal(out.spreadsheetTimeZone, "Asia/Bangkok");
    assert.equal(out.exportedAt, "2026-11-29T00:00:00.000Z");
    assert.deepEqual(out.missingSheets, []);

    const rec = out.sheets.Records;
    assert.equal(rec.rowCount, 3);
    assert.equal(rec.columnCount, 6);
    assert.deepEqual(rec.headers, ["Timestamp", "Ward", "Worker", "Reagent (%)", "Reagent Expiry", "Comment"]); // ตัดช่องว่างหัวท้ายของหัวคอลัมน์
    assert.deepEqual(rec.values, isoFix(RECORDS)); // ค่าดิบ: 0.42 ยังเป็น 0.42, วันที่เป็น ISO จริง, แถวหัวอยู่ที่ index 0 (= แถว 1 ในชีต)
    assert.equal(rec.values[1][3], 0.42);
    assert.equal(rec.displayValues[1][3], "42%");
    assert.equal(rec.numberFormats[1][3], "0%");
    assert.equal(rec.formulas[2][3], "=B2*2");
    assert.equal(rec.formulas[1][3], "");
    assert.equal(rec.displayValues[1][4], "01/01/2027");
    assert.equal(rec.values[1][4], "2026-12-31T17:00:00.000Z");
    assert.equal(rec.values[2][4], "05/12/2026"); // วันที่ที่เป็นข้อความ คงเป็นข้อความ (ตัวนำเข้า M3 ติดธง text_date)
    assert.deepEqual(rec.valueTypes[1], ["date", "string", "string", "number", "date", "string"]);
    assert.deepEqual(rec.valueTypes[2], ["date", "string", "string", "number", "string", "empty"]);
    assert.equal(out.sheets.Logs.rowCount, 2);
    assert.deepEqual(out.sheets.Wards.values, WARDS);
  });

  it("ชีตที่ไม่มีถูกรายงานใน missingSheets, ชีตอื่นไม่ถูกส่งออกแต่บอกชื่อไว้, ชีตว่างส่งออกเป็นอาร์เรย์ว่าง", () => {
    const env = makeEnv({ sheets: [["Records", RECORDS], ["Logs", []], ["Users", USERS], ["Notes", [["a"]]]] });
    const ctx = load(env);
    const out = plain(ctx.buildExport_(ctx.SpreadsheetApp.openById("x"), "t"));
    assert.deepEqual(out.missingSheets, ["Wards"]);
    assert.deepEqual(out.otherSheetsIgnored, ["Notes"]);
    assert.equal(out.sheets.Notes, undefined);
    assert.equal(out.sheets.Logs.rowCount, 0);
    assert.deepEqual(out.sheets.Logs.values, []);
    assert.deepEqual(out.sheets.Logs.headers, []);
  });
});

// ---------- ข้อ 2: อ่านอย่างเดียว ----------
const FORBIDDEN_TOKENS = [
  "UrlFetchApp", "MailApp", "GmailApp", "ScriptApp", "setSharing", "addEditor", "addViewer", "setOwner", "makeCopy", "moveTo", "setTrashed",
  "setValue", "setValues", "setFormula", "setFormulas", "appendRow", "insertSheet", "deleteSheet", "deleteRow", "deleteColumn", "insertRow", "insertColumn",
  "clearContent", "clear(", "clearFormat", "copyTo", "sort(", "setNote", "setNumberFormat", "setBackground", "setProtection", "protect(", "removeEditor",
  "getActiveSpreadsheet", "console.",
];
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/.*$/gm, "");

describe("② ไม่เรียกคำสั่งเขียน เครือข่าย อีเมล หรือแชร์", () => {
  it("รันครบทั้งชุดกับตัวจำลองที่ห้ามเมธอดเขียนทุกตัว: สำเร็จ และเรียกแต่เมธอดอ่าน + Drive แค่ createFolder/createFile", () => {
    const env = makeEnv({ sheets: standardSheets() });
    const ctx = load(env);
    ctx.exportSheetsToPrivateDrive(); // ถ้าเรียกเมธอดนอกรายการอ่าน ตัวจำลองจะ throw
    const allowed = new Set(["SpreadsheetApp.openById", "Spreadsheet.getSheets", "Spreadsheet.getSheetByName", "Spreadsheet.getSpreadsheetTimeZone", "Spreadsheet.getName",
      "Sheet.getName", "Sheet.getLastRow", "Sheet.getLastColumn", "Sheet.getRange", "Sheet.getDataRange", "Range.getValues", "Range.getDisplayValues", "Range.getFormulas", "Range.getNumberFormats"]);
    for (const c of env.log) assert.ok(allowed.has(c), `เรียกนอกรายการอ่าน: ${c}`);
    assert.deepEqual([...new Set(env.driveCalls)].sort(), ["DriveApp.createFolder", "Folder.createFile"]);
  });

  it("โค้ดของสคริปต์ (ไม่นับคอมเมนต์) ไม่มีคำสั่งเขียน/เครือข่าย/อีเมล/แชร์", () => {
    const code = stripComments(readFileSync(SCRIPT_URL, "utf8"));
    for (const token of FORBIDDEN_TOKENS) assert.ok(!code.includes(token), `พบ ${token} ในโค้ด`);
    assert.ok(!/\bfetch\s*\(/.test(code), "พบ fetch(");
  });

  it("ไฟล์ที่สร้างอยู่ในโฟลเดอร์ใหม่ของเจ้าของ ไม่ถูกแชร์ และไม่มี ID ของชีตในไฟล์หรือ log", () => {
    const env = makeEnv({ sheets: standardSheets(), spreadsheetId: "FAKE-ID-SHOULD-NOT-LEAK-9" });
    const ctx = load(env);
    ctx.exportSheetsToPrivateDrive();
    assert.equal(env.sandbox.__openedId, "FAKE-ID-SHOULD-NOT-LEAK-9"); // อ่านจาก Script Properties แล้วเปิดชีตด้วย ID นั้น
    assert.deepEqual(env.files.map((f) => f.name).sort(), ["manifest.json", "records.json", "logs.json", "users.json", "wards.json"].sort());
    for (const f of env.files) {
      assert.equal(f.mime, "text/plain");
      assert.doesNotThrow(() => JSON.parse(f.content), f.name);
      assert.ok(!f.content.includes("FAKE-ID-SHOULD-NOT-LEAK-9"), `${f.name} มี ID`);
    }
    for (const m of env.logger) assert.ok(!m.includes("FAKE-ID-SHOULD-NOT-LEAK-9") && !m.includes("fakehash"), `log มีข้อมูลที่ไม่ควรมี: ${m}`);
  });

  it("ไม่ได้ตั้ง SPREADSHEET_ID: หยุดด้วยข้อความชัดเจนและยังไม่เปิดชีตหรือสร้างไฟล์ใด ๆ", () => {
    const env = makeEnv({ sheets: standardSheets(), spreadsheetId: "" });
    const ctx = load(env);
    assert.throws(() => ctx.exportSheetsToPrivateDrive(), /SPREADSHEET_ID/);
    assert.equal(env.log.length, 0);
    assert.equal(env.files.length, 0);
  });
});

// ---------- ข้อ 3: Users ไม่มี Password ----------
describe("③ ไฟล์ Users ไม่มีคอลัมน์ Password เลย (P-4)", () => {
  const allText = (env) => env.files.map((f) => f.content).join("\n") + "\n" + env.logger.join("\n");
  const ALL_FAKES = [FAKE_PW_1, FAKE_PW_2, "fakehash-CCCC3333", "fakehash-DDDD4444"];

  it("เค้าโครงมาตรฐาน: ตัดคอลัมน์ B ออกจาก values / displayValues / formulas / numberFormats / valueTypes และหัวคอลัมน์", () => {
    const env = makeEnv({ sheets: standardSheets() });
    const ctx = load(env);
    const out = plain(ctx.buildExport_(ctx.SpreadsheetApp.openById("x"), "t"));
    const u = out.sheets.Users;
    // คอลัมน์ Password ถูกตัด; งาน 3.1 ต่อ legacySha256 ท้ายตาราง (ค่าปลอมของเทสต์นี้ไม่ใช่แฮช 64 ตัว จึงว่างทั้งหมด)
    assert.deepEqual(u.headers, ["Username", "FullName", "Role", "Active", "Ward", "Company", "legacySha256"]);
    assert.equal(u.columnCount, 7);
    assert.equal(u.rowCount, 3);
    for (const key of ["values", "displayValues", "formulas", "numberFormats", "valueTypes"]) {
      for (const row of u[key]) assert.equal(row.length, 7, `${key} ต้องกว้าง 7 คอลัมน์`);
    }
    assert.deepEqual(u.values[1], ["nurse1", "พยาบาล หนึ่ง (สมมติ)", "nurse", "TRUE", "NICU", "", ""]);
    assert.ok(!/password/i.test(JSON.stringify(out.sheets.Users)));
    // ชีตอื่นไม่ถูกตัดคอลัมน์
    assert.equal(out.sheets.Records.columnCount, 6);
    assert.equal(out.sheets.Wards.columnCount, 1);
  });

  it("ไฟล์ที่ส่งออกจริง (และ log) ไม่มีค่ารหัส/แฮชปลอมในที่ใดเลย แม้อยู่ในช่องค่าแสดง สูตร หรือรูปแบบ", () => {
    const env = makeEnv({ sheets: standardSheets() });
    load(env).exportSheetsToPrivateDrive();
    const text = allText(env);
    for (const fake of ALL_FAKES) assert.ok(!text.includes(fake), `พบค่าปลอม ${fake}`);
    const users = env.files.find((f) => f.name === "users.json").content;
    assert.ok(!/password/i.test(users), "users.json มีคำว่า password");
  });

  it("หัวคอลัมน์ B สะกดผิด/ถูกเปลี่ยนชื่อ ก็ยังตัดคอลัมน์ B ทิ้ง (ตัดตามตำแหน่ง เพราะระบบเดิมอ่านรหัสจากคอลัมน์ B)", () => {
    const users = [["Username", "Passwrd", "FullName"], ["u1", "fakehash-CCCC3333", "F"]];
    const env = makeEnv({ sheets: [["Users", users]] });
    const ctx = load(env);
    const out = plain(ctx.buildExport_(ctx.SpreadsheetApp.openById("x"), "t"));
    assert.deepEqual(out.sheets.Users.headers, ["Username", "FullName", "legacySha256"]);
    assert.ok(!JSON.stringify(out).includes("fakehash-CCCC3333"));
  });

  it("คอลัมน์อื่นที่ชื่อมีคำว่า password (ไม่สนตัวพิมพ์/ช่องว่าง) ก็ถูกตัดด้วย", () => {
    const users = [["Username", "Password", "FullName", " PassWord ", "Old_password_hash"], ["u1", "fakehash-DDDD4444", "F", "fakehash-CCCC3333", "fakehash-AAAA1111-ไม่ใช่รหัสจริง"]];
    const env = makeEnv({ sheets: [["Users", users]] });
    const ctx = load(env);
    const out = plain(ctx.buildExport_(ctx.SpreadsheetApp.openById("x"), "t"));
    assert.deepEqual(out.sheets.Users.headers, ["Username", "FullName", "legacySha256"]);
    assert.equal(out.sheets.Users.columnCount, 3);
    const text = JSON.stringify(out);
    for (const fake of ALL_FAKES) assert.ok(!text.includes(fake));
  });
});

// ---------- ข้อ 4: เวลาเป็น ISO ไม่ขึ้นกับเวลาของโปรเจกต์ ----------
describe("④ เวลาที่ส่งออกเป็น ISO ไม่ขึ้นกับเวลาของโปรเจกต์ standalone", () => {
  it("เปลี่ยนเวลาเครื่อง (TZ) และเวลาของสคริปต์ → ผลส่งออกเหมือนเดิมทุกไบต์ ยกเว้นเวลาที่ส่งออก", () => {
    const original = process.env.TZ;
    const offsets = new Set();
    const outputs = [];
    try {
      for (const tz of ["UTC", "Asia/Bangkok", "America/Los_Angeles", "Pacific/Kiritimati"]) {
        process.env.TZ = tz;
        offsets.add(new Date(2026, 0, 1, 12, 0).getTimezoneOffset()); // ยืนยันว่าเปลี่ยนเวลาเครื่องได้จริง
        for (const scriptTimeZone of ["America/Los_Angeles", "Pacific/Kiritimati", "UTC"]) {
          const env = makeEnv({ sheets: standardSheets(), scriptTimeZone });
          const ctx = load(env);
          outputs.push(JSON.stringify(ctx.buildExport_(ctx.SpreadsheetApp.openById("x"), "FIXED")));
        }
      }
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
    assert.ok(offsets.size >= 3, `เปลี่ยนเวลาเครื่องไม่ได้จริง (offsets=${[...offsets]})`);
    assert.equal(new Set(outputs).size, 1, "ผลส่งออกต่างกันเมื่อเวลาเครื่อง/เวลาสคริปต์ต่างกัน");
    const out = JSON.parse(outputs[0]);
    assert.equal(out.sheets.Records.values[1][4], "2026-12-31T17:00:00.000Z"); // วันหมดอายุ 1 ม.ค. 2027 ตามเวลาไทย ไม่เลื่อนวัน
    assert.equal(out.spreadsheetTimeZone, "Asia/Bangkok"); // ตัวนำเข้าใช้ค่านี้แปลงกลับเป็นวันที่ปฏิทิน
  });

  it("โค้ดไม่ใช้ตัวอ่านวัน/เวลาแบบเวลาท้องถิ่น (getFullYear, getDate, toLocale…, Utilities.formatDate)", () => {
    const code = stripComments(readFileSync(SCRIPT_URL, "utf8"));
    for (const token of ["getFullYear", "getMonth", "getDate", "getHours", "getMinutes", "getDay", "toLocale", "formatDate", "toDateString", "toString()", "getTimezoneOffset"]) {
      assert.ok(!code.includes(token), `พบ ${token}`);
    }
    assert.ok(code.includes("toISOString"));
  });
});

// ---------- ข้อ 5: .gitignore ----------
describe("⑤ .gitignore กันไฟล์ส่งออกหลุดขึ้น repo (เพิ่มต่อท้าย ไม่ทับ)", () => {
  it("มีกฎ migration/exports/ และ migration/.env* และกฎเดิมยังอยู่ครบ", () => {
    const lines = readFileSync(GITIGNORE_URL, "utf8").split(/\r?\n/);
    assert.ok(lines.includes("migration/exports/"));
    assert.ok(lines.includes("migration/.env*"));
    for (const keep of ["frontend/.next/", "frontend/node_modules/", ".clasprc.json", "frontend/.env.local", "frontend/.env.production.local", ".DS_Store"]) {
      assert.ok(lines.includes(keep), `กฎเดิมหาย: ${keep}`);
    }
    assert.ok(lines.indexOf("migration/exports/") > lines.indexOf("frontend/.env.production.local"), "ต้องต่อท้ายกฎเดิม");
  });
});

// ---------- งาน 3.1: ส่งออกแฮชเดิมเป็นคอลัมน์ legacySha256 ----------
const sha = (t) => createHash("sha256").update(t, "utf8").digest("hex");
const HA = sha("fake-pw-A-ZZ"), HB = sha("fake-pw-B-ZZ"), HC = sha("fake-pw-C-ZZ");

describe("⑥ งาน 3.1: Users ส่งออก legacySha256 เฉพาะค่าที่เป็นแฮช SHA-256 ตัวพิมพ์เล็ก 64 ตัว", () => {
  const exportUsers = (rows) => {
    const env = makeEnv({ sheets: [["Users", rows]] });
    const ctx = load(env);
    return { env, ctx, out: plain(ctx.buildExport_(ctx.SpreadsheetApp.openById("x"), "t")) };
  };
  const HEAD = ["Username", "Password", "FullName", "Role", "Active", "Ward", "Company"];

  it("คอลัมน์ legacySha256 ต่อท้าย: ค่าที่ตรง ^[0-9a-f]{64}$ เท่านั้นถูกส่งออก ที่เหลือเป็นค่าว่าง และคอลัมน์ Password ยังถูกตัด", () => {
    const { out } = exportUsers([
      HEAD,
      ["u1", HA, "ก", "admin", "TRUE", "", ""],                       // แฮชถูกต้อง
      ["u2", "plain-text-pw-ZZ", "ข", "nurse", "TRUE", "NICU", ""],  // รหัสข้อความตรง → ไม่ส่งออก
      ["u3", HB.toUpperCase(), "ค", "nurse", "TRUE", "NICU", ""],    // ตัวพิมพ์ใหญ่ → ไม่ส่งออก
      ["u4", HB.slice(1), "ง", "nurse", "TRUE", "NICU", ""],         // 63 ตัว
      ["u5", HB + "0", "จ", "nurse", "TRUE", "NICU", ""],            // 65 ตัว
      ["u6", HB + " ", "ฉ", "nurse", "TRUE", "NICU", ""],            // มีช่องว่างท้าย
      ["u7", "", "ช", "nurse", "TRUE", "NICU", ""],                  // ว่าง
      ["u8", 12345, "ซ", "nurse", "TRUE", "NICU", ""],               // ตัวเลข
      ["u9", { v: HC, d: HC, f: `="${HC}"`, n: "@" }, "ฌ", "tech", "TRUE", "NICU", ""], // ค่าจากสูตร: ใช้ค่าดิบที่คำนวณแล้ว
    ]);
    const u = out.sheets.Users;
    assert.deepEqual(u.headers, ["Username", "FullName", "Role", "Active", "Ward", "Company", "legacySha256"]);
    assert.equal(u.columnCount, 7);
    assert.deepEqual(u.values.slice(1).map((r) => r[6]), [HA, "", "", "", "", "", "", "", HC]);
    for (const key of ["values", "displayValues", "formulas", "numberFormats", "valueTypes"]) for (const row of u[key]) assert.equal(row.length, 7, key);
    assert.deepEqual(u.valueTypes.slice(1).map((r) => r[6]), ["string", "empty", "empty", "empty", "empty", "empty", "empty", "empty", "string"]);
    assert.deepEqual(u.values[0].slice(0, 6), ["Username", "FullName", "Role", "Active", "Ward", "Company"]);
    assert.deepEqual(out.droppedColumns.Users, [{ column: 2, header: "Password" }]); // ยังบอกว่าตัดคอลัมน์ Password
  });

  it("แฮชอยู่ที่เดียวคือ values ของคอลัมน์ legacySha256 (ไม่อยู่ใน displayValues / formulas / manifest / log) และรหัสข้อความตรงไม่หลุดเลย", () => {
    const env = makeEnv({ sheets: [["Users", [HEAD, ["u1", HA, "ก", "admin", "TRUE", "", ""], ["u2", "plain-text-pw-ZZ", "ข", "nurse", "TRUE", "NICU", ""]]]] });
    load(env).exportSheetsToPrivateDrive();
    const users = JSON.parse(env.files.find((f) => f.name === "users.json").content);
    const d = users.data;
    assert.equal(JSON.stringify(d.displayValues).includes(HA), false);
    assert.equal(JSON.stringify(d.formulas).includes(HA), false);
    assert.equal(JSON.stringify(d.values).split(HA).length - 1, 1);
    const others = env.files.filter((f) => f.name !== "users.json").map((f) => f.content).join("\n") + env.logger.join("\n");
    assert.equal(others.includes(HA), false);
    assert.ok(!(env.files.map((f) => f.content).join("\n") + env.logger.join("\n")).includes("plain-text-pw-ZZ"));
    assert.ok(!/password/i.test(env.files.find((f) => f.name === "users.json").content));
  });

  it("manifest และ log สรุปเป็นตัวเลขเท่านั้น (ส่งออกกี่คน / ไม่ส่งออกกี่คน)", () => {
    const env = makeEnv({ sheets: [["Users", [HEAD, ["u1", HA, "ก", "admin", "TRUE", "", ""], ["u2", HB, "ข", "nurse", "TRUE", "", ""], ["u3", "plain", "ค", "nurse", "TRUE", "", ""]]]] });
    load(env).exportSheetsToPrivateDrive();
    const manifest = JSON.parse(env.files.find((f) => f.name === "manifest.json").content);
    assert.deepEqual(manifest.usersLegacySha256, { exported: 2, notExported: 1 });
    assert.ok(env.logger.some((m) => /legacySha256|แฮช/.test(m) && /2/.test(m)));
    for (const m of env.logger) assert.ok(!m.includes(HA) && !m.includes(HB) && !m.includes("plain"));
  });

  it("ใช้เฉพาะคอลัมน์ B (ตำแหน่งที่ระบบเดิมอ่านรหัส) แม้หัวสะกดผิด; คอลัมน์อื่นที่ชื่อมี password ถูกตัดและไม่ถูกนำมาเป็น legacySha256", () => {
    const { out } = exportUsers([
      ["Username", "Passwrd", "FullName", "Old_password_hash"],
      ["u1", HA, "ก", HB],
    ]);
    const u = out.sheets.Users;
    assert.deepEqual(u.headers, ["Username", "FullName", "legacySha256"]);
    assert.deepEqual(u.values[1], ["u1", "ก", HA]);
    assert.equal(JSON.stringify(out).includes(HB), false);
  });

  it("ชีต Users ว่าง/มีแต่หัวคอลัมน์ ไม่ล้ม; ชีตอื่นไม่ได้คอลัมน์ legacySha256", () => {
    const { out } = exportUsers([HEAD]);
    assert.deepEqual(out.sheets.Users.headers, ["Username", "FullName", "Role", "Active", "Ward", "Company", "legacySha256"]);
    const env = makeEnv({ sheets: standardSheets() });
    const ctx = load(env);
    const all = plain(ctx.buildExport_(ctx.SpreadsheetApp.openById("x"), "t"));
    for (const n of ["Records", "Logs", "Wards"]) assert.ok(!all.sheets[n].headers.includes("legacySha256"), n);
  });

  it("สคริปต์ยังอ่านอย่างเดียวและไม่คำนวณแฮช/เทียบรหัส (ไม่เรียก computeDigest)", () => {
    const code = stripComments(readFileSync(SCRIPT_URL, "utf8"));
    assert.ok(!code.includes("computeDigest") && !code.includes("Utilities."));
  });
});
