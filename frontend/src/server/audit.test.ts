// ค่าที่คาดหวังด้านล่างคือผลของ buildAuditChanges_/buildEventTypes_/parseAnyNum_ ใน Code.js เดิม (Code.js:803-862)
// ที่บันทึกเป็นค่าคงที่ไว้แล้ว — เทสต์นี้จึงไม่ต้องอ่าน Code.js อีก (Code.js ถูกลบใน PR #25; ต้นฉบับ Code.js:803-862 ดูได้ใน git history ที่ commit 5465ef3)
import { describe, expect, it } from "vitest";
import { buildAuditChanges, buildEventTypes } from "./audit";
import { parseAnyNum } from "./actions/records";

type R = Record<string, unknown>;
const base: R = { reagent: 90, reagentLot: "L1", reagentExpiry: "2027-01-01", reagentChangedAt: "2026-10-01T00:00:00.000Z",
  wash: 80, washLot: "W1", washExpiry: "2027-02-01", washChangedAt: "", qc: 70, qcLot: "Q1", qcExpiry: "2027-03-01", qcChangedAt: "",
  deprotein: false, condition: false, waste: "ไม่ได้ทิ้ง Waste", comment: "", serviceVisit: false, serviceCompany: "", serviceTechnician: "", serviceWork: "", servicePmPerformed: false };

const scenarios: Array<[string, R, R, R, Array<{ field: string; before: unknown; after: unknown }>, string[]]> = [
  ["บันทึกครั้งแรก (ไม่มีของเดิม)", {}, { ...base, comment: "ครั้งแรก" }, { ward: "X", reagent: 90 }, [{ field: "reagent", before: "", after: 90 }, { field: "reagentLot", before: "", after: "L1" }, { field: "reagentExpiry", before: "", after: "2027-01-01" }, { field: "reagentChangedAt", before: "", after: "2026-10-01T00:00:00.000Z" }, { field: "wash", before: "", after: 80 }, { field: "washLot", before: "", after: "W1" }, { field: "washExpiry", before: "", after: "2027-02-01" }, { field: "qc", before: "", after: 70 }, { field: "qcLot", before: "", after: "Q1" }, { field: "qcExpiry", before: "", after: "2027-03-01" }, { field: "deprotein", before: "", after: false }, { field: "condition", before: "", after: false }, { field: "waste", before: "", after: "ไม่ได้ทิ้ง Waste" }, { field: "comment", before: "", after: "ครั้งแรก" }], ["status_update", "comment"]],
  ["ไม่เปลี่ยนอะไรเลย", base, base, { ward: "X" }, [], ["status_update"]],
  ["เปลี่ยน % อย่างเดียว", base, { ...base, reagent: 85 }, { reagent: 85 }, [{ field: "reagent", before: 90, after: 85 }], ["status_update"]],
  ["เปลี่ยนแพ็ก (วันที่เปลี่ยนเลื่อน)", base, { ...base, reagentChangedAt: "2026-11-01T00:00:00.000Z", reagentLot: "L2" }, { reagentPackChanged: true, reagentLot: "L2" }, [{ field: "reagentLot", before: "L1", after: "L2" }, { field: "reagentChangedAt", before: "2026-10-01T00:00:00.000Z", after: "2026-11-01T00:00:00.000Z" }], ["pack_change", "status_update"]],
  ["ทำ deprotein ซ้ำ (ค่าเดิมเป็น true แล้ว)", { ...base, deprotein: true }, { ...base, deprotein: true }, { deprotein: true }, [{ field: "deprotein", before: true, after: true }], ["maintenance"]],
  ["ทำ condition ครั้งแรก", base, { ...base, condition: true }, { condition: true }, [{ field: "condition", before: false, after: true }], ["maintenance"]],
  ["ทิ้ง Waste + หมายเหตุ", base, { ...base, waste: "ทิ้ง Waste", comment: "ทิ้งแล้ว" }, { waste: "ทิ้ง Waste" }, [{ field: "waste", before: "ไม่ได้ทิ้ง Waste", after: "ทิ้ง Waste" }, { field: "comment", before: "", after: "ทิ้งแล้ว" }], ["waste", "comment"]],
  ["เยี่ยมช่างในฟอร์มปกติ", base, { ...base, serviceVisit: true, serviceCompany: "บ.สมมติ", serviceWork: "PM", servicePmPerformed: true }, { serviceVisit: true }, [{ field: "serviceVisit", before: false, after: true }, { field: "serviceCompany", before: "", after: "บ.สมมติ" }, { field: "serviceWork", before: "", after: "PM" }, { field: "servicePmPerformed", before: false, after: true }], ["service_visit"]],
  ["หมายเหตุว่างช่องว่าง", base, { ...base, comment: "   " }, {}, [], ["status_update"]],
  ["เลขเป็นข้อความกับตัวเลข (90 กับ '90')", { ...base, reagent: "90" }, { ...base, reagent: 90 }, {}, [], ["status_update"]],
  ["ค่าเดิม null กับ ''", { ...base, qc: null }, { ...base, qc: "" }, {}, [], ["status_update"]],
];

describe("audit.ts ให้ผลเดียวกับ Code.js:803-862 ทุกกรณี (ค่าคงที่)", () => {
  for (const [name, before, after, submitted, changes, events] of scenarios) {
    it(name, () => {
      expect(JSON.parse(JSON.stringify(buildAuditChanges(before, after, submitted)))).toEqual(changes);
      expect(buildEventTypes(before, after, submitted)).toEqual(events);
    });
  }
});

// ระบบใหม่ถือค่าเป็นเปอร์เซ็นต์ตรง ๆ จึงต่างจาก Code.js:parseAnyNum_ เฉพาะช่วง 0<n≤1 (Code.js คูณ 100)
describe("parseAnyNum ให้ผลเดียวกับ Code.js:parseAnyNum_ ยกเว้นช่วง 0<n≤1 (ค่าคงที่)", () => {
  it.each<[unknown, number | null]>([[ "", null], [null, null], [undefined, null], ["abc", null], ["90", 90], [0, 0], ["1,5", 1.5], ["-3", -3], [250, 250], ["55.55", 55.55]])("%j → %j", (v, expected) => {
    expect(parseAnyNum(v)).toEqual(expected);
  });
  it("ค่าที่ไม่ใช่ข้อความ/ตัวเลข (เช่น true) ไม่ถูกตีเป็น 1 → null", () => {
    expect(parseAnyNum(true)).toBeNull();
    expect(parseAnyNum({})).toBeNull();
  });
  it.each([["0.5", 0.5], [0.42, 0.42], [1, 1], ["1", 1], ["0,25", 0.25]])("%j ไม่คูณ 100 → %j", (v, expected) => {
    expect(parseAnyNum(v)).toBe(expected);
  });
});
