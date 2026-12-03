import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyOcrReadings, applyReadings, draftFromLastRecord, setDraftField, warnDraft } from "@/lib/draft";
import type { BloodGasRecord } from "@/lib/types";
import { ReviewSheet } from "./ReviewSheet";

const WARD = "หอทดสอบ A";
const last: BloodGasRecord = {
  timestamp: "2026-11-01T03:00:00.000Z", ward: WARD, worker: "ผู้ใช้ทดสอบ 1",
  reagent: 80, reagentExpiry: "2027-01-31", reagentLot: "LOT-R1",
  wash: 60, washExpiry: "2027-02-28", washLot: "LOT-W1",
  qc: 40, qcExpiry: "2027-03-31", qcLot: "LOT-Q1",
  comment: "", deprotein: false, condition: false, waste: "ไม่ได้ทิ้ง Waste",
};

function setup(draft = draftFromLastRecord(WARD, last), extra: Partial<Parameters<typeof ReviewSheet>[0]> = {}) {
  const onBack = vi.fn();
  const onConfirm = vi.fn();
  render(<ReviewSheet draft={draft} last={last} warnings={warnDraft(draft, new Date("2026-11-30T00:00:00+07:00"))} busy={false} error="" onBack={onBack} onConfirm={onConfirm} {...extra} />);
  return { onBack, onConfirm };
}

describe("ReviewSheet", () => {
  it("แสดงทุกช่องที่เปลี่ยน: ค่าเดิม → ค่าใหม่", () => {
    setup(setDraftField(draftFromLastRecord(WARD, last), "reagent", "75"));
    const item = screen.getByRole("listitem", { name: "Reagent (%)" });
    expect(within(item).getByText("80")).toBeTruthy();
    expect(within(item).getByText("75")).toBeTruthy();
  });

  it("ไม่มีอะไรเปลี่ยน → บอกว่า 'ไม่มีค่าเปลี่ยน' แต่ปุ่มยืนยันยังกดได้", async () => {
    const { onConfirm } = setup();
    expect(screen.getByText(/ไม่มีค่าเปลี่ยน/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("ช่องที่ needsReview (OCR) มีป้ายเตือน และต้องติ๊ก 'ตรวจแล้ว' ก่อนบันทึก", async () => {
    const { onConfirm } = setup(applyReadings(draftFromLastRecord(WARD, last), { reagent: 72, washLot: "LOT-W9" }, "ocr"));
    const confirm = screen.getByRole("button", { name: "ยืนยันบันทึก" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    const u = userEvent.setup();
    await u.click(screen.getByRole("checkbox", { name: "ตรวจแล้ว Reagent (%)" }));
    expect(confirm.disabled).toBe(true);
    await u.click(screen.getByRole("checkbox", { name: "ตรวจแล้ว Wash Lot" }));
    expect(confirm.disabled).toBe(false);
    await u.click(confirm);
    expect(onConfirm).toHaveBeenCalled();
  });

  it("ช่อง OCR ที่ค่าเท่าเดิมก็ยังต้องตรวจ (แสดงในรายการ)", () => {
    setup(applyReadings(draftFromLastRecord(WARD, last), { qc: 40 }, "ocr"));
    expect(screen.getByRole("checkbox", { name: "ตรวจแล้ว QC (%)" })).toBeTruthy();
  });

  it("คำเตือนวันหมดอายุที่ผ่านแล้ว แสดงแต่ไม่บล็อก", async () => {
    const { onConfirm } = setup(setDraftField(draftFromLastRecord(WARD, last), "reagentExpiry", "2026-01-01"));
    expect(screen.getByText(/หมดอายุไปแล้ว/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it("กำลังบันทึก → ปุ่มล็อกและบอกว่ากำลังบันทึก", () => {
    setup(undefined, { busy: true });
    const btn = screen.getByRole("button", { name: "กำลังบันทึก…" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "กลับไปแก้" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("บันทึกไม่สำเร็จ → แสดงข้อความ และปุ่มเปลี่ยนเป็น 'ลองอีกครั้ง'", () => {
    setup(undefined, { error: "เชื่อมต่อไม่ได้" });
    expect(screen.getByRole("alert").textContent).toContain("เชื่อมต่อไม่ได้");
    expect(screen.getByRole("button", { name: "ลองอีกครั้ง" })).toBeTruthy();
  });

  it("กด Esc หรือ 'กลับไปแก้' = กลับไปแก้ (ไม่ได้บันทึก)", async () => {
    const { onBack } = setup();
    const u = userEvent.setup();
    await u.keyboard("{Escape}");
    await u.click(screen.getByRole("button", { name: "กลับไปแก้" }));
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it("เป็น dialog ที่มีชื่อ และบอกชื่อหอ", () => {
    setup();
    const dialog = screen.getByRole("dialog", { name: "ตรวจก่อนบันทึก" });
    expect(within(dialog).getByText(WARD)).toBeTruthy();
  });
});

describe("ReviewSheet: ค่าจากรูป (OCR)", () => {
  const ok = (value: number | string) => ({ value, confident: true as const });
  const doubt = (value: number | string) => ({ value, confident: false as const, reason: "low_confidence" as const });
  const strip = { data: new Uint8ClampedArray(4 * 4 * 4), width: 4, height: 4 };
  let getContext: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: vi.fn() } as never);
  });
  afterEach(() => getContext.mockRestore());

  const sameAsBefore = () =>
    applyOcrReadings(draftFromLastRecord(WARD, last), {
      reagent: ok(80), reagentExpiry: ok("2027-01-31"), wash: ok(60), washExpiry: ok("2027-02-28"), qc: ok(40), qcExpiry: ok("2027-03-31"),
    });

  it("OCR เติม 6 ช่องที่ค่าเหมือนครั้งก่อนทั้งหมด → หน้ายืนยันยังแสดงครบ 6 ช่อง + ภาพครอป + ป้าย 'อ่านจากรูป'", () => {
    setup(sameAsBefore(), { evidence: strip });
    expect(screen.getByRole("img", { name: /แถบสถานะ/ })).toBeTruthy();
    for (const label of ["Reagent (%)", "Reagent วันหมดอายุ", "Wash (%)", "Wash วันหมดอายุ", "QC (%)", "QC วันหมดอายุ"]) {
      const item = screen.getByRole("listitem", { name: label });
      expect(within(item).getByText("อ่านจากรูป")).toBeTruthy();
    }
    expect(screen.queryByText(/ไม่มีค่าเปลี่ยน/)).toBeNull();
  });

  it("ภาพครอปอยู่บนสุดก่อนรายการค่า", () => {
    setup(sameAsBefore(), { evidence: strip });
    const img = screen.getByRole("img", { name: /แถบสถานะ/ });
    const list = screen.getByRole("list");
    expect(img.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("ค่าที่มั่นใจ: ก็ต้องติ๊ก 'ตรวจแล้ว' ทุกช่อง (นโยบาย: อ่านผิดแต่มั่นใจ ระบบตรวจเองไม่ได้)", async () => {
    const { onConfirm } = setup(sameAsBefore(), { evidence: strip });
    const u = userEvent.setup();
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(6);
    const confirm = screen.getByRole("button", { name: "ยืนยันบันทึก" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    for (const b of boxes) await u.click(b);
    expect(confirm.disabled).toBe(false);
    await u.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("ค่าจากรูปทุกช่อง (มั่นใจหรือไม่) มีช่องติ๊ก 'ตรวจแล้ว' และต้องติ๊กครบก่อนยืนยัน", async () => {
    const d = applyOcrReadings(draftFromLastRecord(WARD, last), { reagent: ok(78), wash: doubt(55) });
    setup(d, { evidence: strip });
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    const confirm = screen.getByRole("button", { name: "ยืนยันบันทึก" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    const u = userEvent.setup();
    await u.click(screen.getByRole("checkbox", { name: "ตรวจแล้ว Wash (%)" }));
    expect(confirm.disabled).toBe(true);
    await u.click(screen.getByRole("checkbox", { name: "ตรวจแล้ว Reagent (%)" }));
    expect(confirm.disabled).toBe(false);
  });

  it("ไม่มีภาพครอป (เช่น ร่างที่กู้จากเครื่อง) แต่มีค่าจากรูป → บอกให้ตรวจกับหน้าจอเครื่อง และบังคับติ๊กทุกช่องที่มาจากรูป", () => {
    setup(sameAsBefore(), { evidence: null });
    expect(screen.queryByRole("img", { name: /แถบสถานะ/ })).toBeNull();
    expect(screen.getByText(/ไม่มีภาพประกอบ/)).toBeTruthy();
    expect(screen.getAllByRole("checkbox")).toHaveLength(6);
    expect((screen.getByRole("button", { name: "ยืนยันบันทึก" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("ไม่มีค่าจากรูป → ไม่แสดงภาพ/ป้าย (หน้ายืนยันเดิมทำงานเหมือนเดิม)", () => {
    setup(setDraftField(draftFromLastRecord(WARD, last), "reagent", "75"), { evidence: strip });
    expect(screen.queryByRole("img", { name: /แถบสถานะ/ })).toBeNull();
    expect(screen.queryByText("อ่านจากรูป")).toBeNull();
  });

  it("ช่องที่อ่านจากรูปไม่ได้ (ยังเป็นค่าเดิม) → แสดงในหน้ายืนยันพร้อมข้อความชัด และบังคับติ๊กก่อนบันทึก (ไม่บันทึกค่าเก่าเงียบ ๆ)", async () => {
    const d = applyOcrReadings(draftFromLastRecord(WARD, last), { reagent: ok(80), wash: { value: null, confident: false, reason: "unread" } });
    const { onConfirm } = setup(d, { evidence: strip });
    const item = screen.getByRole("listitem", { name: "Wash (%)" });
    expect(within(item).getByText(/อ่านจากรูปไม่ได้ — ยังเป็นค่าเดิม/)).toBeTruthy();
    expect(within(item).getByText("60")).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "ยืนยันบันทึก" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await userEvent.setup().click(within(item).getByRole("checkbox", { name: "ตรวจแล้ว Wash (%)" }));
    expect(confirm.disabled).toBe(true); // Reagent ที่อ่านได้ก็ต้องติ๊กเช่นกัน
    await userEvent.setup().click(screen.getByRole("checkbox", { name: "ตรวจแล้ว Reagent (%)" }));
    expect(confirm.disabled).toBe(false);
    await userEvent.setup().click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("ช่องที่อ่านไม่ได้แล้วผู้ใช้กรอกเอง → เป็นค่าที่เปลี่ยนตามปกติ ไม่มีข้อความอ่านไม่ได้ ไม่ต้องติ๊ก", () => {
    let d = applyOcrReadings(draftFromLastRecord(WARD, last), { wash: { value: null, confident: false, reason: "unread" } });
    d = setDraftField(d, "wash", "55");
    setup(d, { evidence: strip });
    expect(screen.queryByText(/อ่านจากรูปไม่ได้/)).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });

  it("บันทึกครั้งแรก (ไม่มีค่าเดิม) + อ่านไม่ได้ → ไม่เขียน 'ใช้ค่าเดิม' แต่บอกว่ายังว่างและให้กลับไปกรอกเอง; ต้องติ๊กรับทราบก่อนบันทึก", async () => {
    const d = applyOcrReadings(draftFromLastRecord(WARD, null), { wash: { value: null, confident: false, reason: "unread" } });
    setup(d, { evidence: strip });
    const item = screen.getByRole("listitem", { name: "Wash (%)" });
    expect(within(item).queryByText(/ยังเป็นค่าเดิม/)).toBeNull();
    expect(within(item).queryByText("ยืนยันใช้ค่าเดิม")).toBeNull();
    expect(within(item).getByText(/อ่านจากรูปไม่ได้ — ช่องนี้ยังว่าง/)).toBeTruthy();
    expect(within(item).getByText("ยืนยันว่าเว้นว่าง")).toBeTruthy();
    expect((screen.getByRole("button", { name: "ยืนยันบันทึก" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
