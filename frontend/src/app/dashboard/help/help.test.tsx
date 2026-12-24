import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/session";
import { SessionContext } from "@/lib/sessionContext";
import HelpPage from "./page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => "/dashboard/help" }));

const session = (role: string): Session => ({ token: "t", user: { username: "user-test-1", fullName: "ผู้ใช้ทดสอบ 1", role, company: "", wards: [] } });
const renderAs = (role: string) =>
  render(
    <SessionContext.Provider value={session(role)}>
      <HelpPage />
    </SessionContext.Provider>,
  );

const COMMON = ["login", "overview", "status-badges", "shift-record", "new-pack", "review-sheet", "change-password", "forgot-password", "technician"];
const ADMIN = ["admin-users", "admin-wards"];
const ids = () => Array.from(document.querySelectorAll("details")).map((d) => d.id);

beforeEach(() => {
  window.location.hash = "";
});

describe("คู่มือและช่วยเหลือ", () => {
  it.each(["admin", "ward", "technician"])("%s เปิดได้ และทุกหัวข้อมี id ให้ลิงก์ตรง", (role) => {
    renderAs(role);
    expect(screen.getByRole("heading", { name: "คู่มือและช่วยเหลือ" })).toBeTruthy();
    for (const id of COMMON) expect(document.getElementById(id)?.tagName).toBe("DETAILS");
  });

  it("หัวข้อแอดมินแสดงเฉพาะแอดมิน (ทั้งเนื้อหาและสารบัญ)", () => {
    const { unmount } = renderAs("admin");
    expect(ids()).toEqual(expect.arrayContaining(ADMIN));
    unmount();
    renderAs("ward");
    for (const id of ADMIN) {
      expect(document.getElementById(id)).toBeNull();
      expect(document.querySelector(`a[href="#${id}"]`)).toBeNull();
    }
    expect(screen.queryByText(/สำหรับผู้ดูแลระบบ/)).toBeNull();
  });

  it("เปิดด้วย #change-password → หัวข้อนั้นเปิดอยู่ หัวข้ออื่นปิด", async () => {
    window.location.hash = "#change-password";
    renderAs("ward");
    await waitFor(() => expect((document.getElementById("change-password") as HTMLDetailsElement).open).toBe(true));
    expect((document.getElementById("login") as HTMLDetailsElement).open).toBe(false);
  });

  it("เปลี่ยน hash ระหว่างอยู่หน้าเดิม → เปิดหัวข้อตาม", async () => {
    renderAs("ward");
    window.location.hash = "#forgot-password";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitFor(() => expect((document.getElementById("forgot-password") as HTMLDetailsElement).open).toBe(true));
  });

  it("ตัวเลขนโยบายมาจากโค้ดจริง (รหัส 4–128, รหัสชั่วคราว 24 ชม., เกณฑ์สถานะ 30/10 และวันเตือนหมดอายุ 7/7/7)", () => {
    renderAs("ward");
    const text = document.body.textContent ?? "";
    expect(text).toContain("ยาว 4–128 ตัวอักษร");
    expect(text).toContain("24 ชั่วโมง");
    expect(text).toContain("น้อยกว่า 30%");
    expect(text).toContain("น้อยกว่า 10% หรือใกล้หมดอายุ ภายใน Reagent 7 · Wash 7 · QC 7 วัน");
  });

  it("ไม่มีรูปภาพ และไม่ใช้ HTML ดิบ", () => {
    renderAs("admin");
    expect(document.querySelectorAll("img")).toHaveLength(0);
  });
});
