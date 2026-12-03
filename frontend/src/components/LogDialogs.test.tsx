import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditLogEntry } from "@/lib/types";

const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
const download = vi.fn();
vi.mock("@/lib/logExport", async (orig) => ({ ...(await orig<typeof import("@/lib/logExport")>()), downloadCsv: (...a: unknown[]) => download(...a) }));
import { LogsList } from "./LogsList";

const WARD = "หอทดสอบ A";
const log = (id: string, over: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id, timestamp: "2026-11-30T03:00:00.000Z", ward: WARD, worker: "ผู้ใช้ทดสอบ 1",
  reagent: 75, reagentExpiry: "2099-01-31", reagentLot: "L1", wash: 60, washExpiry: "2099-01-31", washLot: "L2",
  qc: 40, qcExpiry: "2099-01-31", qcLot: "L3", comment: "", deprotein: false, condition: false, waste: "ไม่ได้ทิ้ง Waste",
  actor: { username: "u1", name: "ผู้ใช้ทดสอบ 1" }, eventTypes: ["status_update"],
  changes: [1, 2, 3, 4, 5].map((n) => ({ field: "reagent", before: n, after: n + 1 })), isLegacy: false, schemaVersion: 2, ...over,
});
const page = (logs: AuditLogEntry[], nextCursor: string | null = null) => ({ success: true, logs, nextCursor, hasMore: nextCursor !== null });

beforeEach(() => {
  post.mockReset();
  download.mockReset();
  post.mockResolvedValue(page([log("a")]));
});

describe("ป็อปอัปดูรายละเอียด", () => {
  it("เปิดแล้วเห็นการเปลี่ยนแปลงครบทุกรายการ (รายการมีสรุปแค่ 3) และปิดด้วย Esc", async () => {
    const user = userEvent.setup();
    render(<LogsList ward={WARD} />);
    await user.click(await screen.findByRole("button", { name: /ดูรายละเอียด/ }));
    const dlg = screen.getByRole("dialog");
    expect(dlg.querySelectorAll("section[aria-label='สิ่งที่เปลี่ยน'] li")).toHaveLength(5);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("ป็อปอัปส่งออก", () => {
  it("ดึงทุกหน้าด้วย limit 50 แล้วดาวน์โหลด CSV หนึ่งไฟล์", async () => {
    post.mockResolvedValueOnce(page([log("a")])); // รายการหน้าจอ
    post.mockResolvedValueOnce(page([log("a"), log("b")], "c1"));
    post.mockResolvedValueOnce(page([log("c")]));
    const user = userEvent.setup();
    render(<LogsList ward={WARD} />);
    await user.click(await screen.findByRole("button", { name: /ส่งออกประวัติ/ }));
    await user.click(screen.getByRole("button", { name: "ส่งออก" }));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[1][1]).toMatchObject({ ward: WARD, limit: 50 });
    expect(post.mock.calls[2][1]).toMatchObject({ cursor: "c1" });
    expect(download.mock.calls[0][0].split("\r\n").filter(Boolean)).toHaveLength(1 + 3);
    expect(await screen.findByRole("status")).toBeTruthy();
  });

  it("เซิร์ฟเวอร์ผิดพลาด: แจ้งข้อผิดพลาด ไม่ดาวน์โหลด", async () => {
    post.mockResolvedValueOnce(page([log("a")]));
    post.mockResolvedValueOnce({ success: false, message: "x" });
    const user = userEvent.setup();
    render(<LogsList ward={WARD} />);
    await user.click(await screen.findByRole("button", { name: /ส่งออกประวัติ/ }));
    await user.click(screen.getByRole("button", { name: "ส่งออก" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(download).not.toHaveBeenCalled();
  });
});
