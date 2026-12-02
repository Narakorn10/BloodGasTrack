import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSession } from "@/lib/session";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: replace }) }));
const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import LoginPage from "./page";

const loginOk = (action: string) =>
  action === "login"
    ? { success: true, sessionToken: "tok-1", user: { username: "user-test-1", fullName: "ผู้ใช้ทดสอบ 1", role: "ward", ward: "หอทดสอบ A", company: "" } }
    : { success: true, wards: ["หอทดสอบ A"] };

async function fillAndSubmit(user = "user-test-1", pw = "pw-สมมติ") {
  const u = userEvent.setup();
  await u.type(screen.getByLabelText("ชื่อผู้ใช้"), user);
  await u.type(screen.getByLabelText("รหัสผ่าน"), pw);
  await u.click(screen.getByRole("button", { name: "เข้าสู่ระบบ" }));
  return u;
}

beforeEach(() => {
  replace.mockReset();
  post.mockReset();
  localStorage.clear();
  sessionStorage.clear();
});

describe("หน้าล็อกอิน", () => {
  it("ช่องชื่อผู้ใช้ปิด autocapitalize/autocorrect/spellcheck (คีย์บอร์ดมือถือไม่เติมให้)", () => {
    render(<LoginPage />);
    const input = screen.getByLabelText("ชื่อผู้ใช้");
    expect(input.getAttribute("autocapitalize")).toBe("none");
    expect(input.getAttribute("autocorrect")).toBe("off");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.getAttribute("autocomplete")).toBe("username");
  });

  it("ล็อกอินสำเร็จ → เก็บ bgt_session (ไม่มีรหัสผ่านใน localStorage) แล้วไป /dashboard", async () => {
    post.mockImplementation(async (a: string) => loginOk(a));
    render(<LoginPage />);
    await fillAndSubmit();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
    expect(getSession()?.token).toBe("tok-1");
    expect(JSON.stringify({ ...localStorage }).toLowerCase()).not.toContain("pw-สมมติ");
    expect(Object.keys(localStorage).some((k) => k.toLowerCase().includes("password"))).toBe(false);
  });

  it("ส่งชื่อผู้ใช้ตามที่พิมพ์ (ตัวพิมพ์ใหญ่/ช่องว่างท้าย ให้เซิร์ฟเวอร์จัดการ)", async () => {
    post.mockImplementation(async (a: string) => loginOk(a));
    render(<LoginPage />);
    await fillAndSubmit("User-Test-1 ");
    await waitFor(() => expect(post).toHaveBeenCalledWith("login", { username: "User-Test-1 ", password: "pw-สมมติ" }));
  });

  it.each([
    ["Invalid credentials", "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง"],
    ["User account is inactive", "บัญชีนี้ถูกปิดใช้งาน"],
    ["Too many login attempts, please try again later", "ลองใหม่อีกครั้งใน 15 นาที"],
  ])("ข้อผิด %s → ข้อความไทย และไม่เก็บ session", async (raw, thai) => {
    post.mockResolvedValue({ success: false, message: raw });
    render(<LoginPage />);
    await fillAndSubmit();
    expect((await screen.findByRole("alert")).textContent).toContain(thai);
    expect(getSession()).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it("ระหว่างส่ง ปุ่มล็อกและบอกว่ากำลังเข้าสู่ระบบ (กันกดซ้ำ)", async () => {
    let resolve!: (v: unknown) => void;
    post.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    render(<LoginPage />);
    await fillAndSubmit();
    const btn = await screen.findByRole("button", { name: "กำลังเข้าสู่ระบบ…" });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    resolve({ success: false, message: "Invalid credentials" });
    await screen.findByRole("alert");
    expect((screen.getByRole("button", { name: "เข้าสู่ระบบ" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("session หมดอายุแล้วล็อกอินใหม่ → กลับไปหน้าที่ค้างไว้", async () => {
    sessionStorage.setItem("bgt_return_to", "/dashboard/record?ward=A");
    post.mockImplementation(async (a: string) => loginOk(a));
    render(<LoginPage />);
    await fillAndSubmit();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard/record?ward=A"));
  });

  it("เปิดหน้าแล้วลบคีย์เก่า cred, user, sessionToken", () => {
    for (const k of ["cred", "user", "sessionToken"]) localStorage.setItem(k, "x");
    render(<LoginPage />);
    for (const k of ["cred", "user", "sessionToken"]) expect(localStorage.getItem(k)).toBeNull();
  });

  it("มีปุ่มแสดง/ซ่อนรหัสผ่าน", async () => {
    const u = userEvent.setup();
    render(<LoginPage />);
    const pw = screen.getByLabelText("รหัสผ่าน");
    expect(pw.getAttribute("type")).toBe("password");
    await u.click(screen.getByRole("button", { name: "แสดงรหัสผ่าน" }));
    expect(pw.getAttribute("type")).toBe("text");
    await u.click(screen.getByRole("button", { name: "ซ่อนรหัสผ่าน" }));
    expect(pw.getAttribute("type")).toBe("password");
  });

  it("ล็อกอินอยู่แล้ว → ไป /dashboard เลย", () => {
    localStorage.setItem("bgt_session", JSON.stringify({ token: "t", user: { username: "u", fullName: "n", role: "ward", company: "", wards: ["x"] } }));
    render(<LoginPage />);
    expect(replace).toHaveBeenCalledWith("/dashboard");
  });
});
