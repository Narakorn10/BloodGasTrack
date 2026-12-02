// เทียบ audit.ts กับฟังก์ชันตัวจริงใน Code.js (โหลดอ่านอย่างเดียวใน sandbox ไม่แก้ไฟล์)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { buildAuditChanges, buildEventTypes } from "./audit";
import { parseAnyNum } from "./actions/records";

const code = readFileSync(fileURLToPath(new URL("../../../Code.js", import.meta.url)), "utf8");
const gas = vm.createContext({ console });
vm.runInContext(code, gas);
const fromGas = <T>(fn: string, ...args: unknown[]): T => {
  (gas as Record<string, unknown>).__args = JSON.parse(JSON.stringify(args));
  return JSON.parse(vm.runInContext(`JSON.stringify(${fn}(...__args))`, gas));
};

type R = Record<string, unknown>;
const base: R = { reagent: 90, reagentLot: "L1", reagentExpiry: "2027-01-01", reagentChangedAt: "2026-10-01T00:00:00.000Z",
  wash: 80, washLot: "W1", washExpiry: "2027-02-01", washChangedAt: "", qc: 70, qcLot: "Q1", qcExpiry: "2027-03-01", qcChangedAt: "",
  deprotein: false, condition: false, waste: "ไม่ได้ทิ้ง Waste", comment: "", serviceVisit: false, serviceCompany: "", serviceTechnician: "", serviceWork: "", servicePmPerformed: false };

const scenarios: Array<[string, R, R, R]> = [
  ["บันทึกครั้งแรก (ไม่มีของเดิม)", {}, { ...base, comment: "ครั้งแรก" }, { ward: "X", reagent: 90 }],
  ["ไม่เปลี่ยนอะไรเลย", base, base, { ward: "X" }],
  ["เปลี่ยน % อย่างเดียว", base, { ...base, reagent: 85 }, { reagent: 85 }],
  ["เปลี่ยนแพ็ก (วันที่เปลี่ยนเลื่อน)", base, { ...base, reagentChangedAt: "2026-11-01T00:00:00.000Z", reagentLot: "L2" }, { reagentPackChanged: true, reagentLot: "L2" }],
  ["ทำ deprotein ซ้ำ (ค่าเดิมเป็น true แล้ว)", { ...base, deprotein: true }, { ...base, deprotein: true }, { deprotein: true }],
  ["ทำ condition ครั้งแรก", base, { ...base, condition: true }, { condition: true }],
  ["ทิ้ง Waste + หมายเหตุ", base, { ...base, waste: "ทิ้ง Waste", comment: "ทิ้งแล้ว" }, { waste: "ทิ้ง Waste" }],
  ["เยี่ยมช่างในฟอร์มปกติ", base, { ...base, serviceVisit: true, serviceCompany: "บ.สมมติ", serviceWork: "PM", servicePmPerformed: true }, { serviceVisit: true }],
  ["หมายเหตุว่างช่องว่าง", base, { ...base, comment: "   " }, {}],
  ["เลขเป็นข้อความกับตัวเลข (90 กับ '90')", { ...base, reagent: "90" }, { ...base, reagent: 90 }, {}],
  ["ค่าเดิม null กับ ''", { ...base, qc: null }, { ...base, qc: "" }, {}],
];

describe("audit.ts ตรงกับ Code.js:803-862 ทุกกรณี", () => {
  for (const [name, before, after, submitted] of scenarios) {
    it(name, () => {
      expect(JSON.parse(JSON.stringify(buildAuditChanges(before, after, submitted)))).toEqual(fromGas("buildAuditChanges_", before, after, submitted));
      expect(buildEventTypes(before, after, submitted)).toEqual(fromGas("buildEventTypes_", before, after, submitted));
    });
  }
});

// ระบบใหม่ถือค่าเป็นเปอร์เซ็นต์ตรง ๆ จึงต่างจาก Code.js:parseAnyNum_ เฉพาะช่วง 0<n≤1 (Code.js คูณ 100)
describe("parseAnyNum ตรงกับ Code.js:parseAnyNum_ ยกเว้นช่วง 0<n≤1", () => {
  it.each([[""], [null], [undefined], ["abc"], ["90"], [0], ["1,5"], ["-3"], [250], ["55.55"]])("%j", (v) => {
    const g = fromGas<number | null>("parseAnyNum_", v === undefined ? null : v);
    expect(parseAnyNum(v)).toEqual(g);
  });
  it("ค่าที่ไม่ใช่ข้อความ/ตัวเลข (เช่น true) ไม่ถูกตีเป็น 1 → null", () => {
    expect(parseAnyNum(true)).toBeNull();
    expect(parseAnyNum({})).toBeNull();
  });
  it.each([["0.5", 0.5], [0.42, 0.42], [1, 1], ["1", 1], ["0,25", 0.25]])("%j ไม่คูณ 100 → %j", (v, expected) => {
    expect(parseAnyNum(v)).toBe(expected);
  });
});
