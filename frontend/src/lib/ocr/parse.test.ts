import { describe, expect, it } from "vitest";
import type { BloodGasRecord } from "../types";
import { parseExpiryCell, parsePercentCell, toReadings, type CellRead } from "./parse";

const cell = (key: CellRead["key"], text: string, confidence = 95): CellRead => ({ key, text, confidence });
const TODAY = "2026-12-02";

describe("parsePercentCell", () => {
  it("อ่านจำนวนเต็ม 0–100 ที่ confidence พอ = มั่นใจ", () => {
    expect(parsePercentCell(cell("washPct", "81"))).toEqual({ value: 81, confident: true });
    expect(parsePercentCell(cell("washPct", " 100 "))).toEqual({ value: 100, confident: true });
    expect(parsePercentCell(cell("washPct", "0"))).toEqual({ value: 0, confident: true });
  });

  it("ตัวอักษรที่ไม่ใช่เลข = อ่านไม่ได้ (ไม่แก้ตัวอักษรให้เอง)", () => {
    for (const text of ["8l", "S1", "", "  ", "81.5", "-5"]) {
      expect(parsePercentCell(cell("washPct", text))).toEqual({ value: null, confident: false, reason: "unread" });
    }
  });

  it("เลขศูนย์นำหน้า (OCR มักอ่านขอบกรอบเป็น 0) = ไม่มั่นใจ ไม่รับเป็น 81", () => {
    for (const text of ["081", "0081", "00", "07"]) {
      expect(parsePercentCell(cell("washPct", text))).toEqual({ value: null, confident: false, reason: "invalid" });
    }
  });

  it("เกิน 100 = out_of_range และทิ้งค่า", () => {
    expect(parsePercentCell(cell("washPct", "105"))).toEqual({ value: null, confident: false, reason: "out_of_range" });
  });

  it("confidence ต่ำ = เก็บค่าไว้แต่ไม่มั่นใจ", () => {
    expect(parsePercentCell(cell("washPct", "81", 60))).toEqual({ value: 81, confident: false, reason: "low_confidence" });
  });

  it("confidence เท่าเกณฑ์ (80) ยังนับว่ามั่นใจ", () => {
    expect(parsePercentCell(cell("washPct", "81", 80)).confident).toBe(true);
    expect(parsePercentCell(cell("washPct", "81", 79.9)).confident).toBe(false);
  });
});

describe("parseExpiryCell (วันนี้ = 2026-12-02)", () => {
  const parse = (text: string, confidence = 95) => parseExpiryCell(cell("washDate", text, confidence), TODAY);

  it("จุด = dd.mm", () => {
    expect(parse("15.12")).toEqual({ value: "2026-12-15", confident: true });
  });
  it("ทับ = mm/dd", () => {
    expect(parse("12/20")).toEqual({ value: "2026-12-20", confident: true });
  });
  it("ข้ามปีใหม่", () => {
    expect(parse("20.01")).toEqual({ value: "2027-01-20", confident: true });
  });
  it("ย้อนหลังไม่เกิน 7 วันยังรับ", () => {
    expect(parse("28.11")).toEqual({ value: "2026-11-28", confident: true });
    expect(parse("25.11").confident).toBe(true);
    expect(parse("24.11")).toEqual({ value: null, confident: false, reason: "out_of_range" });
  });
  it("ไปข้างหน้าไม่เกิน 120 วัน", () => {
    const at = (text: string) => parseExpiryCell(cell("washDate", text), "2026-11-30");
    expect(at("30.03")).toEqual({ value: "2027-03-30", confident: true }); // +120
    expect(at("31.03")).toEqual({ value: null, confident: false, reason: "out_of_range" }); // +121
  });
  it("ไม่มีปีไหนเข้าช่วง = out_of_range", () => {
    expect(parse("15.06")).toEqual({ value: null, confident: false, reason: "out_of_range" });
  });
  it("วันที่ไม่มีจริง = invalid", () => {
    expect(parse("31.02")).toEqual({ value: null, confident: false, reason: "invalid" });
    expect(parse("13/45")).toEqual({ value: null, confident: false, reason: "invalid" });
  });
  it("ไม่มีตัวคั่น/ตัวคั่นอื่น = invalid", () => {
    expect(parse("1512")).toEqual({ value: null, confident: false, reason: "invalid" });
    expect(parse("15-12")).toEqual({ value: null, confident: false, reason: "invalid" });
  });
  it("ว่าง = unread", () => {
    expect(parse("")).toEqual({ value: null, confident: false, reason: "unread" });
  });
  it("29 ก.พ. ใช้ปีอธิกสุรทิน", () => {
    expect(parseExpiryCell(cell("washDate", "29.02"), "2028-01-10")).toEqual({ value: "2028-02-29", confident: true });
    expect(parseExpiryCell(cell("washDate", "29.02"), "2026-12-02").reason).toBe("invalid");
  });
  it("ตีความได้ทั้ง dd.mm และ mm/dd (OCR อ่านตัวคั่นผิดได้) = ambiguous เก็บค่าตามตัวคั่นไว้ให้คนตรวจ", () => {
    expect(parse("03.01")).toEqual({ value: "2027-01-03", confident: false, reason: "ambiguous" });
    expect(parse("03/01")).toEqual({ value: "2027-03-01", confident: false, reason: "ambiguous" });
    expect(parse("02.01")).toEqual({ value: "2027-01-02", confident: false, reason: "ambiguous" });
  });
  it("สลับแล้วนอกช่วง/ไม่มีจริง = ยังมั่นใจได้", () => {
    expect(parse("10.01")).toEqual({ value: "2027-01-10", confident: true }); // สลับ = 1 ต.ค. อยู่นอกช่วง
    expect(parse("12/20")).toEqual({ value: "2026-12-20", confident: true }); // สลับ = เดือน 20
  });
  it("วัน = เดือน (สลับแล้วเหมือนเดิม) ไม่ใช่ ambiguous", () => {
    expect(parseExpiryCell(cell("washDate", "05.05"), "2026-04-20")).toEqual({ value: "2026-05-05", confident: true });
  });
  it("today ที่ไม่ใช่วันที่จริง = โยนข้อผิดพลาด", () => {
    for (const bad of ["2026-13-45", "2026-02-30", "26-12-02", ""]) {
      expect(() => parseExpiryCell(cell("washDate", "15.12"), bad)).toThrow(/today/);
    }
  });
  it("confidence ต่ำ = เก็บค่าแต่ไม่มั่นใจ", () => {
    expect(parse("15.12", 50)).toEqual({ value: "2026-12-15", confident: false, reason: "low_confidence" });
  });
});

describe("toReadings", () => {
  const previous = { reagent: 80, wash: 70, qc: 90 } as BloodGasRecord;
  const none = { reagent: false, wash: false, qc: false };
  const allCells: CellRead[] = [
    cell("washPct", "72"), cell("reagentPct", "81"), cell("qcPct", "91"), cell("wastePct", "33"),
    cell("washDate", "15.12"), cell("reagentDate", "20.12"), cell("qcDate", "10.01"),
    cell("washTime", "12:30"), cell("reagentTime", "08:00"), cell("qcTime", "23:59"),
  ];

  it("แปลงช่องเป็นคีย์ของร่าง และไม่ส่ง wastePct / ช่อง Time ออกมา", () => {
    const r = toReadings(allCells, { today: TODAY, previous, packChanged: none });
    expect(Object.keys(r).sort()).toEqual(["qc", "qcExpiry", "reagent", "reagentExpiry", "wash", "washExpiry"]);
    expect(r.wash).toEqual({ value: 72, confident: true });
    expect(r.reagentExpiry).toEqual({ value: "2026-12-20", confident: true });
    expect(r.qcExpiry).toEqual({ value: "2027-01-10", confident: true });
  });

  it("% สูงกว่าครั้งก่อน 40 จุดโดยไม่ติ๊กเปลี่ยนแพ็ก = jump (ไม่มั่นใจ แต่เก็บค่า)", () => {
    const r = toReadings([cell("washPct", "99")], { today: TODAY, previous: { ...previous, wash: 59 }, packChanged: none });
    expect(r.wash).toEqual({ value: 99, confident: false, reason: "jump" });
  });

  it("ติ๊กเปลี่ยนแพ็กของช่องนั้น = มั่นใจ (ช่องอื่นยังตรวจ)", () => {
    const prev = { ...previous, wash: 59, qc: 50 } as BloodGasRecord;
    const r = toReadings([cell("washPct", "99"), cell("qcPct", "99")], { today: TODAY, previous: prev, packChanged: { ...none, wash: true } });
    expect(r.wash).toEqual({ value: 99, confident: true });
    expect(r.qc?.reason).toBe("jump");
  });

  it("เพิ่มไม่เกิน 5 จุดไม่ถือว่ากระโดด และลดลงเท่าไรก็ไม่ใช่ jump", () => {
    const up5 = toReadings([cell("washPct", "75")], { today: TODAY, previous: { ...previous, wash: 70 }, packChanged: none });
    expect(up5.wash?.confident).toBe(true);
    const up6 = toReadings([cell("washPct", "76")], { today: TODAY, previous: { ...previous, wash: 70 }, packChanged: none });
    expect(up6.wash?.reason).toBe("jump");
    const down = toReadings([cell("washPct", "5")], { today: TODAY, previous: { ...previous, wash: 70 }, packChanged: none });
    expect(down.wash?.confident).toBe(true);
  });

  it("ไม่มีครั้งก่อน = ไม่ตรวจ jump", () => {
    const r = toReadings([cell("washPct", "99")], { today: TODAY, previous: null, packChanged: none });
    expect(r.wash).toEqual({ value: 99, confident: true });
  });

  it("เหตุผลที่แย่กว่าชนะ jump: confidence ต่ำยังเป็น low_confidence", () => {
    const r = toReadings([cell("washPct", "99", 40)], { today: TODAY, previous: { ...previous, wash: 59 }, packChanged: none });
    expect(r.wash?.reason).toBe("low_confidence");
  });

  it("ช่องที่ไม่ได้ส่งมา = ไม่มีในผลลัพธ์", () => {
    const r = toReadings([cell("washPct", "72")], { today: TODAY, previous, packChanged: none });
    expect(Object.keys(r)).toEqual(["wash"]);
  });
});
