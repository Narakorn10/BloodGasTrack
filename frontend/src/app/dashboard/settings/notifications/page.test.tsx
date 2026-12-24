import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { currentSubscription, pushSupported, subscribe } from "@/lib/webPush";
import NotificationsPage from "./page";

vi.mock("@/lib/api", () => ({ api: { post: vi.fn() } }));
vi.mock("@/lib/webPush", () => ({ pushSupported: vi.fn(), currentSubscription: vi.fn(), subscribe: vi.fn() }));
vi.mock("@/lib/sessionContext", () => ({ useSession: () => ({ user: { role: "ward", wards: ["ICU"] } }) }));

const post = vi.mocked(api.post);
const device = { endpoint: "https://fcm.googleapis.com/x", p256dh: "p", auth: "a" };

beforeEach(() => {
  post.mockReset();
  post.mockImplementation(async (action: string) => (action === "getPushState" ? { success: true, publicKey: "key", wards: [] } : { success: true }));
  vi.mocked(pushSupported).mockReturnValue(true);
  vi.mocked(currentSubscription).mockResolvedValue(null);
  vi.mocked(subscribe).mockResolvedValue(device);
});

describe("การแจ้งเตือนบนเครื่องนี้", () => {
  it("เปิดรับของหอ → บันทึกเครื่อง แล้วส่งทดสอบและปิดได้", async () => {
    render(<NotificationsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "เปิดรับแจ้งเตือน" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("savePushSubscription", { ...device, ward: "ICU" }));
    fireEvent.click(await screen.findByRole("button", { name: "ส่งข้อความทดสอบ" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("sendPushTest", { ...device, ward: "ICU" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "ปิด" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "ปิด" }));
    expect(await screen.findByRole("button", { name: "เปิดรับแจ้งเตือน" })).toBeTruthy();
  });

  it("ไม่อนุญาต → บอกวิธีเปิด ไม่บันทึก", async () => {
    vi.mocked(subscribe).mockResolvedValue(null);
    render(<NotificationsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "เปิดรับแจ้งเตือน" }));
    expect((await screen.findByRole("alert")).textContent).toContain("ยังไม่ได้อนุญาต");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("เบราว์เซอร์ไม่รองรับ → บอกวิธีใช้บน iPhone", () => {
    vi.mocked(pushSupported).mockReturnValue(false);
    render(<NotificationsPage />);
    expect(screen.getByRole("alert").textContent).toContain("16.4");
    expect(post).not.toHaveBeenCalled();
  });
});
