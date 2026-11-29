// ตัวจำลอง Google Apps Script สำหรับเทสต์ Code.js ในเครื่อง (ไม่แตะชีตจริง ไม่ต่อเครือข่าย)
// โหลด Code.js เข้า node:vm แล้วให้ SpreadsheetApp / CacheService / LockService / Utilities / ContentService เป็นของจำลองในหน่วยความจำ
// ข้อมูลผู้ใช้ รหัสผ่าน และชื่อหอในเทสต์เป็นค่าสมมติทั้งหมด ห้ามใช้ข้อมูลจากชีตจริง
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// ---- ชีตจำลอง: เก็บเป็นอาร์เรย์ 2 มิติ ----
class FakeSheet {
  constructor(name) {
    this.name = name;
    this.rows = [];
  }
  getLastRow() {
    return this.rows.length;
  }
  getLastColumn() {
    return this.rows.reduce((max, r) => Math.max(max, r.length), 0);
  }
  appendRow(values) {
    this.rows.push([...values]);
  }
  getDataRange() {
    return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn()));
  }
  getRange(row, col, numRows = 1, numCols = 1) {
    const sheet = this;
    return {
      getRow: () => row,
      getValues() {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const src = sheet.rows[row - 1 + r] || [];
          const line = [];
          for (let c = 0; c < numCols; c++) line.push(src[col - 1 + c] === undefined ? "" : src[col - 1 + c]);
          out.push(line);
        }
        return out;
      },
      setValues(values) {
        values.forEach((line, r) => {
          while (sheet.rows.length < row + r) sheet.rows.push([]);
          const dst = sheet.rows[row - 1 + r];
          line.forEach((v, c) => {
            while (dst.length < col - 1 + c) dst.push("");
            dst[col - 1 + c] = v;
          });
        });
      },
      setValue(v) {
        this.setValues([[v]]);
      },
    };
  }
  createTextFinder(text) {
    const sheet = this;
    const state = { matchCase: true, entire: false };
    const hits = () => {
      const found = [];
      const needle = state.matchCase ? String(text) : String(text).toLowerCase();
      sheet.rows.forEach((line, r) =>
        line.forEach((cell) => {
          const hay = state.matchCase ? String(cell) : String(cell).toLowerCase();
          if (state.entire ? hay === needle : hay.includes(needle)) found.push({ getRow: () => r + 1 });
        }),
      );
      return found;
    };
    const finder = {
      matchCase(v) {
        state.matchCase = v;
        return finder;
      },
      matchEntireCell(v) {
        state.entire = v;
        return finder;
      },
      findAll: () => hits(),
      findNext: () => hits()[0] || null,
    };
    return finder;
  }
}

class FakeSpreadsheet {
  constructor() {
    this.sheets = new Map();
  }
  getSheetByName(name) {
    return this.sheets.get(name) || null;
  }
  insertSheet(name) {
    const sh = new FakeSheet(name);
    this.sheets.set(name, sh);
    return sh;
  }
}

// ---- สร้างสภาพแวดล้อมและโหลด Code.js ----
export function loadCode(codeUrl) {
  const ss = new FakeSpreadsheet();
  const cacheStore = new Map();
  const cache = {
    put: (k, v) => void cacheStore.set(k, String(v)),
    get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
  };
  const sandbox = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" },
      getUuid: () => randomUUID(),
      computeDigest: (_alg, input) => Array.from(createHash("sha256").update(String(input)).digest(), (b) => (b > 127 ? b - 256 : b)),
      base64EncodeWebSafe: (s) => Buffer.from(String(s)).toString("base64url"),
      base64DecodeWebSafe: (s) => Array.from(Buffer.from(String(s), "base64url")),
      newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes.map((b) => b & 255)).toString("utf8") }),
    },
    ContentService: {
      MimeType: { JSON: "JSON" },
      createTextOutput: (content) => ({ content, setMimeType() { return this; }, getContent() { return this.content; } }),
    },
    HtmlService: {
      XFrameOptionsMode: { DEFAULT: "DEFAULT" },
      createHtmlOutputFromFile: () => ({ setTitle() { return this; }, setXFrameOptionsMode() { return this; } }),
    },
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(readFileSync(codeUrl, "utf8"), ctx, { filename: "Code.js" });
  const evalIn = (src) => vm.runInContext(src, ctx);
  return { ctx, ss, evalIn, cacheStore };
}

// ใส่ข้อมูลสมมติลงชีต Users / Wards / Records / Logs โดยไม่เรียกฟังก์ชันของ Code.js ที่ชื่ออาจเปลี่ยน (initSheets)
// รหัสผ่านทดสอบเป็นค่าสมมติ แล้วเก็บเป็นแฮชด้วย hashPassword_ ของ Code.js เอง
export const TEST_PASSWORDS = {
  nurse1: "test-pass-nurse1",
  nurse2: "test-pass-nurse2",
  admin1: "test-pass-admin1",
  tech1: "test-pass-tech1",
  padpw: " pad pw ", // รหัสจริงที่มีช่องว่างหัวท้าย ต้องล็อกอินได้ (ห้ามตัดช่องว่างก่อนแฮช)
};

export function seedSheets(env) {
  const { ss, evalIn, ctx } = env;
  const hash = (p) => ctx.hashPassword_(p);

  const users = ss.insertSheet("Users");
  users.appendRow(evalIn("USER_HEADERS"));
  // Username, Password, FullName, Role, Active, Ward, Company
  users.appendRow(["nurse1", hash(TEST_PASSWORDS.nurse1), "Nurse One (test)", "nurse", "TRUE", "NICU", ""]);
  users.appendRow(["nurse2", hash(TEST_PASSWORDS.nurse2), "Nurse Two (test)", "nurse", "TRUE", "ICU", ""]);
  users.appendRow(["admin1", hash(TEST_PASSWORDS.admin1), "Admin One (test)", "admin", "TRUE", "", ""]);
  users.appendRow(["tech1", hash(TEST_PASSWORDS.tech1), "Tech One (test)", "technician", "TRUE", "NICU", "TESTCO"]);
  users.appendRow(["blankpw", "", "Blank Pw (test)", "nurse", "TRUE", "NICU", ""]);
  users.appendRow(["padpw", hash(TEST_PASSWORDS.padpw), "Pad Pw (test)", "nurse", "TRUE", "NICU", ""]);

  const wards = ss.insertSheet("Wards");
  wards.appendRow(["Ward"]);
  wards.appendRow(["NICU"]);
  wards.appendRow(["ICU"]);

  const records = ss.insertSheet("Records");
  records.appendRow(evalIn("BASE_HEADERS.concat(PACK_DATE_HEADERS, SERVICE_HEADERS)"));
  const logs = ss.insertSheet("Logs");
  logs.appendRow(evalIn("BASE_HEADERS.concat(PACK_DATE_HEADERS, SERVICE_HEADERS, LOG_AUDIT_HEADERS)"));
  return { users, wards, records, logs };
}

// ภาพรวมเนื้อหาชีต (ใช้เทียบก่อน/หลังว่าชีตไม่เปลี่ยน)
export function snapshot(ss) {
  const out = {};
  for (const [name, sh] of ss.sheets) out[name] = JSON.stringify(sh.rows);
  return out;
}

// ค่าที่ออกจาก vm เป็นอ็อบเจ็กต์คนละ realm เทียบ deepEqual ตรง ๆ ไม่ได้ จึงแปลงผ่าน JSON ก่อน
export const plain = (x) => JSON.parse(JSON.stringify(x));
