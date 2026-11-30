import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSession, setSession } from "@/lib/session";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }), usePathname: () => "/dashboard" }));
const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import DashboardLayout from "./layout";

const USER = { username: "user-test-1", fullName: "ผู้ใช้ทดสอบ 1", role: "ward", company: "", wards: ["หอทดสอบ A"] };

beforeEach(() => {
  replace.mockReset();
  post.mockReset();
  post.mockResolvedValue({ success: true });
  localStorage.clear();
  sessionStorage.clear();
});

describe("dashboard layout", () => {
  it("ยังไม่ล็อกอิน → ไป /login (ไม่แสดงเนื้อหา ไม่ใช่ผู้ใช้จำลอง) และจำหน้าไว้", async () => {
    render(<DashboardLayout>เนื้อหาลับ</DashboardLayout>);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
    expect(screen.queryByText("เนื้อหาลับ")).toBeNull();
    expect(sessionStorage.getItem("bgt_return_to")).toBe("/");
  });

  it("ล็อกอินแล้ว → แสดงชื่อผู้ใช้ เมนู และเนื้อหา", async () => {
    setSession({ token: "t", user: USER });
    render(<DashboardLayout>เนื้อหา</DashboardLayout>);
    expect(await screen.findByText("เนื้อหา")).toBeTruthy();
    expect(screen.getByText("ผู้ใช้ทดสอบ 1")).toBeTruthy();
    expect(screen.getByRole("link", { name: "ประวัติ" })).toBeTruthy();
  });

  it("เมนูของช่างมีรายงานช่าง ไม่มีหน้าบันทึกน้ำยา", async () => {
    setSession({ token: "t", user: { ...USER, role: "technician" } });
    render(<DashboardLayout>x</DashboardLayout>);
    await screen.findByText("x");
    expect(screen.getByRole("link", { name: "รายงานช่าง" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "บันทึก" })).toBeNull();
  });

  it("ออกจากระบบ → เรียก logout ล้าง session แล้วไป /login", async () => {
    setSession({ token: "t", user: USER });
    render(<DashboardLayout>x</DashboardLayout>);
    await userEvent.setup().click(await screen.findByRole("button", { name: "ออกจากระบบ" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
    expect(post).toHaveBeenCalledWith("logout");
    expect(getSession()).toBeNull();
  });
});
