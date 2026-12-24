import { describe, expect, it } from "vitest";
import { reagentStatus, daysUntil } from "./status";

const NOW = new Date("2026-11-30T03:00:00Z"); // 10:00 เวลาไทย วันที่ 30 พ.ย. 2026

describe("daysUntil (นับวันตามเวลาไทย)", () => {
  it("วันนี้ = 0, พรุ่งนี้ = 1, เมื่อวาน = -1", () => {
    expect(daysUntil("2026-11-30", NOW)).toBe(0);
    expect(daysUntil("2026-12-01", NOW)).toBe(1);
    expect(daysUntil("2026-11-29", NOW)).toBe(-1);
  });
  it("ข้ามเที่ยงคืนไทย (UTC ยังเป็นวันก่อน) นับเป็นวันใหม่แล้ว", () => {
    expect(daysUntil("2026-12-01", new Date("2026-11-30T18:30:00Z"))).toBe(0);
  });
  it("วันที่เสีย/ว่าง → null", () => {
    expect(daysUntil("", NOW)).toBeNull();
    expect(daysUntil("abc", NOW)).toBeNull();
  });
});

describe("reagentStatus", () => {
  it("≥ 30% และหมดอายุอีกนาน = ปกติ", () => expect(reagentStatus(30, "2027-06-01", NOW).level).toBe("ok"));
  it("10–29% = ใกล้หมด", () => {
    expect(reagentStatus(29, "2027-06-01", NOW).level).toBe("low");
    expect(reagentStatus(10, "2027-06-01", NOW).level).toBe("low");
  });
  it("< 10% = ต้องเปลี่ยน", () => {
    const s = reagentStatus(9, "2027-06-01", NOW);
    expect(s.level).toBe("replace");
    expect(s.reason).toBe("เหลือน้อยกว่า 10%");
  });
  it("หมดอายุภายใน 7 วัน (รวมวันที่ 7) = ต้องเปลี่ยน แม้ % ยังเยอะ", () => {
    expect(reagentStatus(90, "2026-12-07", NOW)).toMatchObject({ level: "replace", reason: "หมดอายุใน 7 วัน" });
    expect(reagentStatus(90, "2026-12-08", NOW).level).toBe("ok");
  });
  it("หมดอายุแล้ว / วันนี้ = ต้องเปลี่ยน พร้อมเหตุผล", () => {
    expect(reagentStatus(90, "2026-11-29", NOW)).toMatchObject({ level: "replace", reason: "หมดอายุแล้ว" });
    expect(reagentStatus(90, "2026-11-30", NOW)).toMatchObject({ level: "replace", reason: "หมดอายุวันนี้" });
  });
  it("ไม่มีค่า % → unknown", () => expect(reagentStatus(null, "2027-06-01", NOW).level).toBe("unknown"));
  it("ไม่มีวันหมดอายุ ตัดสินจาก % อย่างเดียว", () => expect(reagentStatus(50, "", NOW).level).toBe("ok"));
  it("ระดับที่แย่กว่าชนะ: % ใกล้หมด + หมดอายุใน 3 วัน = ต้องเปลี่ยน", () =>
    expect(reagentStatus(20, "2026-12-03", NOW).level).toBe("replace"));
});

describe("จำนวนวันเตือนที่ตั้งเอง", () => {
  // NOW = 2026-11-30 (เวลาไทย)
  it("ตั้ง 14 วัน: วันที่ 14 ต้องเปลี่ยน วันที่ 15 ยังปกติ", () => {
    expect(reagentStatus(90, "2026-12-14", NOW, 14)).toMatchObject({ level: "replace", reason: "หมดอายุใน 14 วัน" });
    expect(reagentStatus(90, "2026-12-15", NOW, 14).level).toBe("ok");
  });
});
