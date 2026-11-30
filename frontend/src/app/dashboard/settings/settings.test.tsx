import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSession, setSession, type SessionUser } from "@/lib/session";

const replace = vi.fn();
let pathname = "/dashboard/settings";
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: replace }), usePathname: () => pathname }));
const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import DashboardLayout from "../layout";
import SettingsPage from "./page";
import AccountPage from "./account/page";

const user = (role: string, extra: Partial<SessionUser> = {}): SessionUser => ({
  username: "user-test-1", fullName: "ผู้ใช้ทดสอบ 1", role, company: "", wards: role === "admin" ? [] : ["หอทดสอบ A"], ...extra,
});
const at = (role: string) => setSession({ token: "t", user: user(role) });
const page = (ui: React.ReactNode) => render(<DashboardLayout>{ui}</DashboardLayout>);

beforeEach(() => {
  replace.mockReset();
  post.mockReset();
  post.mockResolvedValue({ success: true });
  pathname = "/dashboard/settings";
  localStorage.clear();
  sessionStorage.clear();
});

describe("เมนูตั้งค่า", () => {
  it("แอดมินเห็น 4 เมนู", async () => {
    at("admin");
    page(<SettingsPage />);
    for (const name of ["บัญชีของฉัน", "จัดการผู้ใช้", "จัดการหอ", "คู่มือและช่วยเหลือ"]) {
      expect(await screen.findByRole("link", { name: new RegExp(name) })).toBeTruthy();
    }
    expect(screen.getByRole("link", { name: /จัดการผู้ใช้/ }).getAttribute("href")).toBe("/dashboard/settings/users");
    expect(screen.getByRole("link", { name: /คู่มือและช่วยเหลือ/ }).getAttribute("href")).toBe("/dashboard/help");
  });

  it.each(["ward", "technician"])("%s เห็น 2 เมนู (บัญชีของฉัน, คู่มือ) ไม่เห็นเมนูแอดมิน", async (role) => {
    at(role);
    page(<SettingsPage />);
    await screen.findByRole("heading", { name: "ตั้งค่า" });
    expect(screen.getByRole("link", { name: /บัญชีของฉัน/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /คู่มือและช่วยเหลือ/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /จัดการผู้ใช้/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /จัดการหอ/ })).toBeNull();
  });

  it("ส่วนหัวมีทางเข้า ตั้งค่า ไปที่ /dashboard/settings", async () => {
    at("ward");
    page(<p>x</p>);
    const link = await screen.findByRole("link", { name: "ตั้งค่า" });
    expect(link.getAttribute("href")).toBe("/dashboard/settings");
  });
});

describe("บัญชีของฉัน", () => {
  it("แสดงข้อมูลบัญชี และข้อกำหนดรหัสใต้ช่องก่อนพิมพ์ (ตัวเลข 4–128 จากโค้ดจริง)", async () => {
    at("ward");
    page(<AccountPage />);
    expect(await screen.findByText("user-test-1")).toBeTruthy();
    expect(screen.getByText("รหัสผ่านใหม่ต้องยาว 4–128 ตัวอักษร")).toBeTruthy();
    const field = screen.getByLabelText("รหัสผ่านใหม่");
    expect(field.getAttribute("autocomplete")).toBe("new-password");
    expect(screen.getByLabelText("รหัสผ่านปัจจุบัน").getAttribute("autocomplete")).toBe("current-password");
  });

  it("เปลี่ยนสำเร็จ → toast และไม่มีรหัสใน localStorage/URL", async () => {
    at("ward");
    page(<AccountPage />);
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText("รหัสผ่านปัจจุบัน"), "old-pw-สมมติ");
    await u.type(screen.getByLabelText("รหัสผ่านใหม่"), "new-pw-สมมติ");
    await u.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), "new-pw-สมมติ");
    await u.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));
    expect(await screen.findByText("เปลี่ยนรหัสผ่านแล้ว")).toBeTruthy();
    const call = post.mock.calls.find((c) => c[0] === "changePassword");
    expect(call?.[1]).toMatchObject({ currentPassword: "old-pw-สมมติ", newPassword: "new-pw-สมมติ" });
    expect(call?.[1].requestId).toMatch(/^[0-9a-f-]{36}$/);
    const stored = JSON.stringify({ ...localStorage, ...sessionStorage }) + window.location.href;
    expect(stored).not.toContain("pw-สมมติ");
    expect((screen.getByLabelText("รหัสผ่านใหม่") as HTMLInputElement).value).toBe("");
  });

  it("กดส่งซ้ำหลังล้มเหลว → ใช้ requestId เดิม และสำเร็จแล้วกดอีกครั้งได้ id ใหม่", async () => {
    at("ward");
    post.mockResolvedValueOnce({ success: false, message: "NETWORK_ERROR" });
    page(<AccountPage />);
    const u = userEvent.setup();
    const fill = async () => {
      await u.type(screen.getByLabelText("รหัสผ่านปัจจุบัน"), "old-pw-สมมติ");
      await u.type(screen.getByLabelText("รหัสผ่านใหม่"), "new-pw-สมมติ");
      await u.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), "new-pw-สมมติ");
      await u.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));
    };
    await screen.findByLabelText("รหัสผ่านปัจจุบัน");
    await fill();
    expect(await screen.findByRole("alert")).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));
    await screen.findByText("เปลี่ยนรหัสผ่านแล้ว");
    const ids = post.mock.calls.filter((c) => c[0] === "changePassword").map((c) => c[1].requestId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    await fill();
    await waitFor(() => expect(post.mock.calls.filter((c) => c[0] === "changePassword")).toHaveLength(3));
    expect(post.mock.calls.filter((c) => c[0] === "changePassword")[2][1].requestId).not.toBe(ids[0]);
  });

  it("ตรวจฝั่งหน้าจอก่อนส่ง: สั้นไป / เหมือนชื่อผู้ใช้ / ซ้ำรหัสเดิม / ยืนยันไม่ตรง → ไม่เรียก API", async () => {
    at("ward");
    page(<AccountPage />);
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText("รหัสผ่านปัจจุบัน"), "old-pw-สมมติ");
    const nw = screen.getByLabelText("รหัสผ่านใหม่");
    const submit = () => u.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));
    await u.type(nw, "abc");
    await submit();
    expect((await screen.findAllByRole("alert")).map((a) => a.textContent).join()).toContain("4–128");
    await u.clear(nw);
    await u.type(nw, "USER-test-1");
    expect((await screen.findAllByRole("alert")).map((a) => a.textContent).join()).toContain("ไม่เหมือนชื่อผู้ใช้");
    await u.clear(nw);
    await u.type(nw, "old-pw-สมมติ");
    expect((await screen.findAllByRole("alert")).map((a) => a.textContent).join()).toContain("ไม่ซ้ำรหัสเดิม");
    await u.clear(nw);
    await u.type(nw, "new-pw-สมมติ");
    await u.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), "อื่น");
    expect((await screen.findAllByRole("alert")).map((a) => a.textContent).join()).toContain("ไม่ตรงกัน");
    expect(post.mock.calls.filter((c) => c[0] === "changePassword")).toHaveLength(0);
  });

  it.each([
    ["Invalid credentials", "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง"],
    ["Too many login attempts, please try again later", "ลองใหม่อีกครั้งใน 15 นาที"],
    ["Temporary password expired", "หมดอายุ"],
    ["Password must be at least 4 characters", "4–128"],
    ["Password must be at most 128 characters", "4–128"],
    ["Password must not be the same as the username", "ไม่เหมือนชื่อผู้ใช้"],
    ["New password must be different from the current password", "ไม่ซ้ำรหัสเดิม"],
    ["Password must not be blank", "ไม่ว่าง"],
    ["Invalid password", "ไม่ถูกต้อง"],
    ["Unauthorized", "เซสชันหมดอายุ"],
    ["NETWORK_ERROR", "เชื่อมต่อไม่ได้"],
  ])("ข้อผิดจากเซิร์ฟเวอร์ %s แสดงเป็นไทย", async (message, expected) => {
    at("ward");
    post.mockResolvedValue({ success: false, message });
    page(<AccountPage />);
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText("รหัสผ่านปัจจุบัน"), "old-pw-สมมติ");
    await u.type(screen.getByLabelText("รหัสผ่านใหม่"), "new-pw-สมมติ");
    await u.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), "new-pw-สมมติ");
    await u.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));
    const alert = await screen.findByText((_, el) => el?.getAttribute("role") === "alert" && !!el.textContent?.includes(expected));
    expect(alert.textContent).not.toMatch(/[A-Za-z]{6,}/);
  });

  it("ปุ่มแสดง/ซ่อนรหัสสลับชนิดช่อง", async () => {
    at("ward");
    page(<AccountPage />);
    const u = userEvent.setup();
    const field = await screen.findByLabelText("รหัสผ่านใหม่");
    expect(field.getAttribute("type")).toBe("password");
    await u.click(screen.getByRole("button", { name: "แสดงรหัสผ่านใหม่" }));
    expect(field.getAttribute("type")).toBe("text");
  });
});

describe("บังคับเปลี่ยนรหัสที่ layout", () => {
  it("session ที่ต้องเปลี่ยนรหัส → ไป /change-password ไม่แสดงเนื้อหา", async () => {
    setSession({ token: "t", user: user("ward", { mustChangePassword: true }) });
    page(<p>เนื้อหา</p>);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/change-password"));
    expect(screen.queryByText("เนื้อหา")).toBeNull();
    expect(getSession()?.user.mustChangePassword).toBe(true);
  });
});
