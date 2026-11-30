import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { draftFromLastRecord, saveDraftLocally, setDraftField } from "@/lib/draft";
import { setSession, type Session } from "@/lib/session";
import { SessionContext } from "@/lib/sessionContext";

const replace = vi.fn();
let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: replace }),
  useSearchParams: () => new URLSearchParams(search),
}));
const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import RecordPage from "./page";

const last = {
  timestamp: "2026-11-01T03:00:00.000Z", ward: "หอทดสอบ B", worker: "ผู้ใช้ทดสอบ 1",
  reagent: 80, reagentExpiry: "2099-01-31", reagentLot: "L1", wash: 60, washExpiry: "2099-01-31", washLot: "L2",
  qc: 40, qcExpiry: "2099-01-31", qcLot: "L3", comment: "", deprotein: false, condition: false, waste: "ไม่ได้ทิ้ง Waste",
};
const session = (role: string, wards: string[]): Session => ({ token: "t", user: { username: "user-test-1", fullName: "ผู้ใช้ทดสอบ", role, company: "", wards } });
const renderAs = (s: Session) => {
  setSession(s);
  return render(
    <SessionContext.Provider value={s}>
      <RecordPage />
    </SessionContext.Provider>,
  );
};

beforeEach(() => {
  replace.mockReset();
  post.mockReset();
  search = "";
  localStorage.clear();
  post.mockResolvedValue({ success: true, record: last });
});

describe("หน้าบันทึก", () => {
  it("โหลดค่าล่าสุดของหอจาก ?ward= แล้วเปิดฟอร์มพร้อมค่าเดิม", async () => {
    search = "ward=" + encodeURIComponent("หอทดสอบ B");
    renderAs(session("admin", ["หอทดสอบ A", "หอทดสอบ B"]));
    expect(((await screen.findByLabelText("Reagent เหลือ (%)")) as HTMLInputElement).value).toBe("80");
    expect(post).toHaveBeenCalledWith("getLastRecord", { ward: "หอทดสอบ B" });
  });

  it("มีร่างค้างในเครื่องของผู้ใช้นี้ → กู้มาให้", async () => {
    const s = session("ward", ["หอทดสอบ B"]);
    setSession(s);
    saveDraftLocally(setDraftField(draftFromLastRecord("หอทดสอบ B", last), "reagent", "55"));
    search = "ward=" + encodeURIComponent("หอทดสอบ B");
    renderAs(s);
    expect(((await screen.findByLabelText("Reagent เหลือ (%)")) as HTMLInputElement).value).toBe("55");
    expect(screen.getByText(/ร่างที่ยังไม่ได้บันทึก/)).toBeTruthy();
  });

  it("ward ที่ขอไม่อยู่ในสิทธิ์ → ใช้หอแรกที่มีสิทธิ์ (ไม่เรียกหอแปลก)", async () => {
    search = "ward=" + encodeURIComponent("หออื่น");
    renderAs(session("ward", ["หอทดสอบ B"]));
    await screen.findByLabelText("Reagent เหลือ (%)");
    expect(post).toHaveBeenCalledWith("getLastRecord", { ward: "หอทดสอบ B" });
  });

  it("technician ถูกส่งไปหน้ารายงานช่าง", () => {
    renderAs(session("technician", ["หอทดสอบ B"]));
    expect(replace).toHaveBeenCalledWith("/dashboard/service");
    expect(post).not.toHaveBeenCalled();
  });

  it("โหลดไม่สำเร็จ → ข้อความไทย + ลองอีกครั้ง", async () => {
    post.mockResolvedValueOnce({ success: false, message: "NETWORK_ERROR" });
    renderAs(session("ward", ["หอทดสอบ B"]));
    expect((await screen.findByRole("alert")).textContent).toContain("เชื่อมต่อไม่ได้");
    await userEvent.setup().click(screen.getByRole("button", { name: "ลองอีกครั้ง" }));
    await screen.findByLabelText("Reagent เหลือ (%)");
  });
});
