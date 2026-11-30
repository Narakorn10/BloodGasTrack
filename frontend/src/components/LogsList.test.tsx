import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditLogEntry } from "@/lib/types";

const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import { LogsList } from "./LogsList";

const WARD = "หอทดสอบ A";
const log = (id: string, over: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id, timestamp: "2026-11-30T03:00:00.000Z", ward: WARD, worker: "ผู้ใช้ทดสอบ 1",
  reagent: 75, reagentExpiry: "2099-01-31", reagentLot: "L1", wash: 60, washExpiry: "2099-01-31", washLot: "L2",
  qc: 40, qcExpiry: "2099-01-31", qcLot: "L3", comment: "", deprotein: false, condition: false, waste: "ไม่ได้ทิ้ง Waste",
  actor: { username: "user-test-1", name: "ผู้ใช้ทดสอบ 1" }, eventTypes: ["status_update"],
  changes: [{ field: "reagent", before: 80, after: 75 }], isLegacy: false, schemaVersion: 2, ...over,
});
const page = (logs: AuditLogEntry[], nextCursor: string | null = null) => ({ success: true, logs, nextCursor, hasMore: nextCursor !== null });

beforeEach(() => {
  post.mockReset();
  post.mockResolvedValue(page([log("a")]));
});

describe("LogsList", () => {
  it("แสดงเวลาไทย ผู้บันทึก ชนิดเหตุการณ์ และสรุปสิ่งที่เปลี่ยน", async () => {
    render(<LogsList ward={WARD} />);
    const item = await screen.findByRole("listitem");
    expect(within(item).getByText(/30 พ\.ย\. 2569 10:00/)).toBeTruthy();
    expect(within(item).getByText("ผู้ใช้ทดสอบ 1")).toBeTruthy();
    expect(within(item).getByText("อัปเดตสถานะ")).toBeTruthy();
    expect(within(item).getByText("Reagent (%)")).toBeTruthy();
    expect(within(item).getByText("80")).toBeTruthy();
    expect(within(item).getByText("75")).toBeTruthy();
  });

  it("เรียงตามที่เซิร์ฟเวอร์ส่ง (ใหม่ → เก่า) และขอหน้าแรก 20 รายการ", async () => {
    post.mockResolvedValue(page([log("new", { comment: "ใหม่", eventTypes: ["comment"], changes: [{ field: "comment", before: "", after: "ใหม่" }] }), log("old")]));
    render(<LogsList ward={WARD} />);
    const items = await screen.findAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("หมายเหตุ");
    expect(post).toHaveBeenCalledWith("getLogs", expect.objectContaining({ ward: WARD, limit: 20 }));
  });

  it("สรุปการเปลี่ยนเกิน 3 รายการ ย่อเป็น 'และอีก n รายการ'", async () => {
    const changes = ["reagent", "wash", "qc", "reagentLot", "washLot"].map((field) => ({ field, before: "1", after: "2" }));
    post.mockResolvedValue(page([log("a", { changes })]));
    render(<LogsList ward={WARD} />);
    expect(await screen.findByText("และอีก 2 รายการ")).toBeTruthy();
  });

  it("ไม่มีรายการ → ข้อความว่าง (ไม่ใช่หน้าขาว)", async () => {
    post.mockResolvedValue(page([]));
    render(<LogsList ward={WARD} />);
    expect(await screen.findByText("ยังไม่มีประวัติ")).toBeTruthy();
  });

  it("ตัวกรอง: ช่วงวัน ชนิดเหตุการณ์ มีหมายเหตุ ค้นคำ ส่งไปให้ API", async () => {
    const u = userEvent.setup();
    render(<LogsList ward={WARD} />);
    await screen.findByRole("listitem");
    await u.click(screen.getByText("ตัวกรอง"));
    await u.type(screen.getByLabelText("ตั้งแต่วันที่"), "2026-11-01");
    await u.type(screen.getByLabelText("ถึงวันที่"), "2026-11-30");
    await u.click(screen.getByRole("button", { name: "เปลี่ยนแพ็ก" }));
    await u.click(screen.getByLabelText("เฉพาะรายการที่มีหมายเหตุ"));
    await u.type(screen.getByLabelText("ค้นหา"), "LOT-9");
    await u.click(screen.getByRole("button", { name: "ใช้ตัวกรอง" }));
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith("getLogs", {
        ward: WARD, limit: 20, dateFrom: "2026-11-01", dateTo: "2026-11-30", eventTypes: ["pack_change"], onlyWithComment: true, query: "LOT-9",
      }),
    );
  });

  it("กรองแล้วไม่พบ → ข้อความต่างจากกรณียังไม่มีประวัติ", async () => {
    const u = userEvent.setup();
    render(<LogsList ward={WARD} />);
    await screen.findByRole("listitem");
    post.mockResolvedValue(page([]));
    await u.click(screen.getByText("ตัวกรอง"));
    await u.type(screen.getByLabelText("ค้นหา"), "ไม่มีจริง");
    await u.click(screen.getByRole("button", { name: "ใช้ตัวกรอง" }));
    expect(await screen.findByText("ไม่พบรายการที่ตรงกับตัวกรอง")).toBeTruthy();
  });

  it("'โหลดเพิ่ม' ใช้ nextCursor ต่อท้ายรายการ ไม่ซ้ำไม่ข้าม และหายไปเมื่อหมด", async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce(page([log("1")], "cur-1")).mockResolvedValueOnce(page([log("2", { worker: "คนที่สอง", actor: { username: "x", name: "คนที่สอง" } })], null));
    render(<LogsList ward={WARD} />);
    await screen.findByRole("listitem");
    await u.click(screen.getByRole("button", { name: "โหลดเพิ่ม" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    expect(post).toHaveBeenLastCalledWith("getLogs", expect.objectContaining({ cursor: "cur-1" }));
    expect(screen.queryByRole("button", { name: "โหลดเพิ่ม" })).toBeNull();
  });

  it("โหลดไม่สำเร็จ → ข้อความไทย + ลองอีกครั้ง", async () => {
    const u = userEvent.setup();
    post.mockResolvedValueOnce({ success: false, message: "NETWORK_ERROR" });
    render(<LogsList ward={WARD} />);
    expect((await screen.findByRole("alert")).textContent).toContain("เชื่อมต่อไม่ได้");
    await u.click(screen.getByRole("button", { name: "ลองอีกครั้ง" }));
    await screen.findByRole("listitem");
  });

  it("เปลี่ยนหอ → เริ่มรายการใหม่ของหอนั้น", async () => {
    const { rerender } = render(<LogsList ward={WARD} />);
    await screen.findByRole("listitem");
    post.mockResolvedValue(page([]));
    rerender(<LogsList ward="หอทดสอบ B" />);
    expect(await screen.findByText("ยังไม่มีประวัติ")).toBeTruthy();
    expect(post).toHaveBeenLastCalledWith("getLogs", expect.objectContaining({ ward: "หอทดสอบ B" }));
  });
});
