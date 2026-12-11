import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/session";
import { SessionContext } from "@/lib/sessionContext";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: replace }), usePathname: () => "/dashboard" }));
const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
// การ์ดตารางบำรุงรักษาเรียก API ของตัวเอง มีเทสต์แยก (MaintenanceCard.test.tsx)
vi.mock("@/components/MaintenanceCard", () => ({ MaintenanceCard: () => null }));
import DashboardPage from "./page";

const record = (ward: string) => ({
  timestamp: "2026-11-30T01:00:00.000Z", ward, worker: "ผู้ใช้ทดสอบ 1",
  reagent: 80, reagentExpiry: "2099-01-31", reagentLot: "L1", wash: 60, washExpiry: "2099-01-31", washLot: "L2",
  qc: 40, qcExpiry: "2099-01-31", qcLot: "L3", comment: "", deprotein: false, condition: false, waste: "ไม่ได้ทิ้ง Waste",
});

const session = (role: string, wards: string[]): Session => ({
  token: "t", user: { username: "u", fullName: "ผู้ใช้ทดสอบ", role, company: "", wards },
});
const renderAs = (s: Session) =>
  render(
    <SessionContext.Provider value={s}>
      <DashboardPage />
    </SessionContext.Provider>,
  );

beforeEach(() => {
  replace.mockReset();
  post.mockReset();
  sessionStorage.clear();
  post.mockImplementation(async (_a: string, p: { ward: string }) => ({ success: true, record: record(p.ward), logs: [], wards: [] }));
});

describe("หน้าหลัก", () => {
  it("เรียก API ครั้งเดียวต่อการเปิดหน้า (getWardDataBatch)", async () => {
    renderAs(session("ward", ["หอทดสอบ A"]));
    await screen.findByRole("group", { name: "Reagent" });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith("getWardDataBatch", { ward: "หอทดสอบ A" });
  });

  it("ผู้ใช้ ward เห็นหอเดียวและไม่มีตัวเลือกหอ", async () => {
    renderAs(session("ward", ["หอทดสอบ A"]));
    await screen.findByRole("group", { name: "Reagent" });
    expect(screen.queryByLabelText("หอ")).toBeNull();
    expect(screen.getByText("หอทดสอบ A")).toBeTruthy();
  });

  it("admin เห็นตัวเลือกหอทั้ง 3 และเปลี่ยนหอแล้วโหลดหอนั้น", async () => {
    const u = userEvent.setup();
    renderAs(session("admin", ["หอทดสอบ A", "หอทดสอบ B", "หอทดสอบ C"]));
    const select = await screen.findByLabelText("หอ");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["หอทดสอบ A", "หอทดสอบ B", "หอทดสอบ C"]);
    await u.selectOptions(select, "หอทดสอบ B");
    await waitFor(() => expect(post).toHaveBeenLastCalledWith("getWardDataBatch", { ward: "หอทดสอบ B" }));
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("technician ถูกส่งไปหน้ารายงานช่างทันที และไม่เรียกข้อมูลน้ำยา", () => {
    renderAs(session("technician", ["หอทดสอบ A", "หอทดสอบ B"]));
    expect(replace).toHaveBeenCalledWith("/dashboard/service");
    expect(post).not.toHaveBeenCalled();
  });

  it("หอยังไม่เคยบันทึก → ข้อความ 'ยังไม่มีการบันทึก'", async () => {
    post.mockResolvedValue({ success: true, record: null, logs: [], wards: [] });
    renderAs(session("ward", ["หอทดสอบ A"]));
    expect(await screen.findByText("ยังไม่มีการบันทึก")).toBeTruthy();
  });

  it("โหลดไม่สำเร็จ → ข้อความไทย + ปุ่มลองอีกครั้ง ที่เรียกซ้ำได้", async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ success: false, message: "NETWORK_ERROR" });
    renderAs(session("ward", ["หอทดสอบ A"]));
    expect((await screen.findByRole("alert")).textContent).toContain("เชื่อมต่อไม่ได้");
    await u.click(screen.getByRole("button", { name: "ลองอีกครั้ง" }));
    await screen.findByRole("group", { name: "Reagent" });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("บัญชีที่ไม่มีหอ → บอกให้ติดต่อผู้ดูแล ไม่เรียก API", () => {
    renderAs(session("ward", []));
    expect(screen.getByText(/ยังไม่ได้ผูกกับหอ/)).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });

  it("มีปุ่มไปบันทึกสถานะใหม่ ของหอที่เลือก", async () => {
    renderAs(session("ward", ["หอทดสอบ A"]));
    await screen.findByRole("group", { name: "Reagent" });
    expect(screen.getByRole("link", { name: "บันทึกสถานะใหม่" }).getAttribute("href")).toContain("/dashboard/record?ward=");
  });
});

describe("ข้อความหลังบันทึก", () => {
  it("แสดง 'บันทึกแล้ว' ที่ฝากไว้ครั้งเดียว แล้วลบทิ้ง", async () => {
    sessionStorage.setItem("bgt_flash", "บันทึกแล้ว");
    renderAs(session("ward", ["หอทดสอบ A"]));
    expect((await screen.findByRole("status", { name: "" })).textContent).toContain("บันทึกแล้ว");
    expect(sessionStorage.getItem("bgt_flash")).toBeNull();
  });
});
