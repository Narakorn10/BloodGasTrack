import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/session";
import { SessionContext } from "@/lib/sessionContext";
import type { AdminUser } from "@/lib/settingsTypes";

const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import UsersPage from "./users/page";

const session = (role: string): Session => ({ token: "t", user: { username: "admin-test", fullName: "แอดมินทดสอบ", role, company: "", wards: [] } });
const U = (o: Partial<AdminUser> & Pick<AdminUser, "id" | "username" | "fullName" | "role">): AdminUser => ({
  ward: "", wards: [], company: "", active: true, passwordStatus: "ok", lastLoginAt: null, ...o,
});
const USERS: AdminUser[] = [
  U({ id: 1, username: "admin-test", fullName: "แอดมินทดสอบ", role: "admin" }),
  U({ id: 2, username: "ward-test-1", fullName: "พยาบาลทดสอบ 1", role: "ward", ward: "หอทดสอบ A", wards: ["หอทดสอบ A"] }),
  U({ id: 3, username: "tech-test-1", fullName: "ช่างทดสอบ 1", role: "technician", wards: ["หอทดสอบ A", "หอทดสอบ B"], company: "บริษัททดสอบ", passwordStatus: "temporary" }),
  U({ id: 4, username: "old-test-1", fullName: "ผู้ใช้เก่าทดสอบ", role: "ward", ward: "หอทดสอบ B", wards: ["หอทดสอบ B"], active: false, passwordStatus: "needs_reset" }),
];
const WARDS = ["หอทดสอบ A", "หอทดสอบ B"].map((name, i) => ({ id: i + 1, name, active: true, wardUserCount: 1, technicianCount: 1, lastRecordAt: null }));
const TEMP = "Kd7mRt3QxWp9";

function server(overrides: Record<string, (body: Record<string, unknown>) => unknown> = {}) {
  post.mockImplementation(async (action: string, body: Record<string, unknown> = {}) => {
    if (overrides[action]) return overrides[action](body);
    if (action === "adminListUsers") return { success: true, users: USERS };
    if (action === "adminListWards") return { success: true, wards: WARDS };
    if (action === "adminCreateUser") return { success: true, userId: 9, temporaryPassword: TEMP };
    if (action === "adminResetPassword") return { success: true, temporaryPassword: TEMP };
    return { success: true };
  });
}
const renderPage = (role = "admin") =>
  render(
    <SessionContext.Provider value={session(role)}>
      <UsersPage />
    </SessionContext.Provider>,
  );
const calls = (action: string) => post.mock.calls.filter((c) => c[0] === action);

beforeEach(() => {
  post.mockReset();
  localStorage.clear();
  sessionStorage.clear();
});

describe("จัดการผู้ใช้: สิทธิ์", () => {
  it("ไม่ใช่แอดมินเปิด URL ตรง → ข้อความ 'เฉพาะผู้ดูแลระบบ' (ไม่ใช่หน้าขาว) และไม่เรียก API", () => {
    server();
    renderPage("ward");
    expect(screen.getByText("เฉพาะผู้ดูแลระบบ")).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
});

describe("จัดการผู้ใช้: รายการ", () => {
  it("แสดงป้ายสถานะเป็นคำ: ใช้งาน / ปิดใช้งาน / รหัสชั่วคราว / ต้องรีเซ็ต", async () => {
    server();
    renderPage();
    const tech = await screen.findByRole("listitem", { name: "ช่างทดสอบ 1" });
    expect(within(tech).getByText("ใช้งาน")).toBeTruthy();
    expect(within(tech).getByText("รหัสชั่วคราว")).toBeTruthy();
    const old = screen.getByRole("listitem", { name: "ผู้ใช้เก่าทดสอบ" });
    expect(within(old).getByText("ปิดใช้งาน")).toBeTruthy();
    expect(within(old).getByText("ต้องรีเซ็ต")).toBeTruthy();
  });

  it("ค้นหาชื่อ และกรอง role", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    await screen.findByRole("listitem", { name: "ช่างทดสอบ 1" });
    await u.type(screen.getByLabelText("ค้นหาชื่อ"), "พยาบาล");
    expect(screen.getAllByRole("listitem").map((l) => l.getAttribute("aria-label"))).toEqual(["พยาบาลทดสอบ 1"]);
    await u.clear(screen.getByLabelText("ค้นหาชื่อ"));
    await u.selectOptions(screen.getByLabelText("บทบาท"), "technician");
    expect(screen.getAllByRole("listitem").map((l) => l.getAttribute("aria-label"))).toEqual(["ช่างทดสอบ 1"]);
    await u.type(screen.getByLabelText("ค้นหาชื่อ"), "ไม่มีคนนี้");
    expect(screen.getByText("ไม่พบผู้ใช้ที่ตรงกับที่ค้นหา")).toBeTruthy();
  });

  it("ปุ่มปิดใช้งานของตัวเองถูกปิด พร้อมคำอธิบาย", async () => {
    server();
    renderPage();
    const me = await screen.findByRole("listitem", { name: "แอดมินทดสอบ" });
    const btn = within(me).getByRole("button", { name: /ปิดใช้งาน/ }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(within(me).getByText(/ปิดใช้งานหรือแก้บทบาทบัญชีของตัวเองไม่ได้/)).toBeTruthy();
    expect((within(screen.getByRole("listitem", { name: "พยาบาลทดสอบ 1" })).getByRole("button", { name: /ปิดใช้งาน/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("จัดการผู้ใช้: ฟอร์ม", () => {
  async function openCreate() {
    server();
    const u = userEvent.setup();
    renderPage();
    await u.click(await screen.findByRole("button", { name: "เพิ่มผู้ใช้" }));
    return u;
  }

  it("role ward → เลือกหอเดียว · technician → checkbox หลายหอ · admin → ไม่มีตัวเลือกหอ", async () => {
    const u = await openCreate();
    expect(screen.getByLabelText("หอ")).toBeTruthy();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    await u.selectOptions(screen.getByLabelText("บทบาท"), "technician");
    expect(screen.queryByLabelText("หอ")).toBeNull();
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    await u.selectOptions(screen.getByLabelText("บทบาท"), "admin");
    expect(screen.queryByLabelText("หอ")).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });

  it("technician ต้องเลือกอย่างน้อย 1 หอ ไม่งั้นไม่ส่ง", async () => {
    const u = await openCreate();
    await u.type(screen.getByLabelText("ชื่อผู้ใช้"), "tech-test-9");
    await u.type(screen.getByLabelText("ชื่อ-นามสกุล"), "ช่างทดสอบ 9");
    await u.selectOptions(screen.getByLabelText("บทบาท"), "technician");
    await u.click(screen.getByRole("button", { name: "เพิ่มผู้ใช้" }));
    expect((await screen.findByRole("alert")).textContent).toBe("ต้องเลือกอย่างน้อย 1 หอ");
    expect(calls("adminCreateUser")).toHaveLength(0);
    await u.click(screen.getByRole("checkbox", { name: "หอทดสอบ B" }));
    await u.click(screen.getByRole("button", { name: "เพิ่มผู้ใช้" }));
    await waitFor(() => expect(calls("adminCreateUser")).toHaveLength(1));
    expect(calls("adminCreateUser")[0][1]).toMatchObject({ username: "tech-test-9", role: "technician", wards: ["หอทดสอบ B"] });
  });

  it("ชื่อผู้ใช้ผิดกฎ (ตัวใหญ่/ช่องว่าง) ไม่ส่ง และบอกกฎใต้ช่อง", async () => {
    const u = await openCreate();
    await u.type(screen.getByLabelText("ชื่อผู้ใช้"), "Bad Name");
    await u.type(screen.getByLabelText("ชื่อ-นามสกุล"), "ทดสอบ");
    await u.selectOptions(screen.getByLabelText("หอ"), "หอทดสอบ A");
    await u.click(screen.getByRole("button", { name: "เพิ่มผู้ใช้" }));
    expect((await screen.findByRole("alert")).textContent).toContain("a–z");
    expect(calls("adminCreateUser")).toHaveLength(0);
  });

  it("แก้ผู้ใช้ของตัวเอง: เปลี่ยนบทบาทไม่ได้ พร้อมคำอธิบาย", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    const me = await screen.findByRole("listitem", { name: "แอดมินทดสอบ" });
    await u.click(within(me).getByRole("button", { name: /แก้ไข/ }));
    expect((screen.getByLabelText("บทบาท") as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText(/แก้บทบาทของบัญชีตัวเองไม่ได้/)).toBeTruthy();
  });
});

describe("จัดการผู้ใช้: รหัสชั่วคราวแสดงครั้งเดียว", () => {
  async function createWard() {
    server();
    const u = userEvent.setup();
    renderPage();
    await u.click(await screen.findByRole("button", { name: "เพิ่มผู้ใช้" }));
    await u.type(screen.getByLabelText("ชื่อผู้ใช้"), "ward-test-9");
    await u.type(screen.getByLabelText("ชื่อ-นามสกุล"), "พยาบาลทดสอบ 9");
    await u.selectOptions(screen.getByLabelText("หอ"), "หอทดสอบ A");
    await u.click(screen.getByRole("button", { name: "เพิ่มผู้ใช้" }));
    return u;
  }

  it("สร้างแล้วเห็นรหัสแบ่ง 4-4-4 + คำเตือน + ปุ่มคัดลอก ปิดแล้วดูซ้ำไม่ได้ และไม่อยู่ใน storage/URL", async () => {
    const u = await createWard();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("รหัสชั่วคราว").textContent).toBe("Kd7m Rt3Q xWp9");
    expect(within(dialog).getByText("แสดงครั้งเดียว ปิดหน้านี้แล้วจะดูอีกไม่ได้")).toBeTruthy();
    expect(JSON.stringify({ ...localStorage, ...sessionStorage }) + window.location.href).not.toContain(TEMP);

    await u.click(within(dialog).getByRole("button", { name: "คัดลอก" }));
    expect(await navigator.clipboard.readText()).toBe(TEMP); // คัดลอกรหัสจริง (ไม่มีช่องว่างที่แบ่งกลุ่ม)
    expect(await within(dialog).findByText("คัดลอกแล้ว")).toBeTruthy();

    await u.click(within(dialog).getByRole("button", { name: "จดรหัสแล้ว ปิด" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.textContent).not.toContain(TEMP);
    expect(document.body.textContent).not.toContain("Kd7m");
    // เปิดรายการ/แถวใหม่ก็ไม่มีทางเรียกดูรหัสเดิม
    expect(screen.queryByRole("button", { name: /ดูรหัส/ })).toBeNull();
  });

  it("รีเซ็ตรหัส: ต้องยืนยันก่อน (บอกผล 'ออกจากระบบทุกเครื่องทันที') แล้วเห็นรหัสครั้งเดียว", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    const row = await screen.findByRole("listitem", { name: "พยาบาลทดสอบ 1" });
    await u.click(within(row).getByRole("button", { name: /รีเซ็ตรหัสผ่าน/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("ผู้ใช้นี้จะออกจากระบบทุกเครื่องทันที")).toBeTruthy();
    expect(calls("adminResetPassword")).toHaveLength(0);
    await u.click(within(sheet).getByRole("button", { name: "รีเซ็ตรหัสผ่าน" }));
    const temp = await screen.findByLabelText("รหัสชั่วคราว");
    expect(temp.textContent).toBe("Kd7m Rt3Q xWp9");
    expect(calls("adminResetPassword")[0][1]).toMatchObject({ userId: 2 });
    await u.click(screen.getByRole("button", { name: "จดรหัสแล้ว ปิด" }));
    expect(document.body.textContent).not.toContain("Kd7m");
  });

  it("requestId ซ้ำ (alreadyDone, ไม่มีรหัส) → บอกว่าแสดงไปแล้ว ให้รีเซ็ตใหม่", async () => {
    server({ adminResetPassword: () => ({ success: true, temporaryPassword: null, alreadyDone: true }) });
    const u = userEvent.setup();
    renderPage();
    const row = await screen.findByRole("listitem", { name: "พยาบาลทดสอบ 1" });
    await u.click(within(row).getByRole("button", { name: /รีเซ็ตรหัสผ่าน/ }));
    await u.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "รีเซ็ตรหัสผ่าน" }));
    expect(await screen.findByText(/ถูกแสดงไปแล้ว ดูซ้ำไม่ได้/)).toBeTruthy();
    expect(screen.queryByLabelText("รหัสชั่วคราว")).toBeNull();
  });
});

describe("จัดการผู้ใช้: ปิดใช้งาน/ข้อผิด/กดซ้ำ", () => {
  it("ปิดใช้งานต้องยืนยันและบอกผล แล้วส่ง adminSetUserActive", async () => {
    server();
    const u = userEvent.setup();
    renderPage();
    const row = await screen.findByRole("listitem", { name: "พยาบาลทดสอบ 1" });
    await u.click(within(row).getByRole("button", { name: /ปิดใช้งาน/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("ผู้ใช้นี้จะออกจากระบบทุกเครื่องทันที")).toBeTruthy();
    await u.click(within(sheet).getByRole("button", { name: "ปิดใช้งาน" }));
    await waitFor(() => expect(calls("adminSetUserActive")).toHaveLength(1));
    expect(calls("adminSetUserActive")[0][1]).toMatchObject({ userId: 2, active: false });
    expect(await screen.findByText("ปิดใช้งานแล้ว")).toBeTruthy();
  });

  it("Cannot remove the last admin → 'ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน'", async () => {
    server({ adminSetUserActive: () => ({ success: false, message: "Cannot remove the last admin" }) });
    const u = userEvent.setup();
    renderPage();
    const row = await screen.findByRole("listitem", { name: "พยาบาลทดสอบ 1" });
    await u.click(within(row).getByRole("button", { name: /ปิดใช้งาน/ }));
    await u.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "ปิดใช้งาน" }));
    expect((await screen.findByRole("alert")).textContent).toBe("ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน");
  });

  it("กดซ้ำระหว่างส่ง → ส่งครั้งเดียว · ล้มเหลวแล้วลองใหม่ → requestId เดิม · เปลี่ยนข้อมูลแล้วส่ง → requestId ใหม่", async () => {
    let release: (v: unknown) => void = () => {};
    let n = 0;
    server({
      adminCreateUser: () => {
        n += 1;
        if (n === 1) return new Promise((r) => (release = r));
        return n === 2 ? { success: false, message: "NETWORK_ERROR" } : { success: true, userId: 9, temporaryPassword: TEMP };
      },
    });
    const u = userEvent.setup();
    renderPage();
    await u.click(await screen.findByRole("button", { name: "เพิ่มผู้ใช้" }));
    await u.type(screen.getByLabelText("ชื่อผู้ใช้"), "ward-test-9");
    await u.type(screen.getByLabelText("ชื่อ-นามสกุล"), "พยาบาลทดสอบ 9");
    await u.selectOptions(screen.getByLabelText("หอ"), "หอทดสอบ A");
    const submit = screen.getByRole("button", { name: "เพิ่มผู้ใช้" });
    await u.click(submit);
    await u.click(submit);
    expect(calls("adminCreateUser")).toHaveLength(1);
    release({ success: false, message: "NETWORK_ERROR" });
    await screen.findByRole("alert");
    await u.click(screen.getByRole("button", { name: "เพิ่มผู้ใช้" }));
    await waitFor(() => expect(calls("adminCreateUser")).toHaveLength(2));
    const [first, second] = calls("adminCreateUser").map((c) => c[1].requestId);
    expect(first).toBe(second);
    await screen.findByRole("button", { name: "เพิ่มผู้ใช้" }); // รอให้คำขอที่ 2 เสร็จ (ปุ่มกลับมากดได้)
    await u.type(screen.getByLabelText("ชื่อ-นามสกุล"), " แก้ไข");
    await u.click(screen.getByRole("button", { name: "เพิ่มผู้ใช้" }));
    await waitFor(() => expect(calls("adminCreateUser")).toHaveLength(3));
    expect(calls("adminCreateUser")[2][1].requestId).not.toBe(first);
  });
});
