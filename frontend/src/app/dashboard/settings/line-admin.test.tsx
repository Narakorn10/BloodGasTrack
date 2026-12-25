import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/session";
import { SessionContext } from "@/lib/sessionContext";
import type { LineConfigured, LineGroupSettings } from "@/lib/settingsTypes";

const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import LineSettingsPage from "./line/page";

const session = (role: string): Session => ({ token: "t", user: { username: "admin-test", fullName: "แอดมินทดสอบ", role, company: "", wards: [] } });
const G = (o: Partial<LineGroupSettings> = {}): LineGroupSettings => ({ linked: false, groupHint: null, enabled: false, notifyExpiry: true, notifyLow: true, detected: null, ...o });
const LINKED = G({ linked: true, groupHint: "ab12", enabled: true });
const ALL_SET: LineConfigured = { push: true, cron: true, webhook: true };

function server(o: { group?: LineGroupSettings; configured?: LineConfigured; overrides?: Record<string, () => unknown> } = {}) {
  post.mockImplementation(async (action: string) => {
    if (o.overrides?.[action]) return o.overrides[action]();
    if (action === "adminGetLineSettings") return { success: true, group: o.group ?? LINKED, configured: o.configured ?? ALL_SET };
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
const card = async () => within(await screen.findByRole("region", { name: "กลุ่ม Lab" }));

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

  it("env ไม่ครบ → เตือนพร้อมชื่อตัวแปรที่ขาด", async () => {
    server({ configured: { push: false, cron: false, webhook: false } });
    renderPage();
    const alert = await screen.findByRole("alert");
    for (const name of ["LINE_CHANNEL_ACCESS_TOKEN", "LINE_CHANNEL_SECRET", "CRON_SECRET"]) expect(alert.textContent).toContain(name);
  });

  it("ยังไม่ผูกและยังไม่พบกลุ่ม → บอก Webhook URL ปิดช่องเปิดใช้ และตรวจซ้ำได้", async () => {
    server({ group: G() });
    const u = userEvent.setup();
    renderPage();
    const c = await card();
    expect(c.getByText(/\/api\/line\/webhook$/)).toBeTruthy();
    expect((c.getByRole("checkbox", { name: "เปิดการแจ้งเตือนเข้ากลุ่ม" }) as HTMLInputElement).disabled).toBe(true);
    expect(c.queryByRole("button", { name: "ส่งข้อความทดสอบ" })).toBeNull();
    await u.click(c.getByRole("button", { name: "ตรวจหากลุ่ม" }));
    await waitFor(() => expect(calls("adminGetLineSettings")).toHaveLength(2));
  });

  it("ตรวจหากลุ่ม → ระหว่างรอปุ่มขึ้น 'กำลังตรวจ…' แล้วบอกว่ายังไม่พบกลุ่ม", async () => {
    let release: (v: unknown) => void = () => {};
    let loads = 0;
    const reply = { success: true, group: G(), configured: ALL_SET };
    server({ overrides: { adminGetLineSettings: () => (++loads === 1 ? reply : new Promise((r) => (release = r))) } });
    const u = userEvent.setup();
    renderPage();
    const c = await card();
    await u.click(c.getByRole("button", { name: "ตรวจหากลุ่ม" }));
    expect((c.getByRole("button", { name: "กำลังตรวจ…" }) as HTMLButtonElement).disabled).toBe(true);
    release(reply);
    expect(await screen.findByText(/ยังไม่พบกลุ่ม —/)).toBeTruthy();
    expect((c.getByRole("button", { name: "ตรวจหากลุ่ม" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("พบกลุ่ม → กดใช้กลุ่มนี้ ส่งท้าย 4 ตัวกับ requestId", async () => {
    server({ group: G({ detected: { hint: "cd34", at: null } }) });
    const u = userEvent.setup();
    renderPage();
    await u.click((await card()).getByRole("button", { name: "ใช้กลุ่มนี้" }));
    await waitFor(() => expect(calls("adminUseDetectedLineGroup")).toHaveLength(1));
    const [, body] = calls("adminUseDetectedLineGroup")[0] as [string, Record<string, unknown>];
    expect(body.hint).toBe("cd34");
    expect(String(body.requestId)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("บันทึก ทดสอบ และยกเลิกการผูก (ต้องยืนยัน)", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    let c = await card();
    await u.click(c.getByRole("checkbox", { name: /ต่ำกว่า/ }));
    await u.click(c.getByRole("button", { name: "บันทึกการตั้งค่า" }));
    await waitFor(() => expect(calls("adminUpdateLineSettings")).toHaveLength(1));
    expect(calls("adminUpdateLineSettings")[0][1]).toMatchObject({ enabled: true, notifyExpiry: true, notifyLow: false });
    c = await card();
    await u.click(c.getByRole("button", { name: "ส่งข้อความทดสอบ" }));
    await waitFor(() => expect(calls("adminSendLineTest")).toHaveLength(1));
    await u.click(c.getByRole("button", { name: "ยกเลิกการผูกกลุ่ม" }));
    expect(calls("adminUnlinkLineGroup")).toHaveLength(0);
    await u.click(c.getByRole("button", { name: "ยืนยันยกเลิกการผูก" }));
    await waitFor(() => expect(calls("adminUnlinkLineGroup")).toHaveLength(1));
  });

  it("ส่งสรุปวันนี้เข้ากลุ่ม ต้องยืนยันก่อน", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    const c = await card();
    await u.click(c.getByRole("button", { name: "ส่งสรุปวันนี้เข้ากลุ่ม" }));
    expect(calls("adminSendLineSummary")).toHaveLength(0);
    await u.click(c.getByRole("button", { name: "ยืนยันส่งสรุป" }));
    await waitFor(() => expect(calls("adminSendLineSummary")).toHaveLength(1));
  });

  it("เซิร์ฟเวอร์ปฏิเสธ → ข้อความไทย", async () => {
    server({ overrides: { adminSendLineTest: () => ({ success: false, message: "Line send failed" }) } });
    const u = userEvent.setup();
    renderPage();
    const c = await card();
    await u.click(c.getByRole("button", { name: "ส่งข้อความทดสอบ" }));
    expect((await c.findByRole("alert")).textContent).toContain("ส่งข้อความไปไลน์ไม่สำเร็จ");
  });

  it("โหลดไม่สำเร็จ → ข้อความไทยและปุ่มลองอีกครั้ง", async () => {
    server({ overrides: { adminGetLineSettings: () => ({ success: false, message: "Forbidden" }) } });
    renderPage();
    expect((await screen.findByRole("alert")).textContent).toContain("เฉพาะผู้ดูแลระบบ");
    expect(screen.getByRole("button", { name: "ลองอีกครั้ง" })).toBeTruthy();
  });
});
