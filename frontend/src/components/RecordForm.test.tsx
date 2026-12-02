import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DRAFT_PREFIX, setSession } from "@/lib/session";
import { draftFromLastRecord, setDraftField } from "@/lib/draft";
import type { BloodGasRecord } from "@/lib/types";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: push }) }));
const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import { RecordForm } from "./RecordForm";

const WARD = "หอทดสอบ A";
const last: BloodGasRecord = {
  timestamp: "2026-11-01T03:00:00.000Z", ward: WARD, worker: "ผู้ใช้ทดสอบ 1",
  reagent: 80, reagentExpiry: "2099-01-31", reagentLot: "LOT-R1",
  wash: 60, washExpiry: "2099-02-28", washLot: "LOT-W1",
  qc: 40, qcExpiry: "2099-03-31", qcLot: "LOT-Q1",
  comment: "", deprotein: false, condition: false, waste: "ไม่ได้ทิ้ง Waste",
};
const draftKey = `${DRAFT_PREFIX}user-test-1:${WARD}`;
const pct = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

beforeEach(() => {
  push.mockReset();
  post.mockReset();
  post.mockResolvedValue({ success: true, message: "บันทึกสำเร็จ", logId: "x" });
  localStorage.clear();
  sessionStorage.clear();
  setSession({ token: "t", user: { username: "user-test-1", fullName: "ผู้ใช้ทดสอบ 1", role: "ward", company: "", wards: [WARD] } });
});

const open = (props: Partial<Parameters<typeof RecordForm>[0]> = {}) => render(<RecordForm ward={WARD} last={last} {...props} />);

describe("RecordForm", () => {
  it("เปิดมาพร้อมค่าเดิม แสดงเป็นตัวจาง (source:previous) แตะแล้วพิมพ์ทับได้", async () => {
    open();
    const reagent = pct("Reagent เหลือ (%)");
    expect(reagent.value).toBe("80");
    expect(reagent.dataset.source).toBe("previous");
    await userEvent.setup().type(reagent, "75");
    expect(reagent.value).toBe("75");
    expect(reagent.dataset.source).toBe("manual");
  });

  it("ช่อง % ใช้แป้นตัวเลขทศนิยม และ label อยู่บนช่องเสมอ", () => {
    open();
    expect(pct("Wash เหลือ (%)").getAttribute("inputmode")).toBe("decimal");
    expect(pct("QC วันหมดอายุ").getAttribute("type")).toBe("date");
  });

  it("ข้อผิดแสดงใต้ช่องนั้น และเลื่อนโฟกัสไปช่องผิดแรกเมื่อกดบันทึก ไม่เปิดหน้ายืนยัน ไม่เรียก API", async () => {
    const u = userEvent.setup();
    open();
    await u.type(pct("Wash เหลือ (%)"), "105");
    await u.type(pct("QC เหลือ (%)"), "abc");
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    const wash = pct("Wash เหลือ (%)");
    expect(wash.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(wash.getAttribute("aria-describedby")!)!.textContent).toContain("ต้องอยู่ระหว่าง 0–100");
    expect(document.activeElement).toBe(wash);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it("พิมพ์ 1 ส่งไปเป็น 1 (ไม่ถูกปฏิเสธ ไม่กลายเป็น 100)", async () => {
    const u = userEvent.setup();
    open();
    await u.type(pct("Reagent เหลือ (%)"), "1");
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect((post.mock.calls[0][1] as { data: Record<string, unknown> }).data).toMatchObject({ reagent: 1 });
  });

  it("กด 'ตรวจและบันทึก' → หน้ายืนยันแสดงค่าที่เปลี่ยน; ยืนยันแล้วส่ง saveRecord พร้อม requestId", async () => {
    const u = userEvent.setup();
    open();
    await u.type(pct("Reagent เหลือ (%)"), "75%");
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    expect(screen.getByRole("dialog", { name: "ตรวจก่อนบันทึก" })).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const [action, payload] = post.mock.calls[0] as [string, { data: Record<string, unknown> }];
    expect(action).toBe("saveRecord");
    expect(payload.data).toMatchObject({ ward: WARD, reagent: 75, wash: 60, qc: 40, reagentLot: "LOT-R1" });
    expect(payload.data.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("ไม่มีอะไรเปลี่ยน → บันทึกได้ (ยืนยันว่าตรวจแล้ว) และหน้ายืนยันบอกว่าไม่มีค่าเปลี่ยน", async () => {
    const u = userEvent.setup();
    open();
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    expect(screen.getByText(/ไม่มีค่าเปลี่ยน/)).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  });

  it("กดยืนยันซ้ำเร็ว ๆ ส่งคำขอเดียว และปุ่มล็อกระหว่างส่ง", async () => {
    let resolve!: (v: unknown) => void;
    post.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const u = userEvent.setup();
    open();
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    const confirm = screen.getByRole("button", { name: "ยืนยันบันทึก" });
    await u.dblClick(confirm);
    expect((await screen.findByRole("button", { name: "กำลังบันทึก…" }) as HTMLButtonElement).disabled).toBe(true);
    expect(post).toHaveBeenCalledTimes(1);
    resolve({ success: true });
    await waitFor(() => expect(push).toHaveBeenCalled());
  });

  it("สำเร็จ → ลบร่างในเครื่อง ฝากข้อความ 'บันทึกแล้ว' และกลับหน้าหลัก", async () => {
    const u = userEvent.setup();
    open();
    await u.type(pct("Reagent เหลือ (%)"), "70");
    expect(localStorage.getItem(draftKey)).not.toBeNull();
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/dashboard"));
    expect(localStorage.getItem(draftKey)).toBeNull();
    expect(sessionStorage.getItem("bgt_flash")).toBe("บันทึกแล้ว");
  });

  it("ล้มเพราะเน็ต → ร่างยังอยู่ มีปุ่มลองอีกครั้ง และลองซ้ำส่ง requestId เดิม", async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ success: false, message: "NETWORK_ERROR" });
    open();
    await u.type(pct("Reagent เหลือ (%)"), "70");
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    expect((await screen.findByRole("alert")).textContent).toContain("เชื่อมต่อไม่ได้");
    expect(localStorage.getItem(draftKey)).not.toBeNull();
    expect(push).not.toHaveBeenCalled();
    await u.click(screen.getByRole("button", { name: "ลองอีกครั้ง" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/dashboard"));
    const ids = post.mock.calls.map((c) => (c[1] as { data: { requestId: string } }).data.requestId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });

  it("บันทึกล้มแบบกำกวม (timeout) → กลับไปแก้ → ยืนยัน: ใช้ requestId ใหม่ ค่าที่แก้จึงไม่หาย", async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ success: false, message: "NETWORK_ERROR" });
    open();
    await u.type(pct("Reagent เหลือ (%)"), "70");
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await screen.findByRole("alert");
    await u.click(screen.getByRole("button", { name: "กลับไปแก้" }));
    await u.type(pct("Wash เหลือ (%)"), "55");
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/dashboard"));
    const calls = post.mock.calls.map((c) => (c[1] as { data: { requestId: string; wash: number } }).data);
    expect(calls).toHaveLength(2);
    expect(calls[1].requestId).not.toBe(calls[0].requestId);
    expect(calls[1].wash).toBe(55);
  });

  it("ล้มแล้วกลับไปแก้แต่ไม่แก้อะไร → ยังใช้ requestId เดิม (ไม่บันทึกซ้ำ)", async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ success: false, message: "NETWORK_ERROR" });
    open();
    await u.type(pct("Reagent เหลือ (%)"), "70");
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await screen.findByRole("alert");
    await u.click(screen.getByRole("button", { name: "กลับไปแก้" }));
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    const ids = post.mock.calls.map((c) => (c[1] as { data: { requestId: string } }).data.requestId);
    expect(ids[0]).toBe(ids[1]);
  });

  it("ล้มแล้วรีเฟรชหน้า (กู้ร่าง) แล้วแก้ค่า → requestId ใหม่", async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ success: false, message: "NETWORK_ERROR" });
    const first = open();
    await u.type(pct("Reagent เหลือ (%)"), "70");
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await screen.findByRole("alert");
    const firstId = (post.mock.calls[0][1] as { data: { requestId: string } }).data.requestId;
    first.unmount();
    const stored = JSON.parse(localStorage.getItem(draftKey)!).draft;
    open({ initialDraft: stored });
    await u.type(pct("Wash เหลือ (%)"), "55");
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect((post.mock.calls[1][1] as { data: { requestId: string } }).data.requestId).not.toBe(firstId);
  });

  it("Unauthorized → เก็บร่างไว้ (api พาไปล็อกอิน) ไม่ลบ ไม่กลับหน้าหลัก", async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ success: false, message: "Unauthorized" });
    open();
    await u.type(pct("Reagent เหลือ (%)"), "70");
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await screen.findByRole("alert");
    expect(JSON.parse(localStorage.getItem(draftKey)!).draft.reagent.value).toBe("70");
    expect(push).not.toHaveBeenCalled();
  });

  it("ส่วนที่ไม่ค่อยใช้ (เปลี่ยนแพ็ก, Waste, หมายเหตุ) พับไว้ และกางเองเมื่อมีค่า", async () => {
    const u = userEvent.setup();
    const { unmount } = open();
    const details = screen.getByText("รายการอื่น ๆ").closest("details")!;
    expect(details.open).toBe(false);
    await u.click(screen.getByText("รายการอื่น ๆ"));
    await u.click(screen.getByLabelText("เปลี่ยนแพ็ก Reagent ใหม่"));
    await u.type(screen.getByLabelText("หมายเหตุ"), "ทดสอบ");
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect((post.mock.calls[0][1] as { data: Record<string, unknown> }).data).toMatchObject({ reagentPackChanged: true, comment: "ทดสอบ" });
    unmount();
    const restored = { ...draftFromLastRecord(WARD, last), comment: "ค้างไว้" };
    open({ initialDraft: restored });
    expect((screen.getByText("รายการอื่น ๆ").closest("details") as HTMLDetailsElement).open).toBe(true);
  });

  it("กู้ร่างที่ค้างไว้: แสดงค่าในร่าง บอกผู้ใช้ และทิ้งร่างได้", async () => {
    const u = userEvent.setup();
    open({ initialDraft: setDraftField(draftFromLastRecord(WARD, last), "reagent", "55") });
    expect(pct("Reagent เหลือ (%)").value).toBe("55");
    expect(screen.getByText(/ร่างที่ยังไม่ได้บันทึก/)).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "ทิ้งร่าง" }));
    expect(pct("Reagent เหลือ (%)").value).toBe("80");
    expect(localStorage.getItem(draftKey)).toBeNull();
  });

  it("ปุ่มบันทึกอยู่ในแถบติดล่างจอ (sticky)", () => {
    open();
    const bar = screen.getByRole("button", { name: "ตรวจและบันทึก" }).parentElement!;
    expect(bar.className).toContain("sticky");
    expect(bar.className).toContain("bottom-0");
  });
});
