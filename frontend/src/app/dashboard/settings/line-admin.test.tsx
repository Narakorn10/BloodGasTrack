import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/session";
import { SessionContext } from "@/lib/sessionContext";
import type { LineConfigured, LineWardSettings } from "@/lib/settingsTypes";

const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import LineSettingsPage from "./line/page";

const session = (role: string): Session => ({ token: "t", user: { username: "admin-test", fullName: "แอดมินทดสอบ", role, company: "", wards: [] } });
const W = (o: Partial<LineWardSettings> & Pick<LineWardSettings, "wardId" | "name">): LineWardSettings => ({
  linked: false, groupHint: null, linkedAt: null, enabled: false, notifyExpiry: true, expiryDaysBefore: 14, notifyLow: true, lowThresholdPct: 20, notifyRecord: false, ...o,
});
const WARDS: LineWardSettings[] = [
  W({ wardId: 1, name: "หอทดสอบ A", linked: true, groupHint: "ab12", enabled: true, linkedAt: "2026-12-01T03:00:00.000Z" }),
  W({ wardId: 2, name: "หอทดสอบ B" }),
];
const ALL_SET: LineConfigured = { push: true, cron: true };
const GID = `C${"0123456789abcdef".repeat(2)}`; // รูปแบบ group id ที่ถูกต้อง (ค่าสมมติ)

function server(o: { configured?: LineConfigured; overrides?: Record<string, (b: Record<string, unknown>) => unknown> } = {}) {
  post.mockImplementation(async (action: string, body: Record<string, unknown> = {}) => {
    if (o.overrides?.[action]) return o.overrides[action](body);
    if (action === "adminGetLineSettings") return { success: true, wards: WARDS, configured: o.configured ?? ALL_SET };
    return { success: true };
  });
}
const renderPage = (role = "admin") =>
  render(
    <SessionContext.Provider value={session(role)}>
      <LineSettingsPage />
    </SessionContext.Provider>,
  );
const calls = (a: string) => post.mock.calls.filter((c) => c[0] === a);
const card = async (name: string) => within(await screen.findByRole("region", { name }));

beforeEach(() => {
  post.mockReset();
  localStorage.clear();
});

describe("แจ้งเตือนผ่านไลน์ (ตั้งค่า)", () => {
  it("ไม่ใช่แอดมิน → 'เฉพาะผู้ดูแลระบบ' ไม่เรียก API", () => {
    server();
    renderPage("ward");
    expect(screen.getByText("เฉพาะผู้ดูแลระบบ")).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });

  it("แสดงสถานะผูกกลุ่มของแต่ละหอ และไม่แสดง group id", async () => {
    server();
    renderPage();
    const a = await card("หอทดสอบ A");
    const b = await card("หอทดสอบ B");
    expect(a.getByText("ใช้กลุ่ม …ab12")).toBeTruthy();
    expect(b.getByText("ยังไม่ได้ใส่ Group ID")).toBeTruthy();
    expect(a.queryByLabelText(/Group ID ของกลุ่มไลน์/)).toBeNull(); // หอที่ผูกแล้วไม่โชว์ช่องกรอก
    expect((b.getByRole("checkbox", { name: "เปิดการแจ้งเตือนของหอนี้" }) as HTMLInputElement).disabled).toBe(true);
    expect((a.getByRole("checkbox", { name: "เปิดการแจ้งเตือนของหอนี้" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("env ไม่ครบ → เตือนพร้อมชื่อตัวแปรที่ขาด (ไม่แสดงค่า)", async () => {
    server({ configured: { push: false, cron: false } });
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("LINE_CHANNEL_ACCESS_TOKEN");
    expect(alert.textContent).toContain("CRON_SECRET");
    expect(alert.textContent).not.toContain("LINE_CHANNEL_SECRET"); // ไม่มี webhook จึงไม่ต้องใช้ secret ตัวนี้
  });

  it("ใส่ Group ID แล้วบันทึก → ส่งไป adminSetLineGroup พร้อม requestId (ตัดช่องว่างหัวท้าย)", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    const b = await card("หอทดสอบ B");
    await u.type(b.getByLabelText(/Group ID ของกลุ่มไลน์/), `  ${GID}  `);
    await u.click(b.getByRole("button", { name: "บันทึก Group ID" }));
    await waitFor(() => expect(calls("adminSetLineGroup")).toHaveLength(1));
    const [, body] = calls("adminSetLineGroup")[0] as [string, Record<string, unknown>];
    expect(body).toMatchObject({ wardId: 2, groupId: GID });
    expect(String(body.requestId)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/บันทึก Group ID แล้ว/)).toBeTruthy();
  });

  it("Group ID รูปแบบผิด → แจ้งใต้ช่องและไม่เรียก API", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    const b = await card("หอทดสอบ B");
    await u.type(b.getByLabelText(/Group ID ของกลุ่มไลน์/), "C-ไม่ใช่");
    await u.click(b.getByRole("button", { name: "บันทึก Group ID" }));
    expect(await b.findByText(/Group ID ต้องขึ้นต้นด้วย C/)).toBeTruthy();
    expect(calls("adminSetLineGroup")).toHaveLength(0);
  });

  it("หน้านี้ไม่มีส่วนรับข้อมูลจากไลน์ (ไม่มีรหัสผูกกลุ่ม/ไม่พูดถึงการพิมพ์ในกลุ่ม)", async () => {
    server();
    renderPage();
    await card("หอทดสอบ B");
    expect(screen.queryByText(/รหัสผูกกลุ่ม/)).toBeNull();
    expect(screen.getByText(/ส่งออกอย่างเดียว/)).toBeTruthy();
  });

  it("บันทึกการตั้งค่า: ส่งค่าทั้งหมดไป action เดียว", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    const a = await card("หอทดสอบ A");
    const days = a.getByLabelText("เริ่มแจ้งก่อนหมดอายุ (วัน)");
    await u.clear(days);
    await u.type(days, "30");
    await u.click(a.getByRole("checkbox", { name: /มีการบันทึก/ }));
    await u.click(a.getByRole("button", { name: "บันทึกการตั้งค่า" }));
    await waitFor(() => expect(calls("adminUpdateLineSettings")).toHaveLength(1));
    expect(calls("adminUpdateLineSettings")[0][1]).toMatchObject({
      wardId: 1, enabled: true, notifyExpiry: true, expiryDaysBefore: 30, notifyLow: true, lowThresholdPct: 20, notifyRecord: true,
    });
    expect(await screen.findByText("บันทึกการตั้งค่าแล้ว")).toBeTruthy();
  });

  it("ตัวเลขนอกช่วง → แจ้งใต้ช่องและไม่เรียก API", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    const a = await card("หอทดสอบ A");
    const pct = a.getByLabelText("แจ้งเมื่อ % ต่ำกว่า");
    await u.clear(pct);
    await u.type(pct, "100");
    await u.click(a.getByRole("button", { name: "บันทึกการตั้งค่า" }));
    expect(await a.findByText("กรอกเปอร์เซ็นต์ 1–99")).toBeTruthy();
    expect(calls("adminUpdateLineSettings")).toHaveLength(0);
  });

  it("ส่งข้อความทดสอบ และยกเลิกการผูกกลุ่ม ใช้ได้เฉพาะหอที่ผูกแล้ว", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    const a = await card("หอทดสอบ A");
    const b = await card("หอทดสอบ B");
    expect(b.queryByRole("button", { name: "ส่งข้อความทดสอบ" })).toBeNull();
    expect(b.queryByRole("button", { name: "ยกเลิกการผูกกลุ่ม" })).toBeNull();
    await u.click(a.getByRole("button", { name: "ส่งข้อความทดสอบ" }));
    await waitFor(() => expect(calls("adminSendLineTest")).toHaveLength(1));
    expect(calls("adminSendLineTest")[0][1]).toMatchObject({ wardId: 1 });
    await u.click(a.getByRole("button", { name: "ยกเลิกการผูกกลุ่ม" }));
    await waitFor(() => expect(calls("adminUnlinkLineGroup")).toHaveLength(1));
    expect(calls("adminUnlinkLineGroup")[0][1]).toMatchObject({ wardId: 1 });
  });

  it("เซิร์ฟเวอร์ปฏิเสธ → แสดงข้อความไทยในการ์ดของหอนั้น (ไม่ใช่ข้อความอังกฤษดิบ)", async () => {
    server({ overrides: { adminSendLineTest: () => ({ success: false, message: "Line send failed" }) } });
    const u = userEvent.setup();
    renderPage();
    const a = await card("หอทดสอบ A");
    await u.click(a.getByRole("button", { name: "ส่งข้อความทดสอบ" }));
    expect((await a.findByRole("alert")).textContent).toContain("ส่งข้อความไปไลน์ไม่สำเร็จ");
    expect(screen.queryByText("Line send failed")).toBeNull();
  });

  it("โหลดไม่สำเร็จ → ข้อความไทยและปุ่มลองอีกครั้ง", async () => {
    server({ overrides: { adminGetLineSettings: () => ({ success: false, message: "Forbidden" }) } });
    renderPage();
    expect((await screen.findByRole("alert")).textContent).toContain("เฉพาะผู้ดูแลระบบ");
    expect(screen.getByRole("button", { name: "ลองอีกครั้ง" })).toBeTruthy();
  });
});
