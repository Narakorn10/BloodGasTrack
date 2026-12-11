import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import { MaintenanceCard } from "./MaintenanceCard";

beforeEach(() => post.mockReset());

describe("MaintenanceCard", () => {
  it("แสดงหอที่ต้องทำวันนี้พร้อมสถานะ", async () => {
    post.mockResolvedValue({ success: true, today: "2026-12-09", days: [{ date: "2026-12-09", weekday: 3, wards: [{ ward: "หอทดสอบ A", status: "due" }] }] });
    render(<MaintenanceCard />);
    expect((await screen.findAllByText("หอทดสอบ A")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("ต้องทำวันนี้").length).toBeGreaterThan(0);
  });

  it("วันนี้ไม่มีนัด แต่วันอื่นในสัปดาห์มี", async () => {
    post.mockResolvedValue({ success: true, today: "2026-12-09", days: [{ date: "2026-12-11", weekday: 5, wards: [{ ward: "หอทดสอบ A", status: "upcoming" }] }] });
    render(<MaintenanceCard />);
    expect(await screen.findByText("วันนี้ไม่มีนัดบำรุงรักษา")).toBeTruthy();
  });

  it.each([{ success: true, today: "2026-12-09", days: [] }, { success: false, message: "Internal error" }])("ไม่มีตารางหรือโหลดไม่ได้ → ไม่แสดงอะไร", async (res) => {
    post.mockResolvedValue(res);
    const { container } = render(<MaintenanceCard />);
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });
});
