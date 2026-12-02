import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSession, setSession } from "@/lib/session";
import { takeFlash } from "@/lib/flash";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: replace }) }));
const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import ChangePasswordPage from "./page";
import LoginPage from "../login/page";

const forced = (role = "ward") => setSession({ token: "tok-1", user: { username: "user-test-1", fullName: "ผู้ใช้ทดสอบ 1", role, company: "", wards: [], mustChangePassword: true } });

beforeEach(() => {
  replace.mockReset();
  post.mockReset();
  localStorage.clear();
  sessionStorage.clear();
});

describe("ล็อกอินด้วยรหัสชั่วคราว", () => {
  it("login ตอบ mustChangePassword → ไป /change-password โดยไม่เรียก getWards (เซิร์ฟเวอร์ไม่ให้เรียก)", async () => {
    post.mockImplementation(async (a: string) =>
      a === "login"
        ? { success: true, sessionToken: "tok-1", user: { username: "user-test-1", fullName: "ผู้ใช้ทดสอบ 1", role: "ward", ward: "หอทดสอบ A", company: "", mustChangePassword: true } }
        : { success: false, message: "Password change required" },
    );
    render(<LoginPage />);
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("ชื่อผู้ใช้"), "user-test-1");
    await u.type(screen.getByLabelText("รหัสผ่าน"), "tmp-สมมติ");
    await u.click(screen.getByRole("button", { name: "เข้าสู่ระบบ" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/change-password"));
    expect(post.mock.calls.map((c) => c[0])).toEqual(["login"]);
    expect(getSession()?.user.mustChangePassword).toBe(true);
    expect(JSON.stringify({ ...localStorage })).not.toContain("tmp-สมมติ");
  });

  it("ล็อกอินปกติ (mustChangePassword false) → /dashboard เหมือนเดิม", async () => {
    post.mockImplementation(async (a: string) =>
      a === "login"
        ? { success: true, sessionToken: "tok-1", user: { username: "user-test-1", fullName: "x", role: "ward", ward: "หอทดสอบ A", company: "", mustChangePassword: false } }
        : { success: true, wards: ["หอทดสอบ A"] },
    );
    render(<LoginPage />);
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("ชื่อผู้ใช้"), "user-test-1");
    await u.type(screen.getByLabelText("รหัสผ่าน"), "pw-สมมติ");
    await u.click(screen.getByRole("button", { name: "เข้าสู่ระบบ" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
    expect(getSession()?.user.mustChangePassword).toBeUndefined();
  });
});

describe("หน้าบังคับเปลี่ยนรหัส", () => {
  it("ไม่มี session → ไป /login · ไม่ได้ถูกบังคับ → ไปหน้าบัญชีของฉัน", async () => {
    const { unmount } = render(<ChangePasswordPage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
    unmount();
    replace.mockReset();
    setSession({ token: "t", user: { username: "u", fullName: "u", role: "ward", company: "", wards: ["หอทดสอบ A"] } });
    render(<ChangePasswordPage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard/settings/account"));
  });

  it("บอกข้อกำหนดรหัส 4–128 ใต้ช่อง และให้ออกจากระบบได้", async () => {
    forced();
    post.mockResolvedValue({ success: true });
    render(<ChangePasswordPage />);
    expect((await screen.findAllByText(/4–128 ตัวอักษร/)).length).toBeGreaterThan(0);
    await userEvent.setup().click(screen.getByRole("button", { name: /ออกจากระบบ/ }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
    expect(post).toHaveBeenCalledWith("logout");
    expect(getSession()).toBeNull();
  });

  it("เปลี่ยนสำเร็จ → ดึงหอ ปลดสถานะบังคับ ฝากข้อความ 'เปลี่ยนรหัสผ่านแล้ว' แล้วไปหน้าหลัก", async () => {
    forced();
    post.mockImplementation(async (a: string) => (a === "getWards" ? { success: true, wards: ["หอทดสอบ A"] } : { success: true }));
    render(<ChangePasswordPage />);
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText("รหัสผ่านปัจจุบัน"), "tmp-สมมติ");
    await u.type(screen.getByLabelText("รหัสผ่านใหม่"), "new-pw-สมมติ");
    await u.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), "new-pw-สมมติ");
    await u.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
    expect(getSession()?.user).toMatchObject({ wards: ["หอทดสอบ A"] });
    expect(getSession()?.user.mustChangePassword).toBeUndefined();
    expect(takeFlash()).toBe("เปลี่ยนรหัสผ่านแล้ว");
    const everything = JSON.stringify({ ...localStorage, ...sessionStorage });
    expect(everything).not.toContain("pw-สมมติ");
  });

  it("ช่างเปลี่ยนสำเร็จ → ไปหน้ารายงานช่างโดยตรง", async () => {
    forced("technician");
    post.mockImplementation(async (a: string) => (a === "getWards" ? { success: true, wards: ["หอทดสอบ A"] } : { success: true }));
    render(<ChangePasswordPage />);
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText("รหัสผ่านปัจจุบัน"), "tmp-สมมติ");
    await u.type(screen.getByLabelText("รหัสผ่านใหม่"), "new-pw-สมมติ");
    await u.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), "new-pw-สมมติ");
    await u.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard/service"));
  });

  it("รหัสชั่วคราวหมดอายุ → แสดงข้อความไทย ยังอยู่หน้านี้", async () => {
    forced();
    post.mockResolvedValue({ success: false, message: "Temporary password expired" });
    render(<ChangePasswordPage />);
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText("รหัสผ่านปัจจุบัน"), "tmp-สมมติ");
    await u.type(screen.getByLabelText("รหัสผ่านใหม่"), "new-pw-สมมติ");
    await u.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), "new-pw-สมมติ");
    await u.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));
    expect((await screen.findByRole("alert")).textContent).toContain("หมดอายุ");
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("หน้าบังคับเปลี่ยนรหัส: ข้อความอ่านง่ายบนจอแคบ", () => {
  it("กล่องอธิบายแยกเป็นรายการ ไม่ต่อด้วย ·", async () => {
    forced();
    post.mockResolvedValue({ success: true });
    render(<ChangePasswordPage />);
    const box = (await screen.findByText(/ต้องตั้งรหัสผ่านของตัวเองก่อนใช้งาน/)).closest("div,section,ul") as HTMLElement;
    expect(box.textContent).not.toContain("·");
    expect(box.querySelectorAll("li").length).toBeGreaterThanOrEqual(3);
  });
});
