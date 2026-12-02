import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { BloodGasRecord } from "@/lib/types";
import { StatusCard } from "./StatusCard";

const NOW = new Date("2026-11-30T03:00:00Z");
const base: BloodGasRecord = {
  timestamp: "2026-11-30T01:00:00.000Z", ward: "หอทดสอบ A", worker: "ผู้ใช้ทดสอบ 1",
  reagent: 80, reagentExpiry: "2027-01-31", reagentLot: "LOT-R1",
  wash: 20, washExpiry: "2027-02-28", washLot: "LOT-W1",
  qc: 5, qcExpiry: "2027-03-31", qcLot: "LOT-Q1",
  comment: "", deprotein: false, condition: false, waste: "ไม่ได้ทิ้ง Waste",
};

const row = (name: string) => screen.getByRole("group", { name });

describe("StatusCard", () => {
  it("แสดง 3 แถว Reagent / Wash / QC พร้อม %, แถบ, วันหมดอายุ, Lot", () => {
    render(<StatusCard record={base} ward="หอทดสอบ A" now={NOW} />);
    const reagent = within(row("Reagent"));
    expect(reagent.getByText("80%")).toBeTruthy();
    expect(reagent.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("80");
    expect(reagent.getByText(/หมดอายุ 31 ม\.ค\. 2570/)).toBeTruthy();
    expect(reagent.getByText(/LOT-R1/)).toBeTruthy();
    expect(within(row("Wash")).getByText("20%")).toBeTruthy();
    expect(within(row("QC")).getByText("5%")).toBeTruthy();
  });

  it("สถานะบอกด้วยคำ (ไม่ใช้สีอย่างเดียว): ปกติ / ใกล้หมด / ต้องเปลี่ยน", () => {
    render(<StatusCard record={base} ward="หอทดสอบ A" now={NOW} />);
    expect(within(row("Reagent")).getByText("ปกติ")).toBeTruthy();
    expect(within(row("Wash")).getByText("ใกล้หมด")).toBeTruthy();
    expect(within(row("QC")).getByText("ต้องเปลี่ยน")).toBeTruthy();
  });

  it("หมดอายุใกล้ → ต้องเปลี่ยน พร้อมเหตุผลเป็นคำ", () => {
    render(<StatusCard record={{ ...base, reagentExpiry: "2026-12-03" }} ward="หอทดสอบ A" now={NOW} />);
    const r = within(row("Reagent"));
    expect(r.getByText("ต้องเปลี่ยน")).toBeTruthy();
    expect(r.getByText("หมดอายุใน 3 วัน")).toBeTruthy();
  });

  it("แสดงเวลาบันทึกล่าสุดตามเวลาไทย และผู้บันทึก", () => {
    render(<StatusCard record={base} ward="หอทดสอบ A" now={NOW} />);
    expect(screen.getByText(/30 พ\.ย\. 2569 08:00/)).toBeTruthy();
    expect(screen.getByText(/ผู้ใช้ทดสอบ 1/)).toBeTruthy();
  });

  it("ยังไม่มีข้อมูล → 'ยังไม่มีการบันทึก' และปุ่มบันทึกครั้งแรก", () => {
    render(<StatusCard record={null} ward="หอทดสอบ A" now={NOW} />);
    expect(screen.getByText("ยังไม่มีการบันทึก")).toBeTruthy();
    expect(screen.getByRole("link", { name: "บันทึกครั้งแรก" }).getAttribute("href")).toBe("/dashboard/record?ward=%E0%B8%AB%E0%B8%AD%E0%B8%97%E0%B8%94%E0%B8%AA%E0%B8%AD%E0%B8%9A%20A");
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
