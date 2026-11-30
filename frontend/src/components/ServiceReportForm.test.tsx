import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/session";

const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import { ServiceReportForm } from "./ServiceReportForm";

const user = (wards: string[]): SessionUser => ({ username: "tech-test-1", fullName: "ช่างทดสอบ 1", role: "technician", company: "บริษัททดสอบ จำกัด", wards });
const onSent = vi.fn();
const setup = (wards = ["หอทดสอบ A"]) => render(<ServiceReportForm user={user(wards)} onSent={onSent} />);
const submit = (u: ReturnType<typeof userEvent.setup>) => u.click(screen.getByRole("button", { name: "ตรวจและส่งรายงาน" }));

beforeEach(() => {
  post.mockReset();
  onSent.mockReset();
  post.mockResolvedValue({ success: true, message: "บันทึกรายงานงานช่างสำเร็จ", logId: "x" });
});

describe("ServiceReportForm", () => {
  it("บริษัทและชื่อช่างแสดงจาก session และแก้ไม่ได้", () => {
    setup();
    const company = screen.getByLabelText("บริษัท") as HTMLInputElement;
    const name = screen.getByLabelText("ชื่อช่าง") as HTMLInputElement;
    expect(company.value).toBe("บริษัททดสอบ จำกัด");
    expect(name.value).toBe("ช่างทดสอบ 1");
    expect(company.readOnly && name.readOnly).toBe(true);
  });

  it("ผูกหอเดียว = เลือกให้เลย ไม่มีตัวเลือกหอ", () => {
    setup(["หอทดสอบ A"]);
    expect(screen.queryByLabelText("หอ")).toBeNull();
    expect(screen.getByText("หอทดสอบ A")).toBeTruthy();
  });

  it("ผูกหลายหอ → ต้องเลือกหอก่อนส่ง (ไม่เลือกให้เอง)", async () => {
    const u = userEvent.setup();
    setup(["หอทดสอบ A", "หอทดสอบ B"]);
    await u.type(screen.getByLabelText("งานที่ทำ"), "ตรวจเช็กเครื่อง");
    await submit(u);
    expect(screen.getByText("กรุณาเลือกหอ")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    await u.selectOptions(screen.getByLabelText("หอ"), "หอทดสอบ B");
    await submit(u);
    expect(screen.getByRole("dialog", { name: "ตรวจก่อนบันทึก" })).toBeTruthy();
  });

  it("งานที่ทำว่าง → 'กรุณาระบุงานที่ทำ' ใต้ช่อง และไม่เรียก API", async () => {
    const u = userEvent.setup();
    setup();
    await u.type(screen.getByLabelText("งานที่ทำ"), "   ");
    await submit(u);
    const field = screen.getByLabelText("งานที่ทำ");
    expect(document.getElementById(field.getAttribute("aria-describedby")!)!.textContent).toBe("กรุณาระบุงานที่ทำ");
    expect(document.activeElement).toBe(field);
    expect(post).not.toHaveBeenCalled();
  });

  it("ติ๊ก PM / เปลี่ยน Reagent / Wash / QC ได้ ผ่านหน้ายืนยัน แล้วส่ง requestId", async () => {
    const u = userEvent.setup();
    setup();
    await u.type(screen.getByLabelText("งานที่ทำ"), "เปลี่ยนน้ำยา");
    await u.click(screen.getByLabelText("ทำ PM"));
    await u.click(screen.getByLabelText("เปลี่ยน Reagent"));
    await u.click(screen.getByLabelText("เปลี่ยน QC"));
    await u.type(screen.getByLabelText("หมายเหตุ"), "ทดสอบ");
    await submit(u);
    expect(within(screen.getByRole("dialog")).getByText("เปลี่ยนน้ำยา")).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const [action, payload] = post.mock.calls[0] as [string, { data: Record<string, unknown> }];
    expect(action).toBe("saveServiceReport");
    expect(payload.data).toMatchObject({
      ward: "หอทดสอบ A", serviceWork: "เปลี่ยนน้ำยา", servicePmPerformed: true,
      serviceReagentChanged: true, serviceWashChanged: false, serviceQcChanged: true, comment: "ทดสอบ",
    });
    expect(payload.data.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(payload.data).not.toHaveProperty("serviceCompany");
    expect(payload.data).not.toHaveProperty("serviceTechnician");
  });

  it("สำเร็จแล้วล้างฟอร์ม แจ้งหน้าแม่ และรายงานถัดไปได้ requestId ใหม่", async () => {
    const u = userEvent.setup();
    setup();
    for (let i = 0; i < 2; i++) {
      await u.type(screen.getByLabelText("งานที่ทำ"), `งาน ${i}`);
      await submit(u);
      await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
      await waitFor(() => expect(onSent).toHaveBeenCalledTimes(i + 1));
      expect((screen.getByLabelText("งานที่ทำ") as HTMLTextAreaElement).value).toBe("");
    }
    const ids = post.mock.calls.map((c) => (c[1] as { data: { requestId: string } }).data.requestId);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("กดยืนยันซ้ำระหว่างกำลังส่ง ส่งคำขอเดียว", async () => {
    let resolve!: (v: unknown) => void;
    post.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const u = userEvent.setup();
    setup();
    await u.type(screen.getByLabelText("งานที่ทำ"), "งานทดสอบ");
    await submit(u);
    await u.dblClick(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    expect((screen.getByRole("button", { name: "กำลังบันทึก…" }) as HTMLButtonElement).disabled).toBe(true);
    expect(post).toHaveBeenCalledTimes(1);
    resolve({ success: true });
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
  });

  it("ล้มเพราะเน็ต → ข้อมูลไม่หาย ลองใหม่ใช้ requestId เดิม", async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ success: false, message: "NETWORK_ERROR" });
    setup();
    await u.type(screen.getByLabelText("งานที่ทำ"), "งานทดสอบ");
    await submit(u);
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    expect((await screen.findByRole("alert")).textContent).toContain("เชื่อมต่อไม่ได้");
    expect(onSent).not.toHaveBeenCalled();
    expect((screen.getByLabelText("งานที่ทำ") as HTMLTextAreaElement).value).toBe("งานทดสอบ");
    await u.click(screen.getByRole("button", { name: "ลองอีกครั้ง" }));
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    const ids = post.mock.calls.map((c) => (c[1] as { data: { requestId: string } }).data.requestId);
    expect(ids[0]).toBe(ids[1]);
  });

  it("ล้มแบบกำกวม → กลับไปแก้ → ยืนยัน: requestId ใหม่ ข้อความที่แก้ไม่หาย; ไม่แก้ → requestId เดิม", async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ success: false, message: "NETWORK_ERROR" }).mockResolvedValueOnce({ success: false, message: "NETWORK_ERROR" });
    setup();
    await u.type(screen.getByLabelText("งานที่ทำ"), "งานแรก");
    await submit(u);
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await screen.findByRole("alert");
    await u.click(screen.getByRole("button", { name: "กลับไปแก้" }));
    await submit(u);
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    await screen.findByRole("alert");
    await u.click(screen.getByRole("button", { name: "กลับไปแก้" }));
    await u.type(screen.getByLabelText("งานที่ทำ"), " และงานที่สอง");
    await submit(u);
    await u.click(screen.getByRole("button", { name: "ยืนยันบันทึก" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
    const d = post.mock.calls.map((c) => (c[1] as { data: { requestId: string; serviceWork: string } }).data);
    expect(d[1].requestId).toBe(d[0].requestId);
    expect(d[2].requestId).not.toBe(d[0].requestId);
    expect(d[2].serviceWork).toBe("งานแรก และงานที่สอง");
  });

  it("ปุ่มส่งอยู่ในแถบติดล่างจอ", () => {
    setup();
    expect(screen.getByRole("button", { name: "ตรวจและส่งรายงาน" }).parentElement!.className).toContain("sticky");
  });
});
