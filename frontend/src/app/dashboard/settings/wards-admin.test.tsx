import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/session";
import { SessionContext } from "@/lib/sessionContext";
import type { AdminWard } from "@/lib/settingsTypes";

const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import WardsPage from "./wards/page";

const session = (role: string): Session => ({ token: "t", user: { username: "admin-test", fullName: "แอดมินทดสอบ", role, company: "", wards: [] } });
const W = (o: Partial<AdminWard> & Pick<AdminWard, "id" | "name">): AdminWard => ({ active: true, wardUserCount: 0, technicianCount: 0, lastRecordAt: null, ...o });
const WARDS: AdminWard[] = [
  W({ id: 1, name: "หอทดสอบ A", wardUserCount: 3, technicianCount: 2, lastRecordAt: "2026-11-30T03:00:00.000Z" }),
  W({ id: 2, name: "หอทดสอบ B" }),
  W({ id: 3, name: "หอทดสอบ เก่า", active: false }),
];

function server(overrides: Record<string, (b: Record<string, unknown>) => unknown> = {}) {
  post.mockImplementation(async (action: string, body: Record<string, unknown> = {}) => {
    if (overrides[action]) return overrides[action](body);
    if (action === "adminListWards") return { success: true, wards: WARDS };
    return { success: true };
  });
}
const renderPage = (role = "admin") =>
  render(
    <SessionContext.Provider value={session(role)}>
      <WardsPage />
    </SessionContext.Provider>,
  );
const calls = (a: string) => post.mock.calls.filter((c) => c[0] === a);

beforeEach(() => {
  post.mockReset();
  localStorage.clear();
});

describe("จัดการหอ", () => {
  it("ไม่ใช่แอดมิน → 'เฉพาะผู้ดูแลระบบ' ไม่เรียก API", () => {
    server();
    renderPage("technician");
    expect(screen.getByText("เฉพาะผู้ดูแลระบบ")).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });

  it("รายการแสดงจำนวนผู้ใช้หอ/ช่าง และวันที่บันทึกล่าสุด (เวลาไทย)", async () => {
    server();
    renderPage();
    const a = await screen.findByRole("listitem", { name: "หอทดสอบ A" });
    expect(within(a).getByText("ผู้ใช้หอ 3 คน")).toBeTruthy();
    expect(within(a).getByText("ช่าง 2 คน")).toBeTruthy();
    expect(within(a).getByText(/บันทึกล่าสุด 30 พ\.ย\. 2569 10:00/)).toBeTruthy();
    expect(within(screen.getByRole("listitem", { name: "หอทดสอบ B" })).getByText("ยังไม่มีบันทึก")).toBeTruthy();
  });

  it("หอที่ปิดแล้วแสดงแยกด้านล่าง พร้อมปุ่มเปิดกลับ", async () => {
    server();
    renderPage();
    const closedHeading = await screen.findByRole("heading", { name: /หอที่ปิดแล้ว/ });
    const openHeading = screen.getByRole("heading", { name: /หอที่ใช้งาน/ });
    expect(openHeading.compareDocumentPosition(closedHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const old = screen.getByRole("listitem", { name: "หอทดสอบ เก่า" });
    expect(within(old).getByText("ปิดหอแล้ว")).toBeTruthy();
    await userEvent.setup().click(within(old).getByRole("button", { name: /เปิดกลับ/ }));
    await waitFor(() => expect(calls("adminSetWardActive")).toHaveLength(1));
    expect(calls("adminSetWardActive")[0][1]).toMatchObject({ wardId: 3, active: true });
  });

  it("เปิดกลับไม่ได้เพราะชื่อชน → แสดงข้อผิดเป็นไทย", async () => {
    server({ adminSetWardActive: () => ({ success: false, message: "Ward name already exists" }) });
    renderPage();
    const old = await screen.findByRole("listitem", { name: "หอทดสอบ เก่า" });
    await userEvent.setup().click(within(old).getByRole("button", { name: /เปิดกลับ/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("มีหอชื่อนี้ที่เปิดอยู่แล้ว");
  });

  it("เปลี่ยนชื่อ → หน้ายืนยันบอก 'ประวัติเดิมยังอยู่ครบ' แล้วส่ง adminRenameWard", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    const b = await screen.findByRole("listitem", { name: "หอทดสอบ B" });
    await u.click(within(b).getByRole("button", { name: /เปลี่ยนชื่อ/ }));
    const input = screen.getByLabelText(/ชื่อใหม่ของ หอทดสอบ B/);
    await u.clear(input);
    await u.type(input, "หอทดสอบ ใหม่");
    await u.click(screen.getByRole("button", { name: "ต่อไป" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(/ประวัติเดิมยังอยู่ครบ/)).toBeTruthy();
    expect(calls("adminRenameWard")).toHaveLength(0);
    await u.click(within(sheet).getByRole("button", { name: "เปลี่ยนชื่อ" }));
    await waitFor(() => expect(calls("adminRenameWard")).toHaveLength(1));
    expect(calls("adminRenameWard")[0][1]).toMatchObject({ wardId: 2, name: "หอทดสอบ ใหม่" });
    expect(calls("adminRenameWard")[0][1].requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("ปิดหอที่มีผู้ใช้ → แสดงข้อผิดพร้อมจำนวนผู้ใช้ที่ต้องย้ายก่อน และกดยืนยันไม่ได้", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    const a = await screen.findByRole("listitem", { name: "หอทดสอบ A" });
    await u.click(within(a).getByRole("button", { name: /ปิดหอ/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("alert").textContent).toContain("ผู้ใช้หอที่ใช้งานอยู่ 3 คน");
    expect((within(sheet).getByRole("button", { name: "ปิดหอ" }) as HTMLButtonElement).disabled).toBe(true);
    expect(calls("adminSetWardActive")).toHaveLength(0);
  });

  it("ข้อมูลเก่า: เซิร์ฟเวอร์ตอบ Ward has active users → แสดงจำนวนผู้ใช้เช่นกัน", async () => {
    server({ adminSetWardActive: () => ({ success: false, message: "Ward has active users" }) });
    const u = userEvent.setup();
    renderPage();
    const b = await screen.findByRole("listitem", { name: "หอทดสอบ B" });
    await u.click(within(b).getByRole("button", { name: /ปิดหอ/ }));
    await u.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "ปิดหอ" }));
    expect((await screen.findByRole("alert")).textContent).toContain("ผู้ใช้หอที่ใช้งานอยู่ 0 คน");
  });

  it("ปิดหอที่ไม่มีผู้ใช้ → ยืนยันแล้วส่ง active:false", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    const b = await screen.findByRole("listitem", { name: "หอทดสอบ B" });
    await u.click(within(b).getByRole("button", { name: /ปิดหอ/ }));
    await u.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "ปิดหอ" }));
    await waitFor(() => expect(calls("adminSetWardActive")).toHaveLength(1));
    expect(calls("adminSetWardActive")[0][1]).toMatchObject({ wardId: 2, active: false });
  });

  it("เพิ่มหอ: ชื่อว่างไม่ส่ง · ชื่อซ้ำแสดงข้อผิดใต้ช่อง", async () => {
    server({ adminCreateWard: () => ({ success: false, message: "Ward name already exists" }) });
    const u = userEvent.setup();
    renderPage();
    await screen.findByRole("listitem", { name: "หอทดสอบ A" });
    await u.click(screen.getByRole("button", { name: "เพิ่มหอ" }));
    expect((await screen.findByRole("alert")).textContent).toBe("กรุณากรอกชื่อหอ");
    expect(calls("adminCreateWard")).toHaveLength(0);
    await u.type(screen.getByLabelText("ชื่อหอใหม่"), "หอทดสอบ A");
    await u.click(screen.getByRole("button", { name: "เพิ่มหอ" }));
    expect((await screen.findByRole("alert")).textContent).toContain("มีหอชื่อนี้ที่เปิดอยู่แล้ว");
  });
});
