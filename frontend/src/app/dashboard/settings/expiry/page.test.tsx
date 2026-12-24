import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import ExpiryWarnPage from "./page";

vi.mock("@/lib/api", () => ({ api: { post: vi.fn() } }));
let role = "admin";
vi.mock("@/lib/sessionContext", () => ({ useSession: () => ({ user: { role, wards: [] } }) }));

const post = vi.mocked(api.post);
const loaded = { success: true, days: { reagent: 7, wash: 7, qc: 14 }, updatedBy: "", updatedAt: "" };

beforeEach(() => {
  role = "admin";
  post.mockReset();
  post.mockImplementation(async (action: string) => (action === "getExpiryWarnDays" ? loaded : { success: true }));
});

const input = (name: string) => screen.findByRole("spinbutton", { name });

describe("ตั้งค่าเตือนวันหมดอายุ", () => {
  it("แสดงค่าปัจจุบัน แก้ QC แล้วบันทึกส่งค่าครบ 3 ตัว", async () => {
    render(<ExpiryWarnPage />);
    const qc = (await input("QC")) as HTMLInputElement;
    expect(qc.value).toBe("14");
    fireEvent.change(qc, { target: { value: "21" } });
    fireEvent.click(screen.getByRole("button", { name: "บันทึก" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("adminSetExpiryWarnDays", expect.objectContaining({ days: { reagent: 7, wash: 7, qc: 21 } })));
    expect(await screen.findByText("บันทึกแล้ว")).toBeTruthy();
  });

  it("ค่าว่างหรือเกินช่วง ไม่ส่ง และบอกเหตุผล", async () => {
    render(<ExpiryWarnPage />);
    const qc = await input("QC");
    for (const value of ["", "0", "91"]) {
      fireEvent.change(qc, { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "บันทึก" }));
      expect(screen.getByRole("alert").textContent).toContain("1–90");
    }
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("โหลดไม่ได้ = บอกข้อผิดพลาด ไม่แสดงฟอร์ม", async () => {
    post.mockResolvedValue({ success: false, message: "Internal error" });
    render(<ExpiryWarnPage />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });

  it("ไม่ใช่แอดมินเข้าไม่ได้", () => {
    role = "ward";
    render(<ExpiryWarnPage />);
    expect(screen.getByRole("alert").textContent).toContain("เฉพาะผู้ดูแลระบบ");
    expect(post).not.toHaveBeenCalled();
  });
});
