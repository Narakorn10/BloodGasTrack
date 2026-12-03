import { describe, expect, it } from "vitest";
import { csvFileName, logsToCsv } from "./logExport";
import type { AuditLogEntry } from "./types";

const log = (over: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id: "a", timestamp: "2026-11-30T03:00:00.000Z", ward: "หอทดสอบ A", worker: "ผู้ใช้ 1",
  reagent: 75, reagentExpiry: "2099-01-31", reagentLot: "L1", wash: 60, washExpiry: "2099-01-31", washLot: "L2",
  qc: 40, qcExpiry: "2099-01-31", qcLot: "L3", comment: "", deprotein: false, condition: false, waste: "ไม่ได้ทิ้ง Waste",
  actor: { username: "u1", name: "ผู้ใช้ 1" }, eventTypes: ["status_update"],
  changes: [{ field: "reagent", before: 80, after: 75 }], isLegacy: false, schemaVersion: 2, ...over,
});

describe("logsToCsv", () => {
  it("ขึ้นต้น BOM, มีหัวคอลัมน์และหนึ่งแถวต่อรายการ, บรรทัดจบ CRLF", () => {
    const csv = logsToCsv([log(), log({ id: "b" })]);
    expect(csv.startsWith("﻿\"เวลา\"")).toBe(true);
    expect(csv.trimEnd().split("\r\n")).toHaveLength(3);
  });
  it("แสดงค่าและสรุปการเปลี่ยนแปลงอ่านได้", () => {
    const row = logsToCsv([log()]).split("\r\n")[1];
    expect(row).toContain('"75"');
    expect(row).toContain("80 → 75");
  });
  it("escape เครื่องหมายคำพูดและขึ้นบรรทัดใหม่ในหมายเหตุ", () => {
    const csv = logsToCsv([log({ comment: 'พูดว่า "ok"\nบรรทัดสอง' })]);
    expect(csv).toContain('"พูดว่า ""ok""\nบรรทัดสอง"');
  });
  it("กัน CSV injection: ค่าที่ขึ้นต้นด้วย = + - @ ถูกนำหน้าด้วย '", () => {
    const csv = logsToCsv([log({ comment: "=HYPERLINK(\"x\")", reagentLot: "+1", washLot: "-2", qcLot: "@a" })]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(`"'+1"`);
    expect(csv).toContain(`"'-2"`);
    expect(csv).toContain(`"'@a"`);
  });
});

describe("csvFileName", () => {
  it("ใช้วันที่ไทยและตัดอักขระอันตรายออกจากชื่อหอ", () => {
    expect(csvFileName("หอ A/../x", new Date("2026-12-03T20:00:00Z"))).toBe("bloodgastrack-log_หอ_A_x_2026-12-04.csv");
  });
});
