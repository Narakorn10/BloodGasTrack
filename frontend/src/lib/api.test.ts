// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DRAFT_PREFIX, getSession, setSession } from "./session";

const post = vi.fn();
vi.mock("axios", () => ({ default: { post: (...a: unknown[]) => post(...a) } }));

// ค่าทดสอบสมมติทั้งหมด
const USER = { username: "user-test-1", fullName: "ผู้ใช้ทดสอบ 1", role: "ward", company: "", wards: ["หอทดสอบ A"] };
const assign = vi.fn();

// โหลดโมดูลใหม่ทุกครั้ง เพราะ api.ts อ่านค่า env ตอนโหลด
async function load(env: Record<string, string> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return import("./api");
}
const body = () => post.mock.calls[0][1] as Record<string, unknown>;

beforeEach(() => {
  post.mockReset();
  post.mockResolvedValue({ data: { success: true } });
  assign.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  setSession({ token: "tok-saved", user: USER });
  // jsdom ไม่ให้เปลี่ยนหน้าจริง: แทน location ด้วยตัวจำลองที่มี assign
  vi.stubGlobal("location", { assign, pathname: "/dashboard", search: "?ward=A" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("api.post", () => {
  it("ทุก action ไป /api/rpc พร้อม sessionToken จาก session", async () => {
    const { api, isMockMode } = await load();
    expect(isMockMode).toBe(false);
    for (const action of ["getWards", "getLastRecord", "getWardDataBatch", "getLogs", "saveRecord", "saveServiceReport", "logout"]) {
      post.mockClear();
      await api.post(action, { ward: "หอทดสอบ A" });
      expect(post.mock.calls[0][0]).toBe("/api/rpc");
      expect(body()).toMatchObject({ action, sessionToken: "tok-saved", ward: "หอทดสอบ A" });
    }
  });

  it("ไม่ส่ง password ออกไปเลย ยกเว้น action login (แม้ผู้เรียกใส่มาใน payload)", async () => {
    const { api } = await load();
    await api.post("getLogs", { ward: "หอทดสอบ A", password: "y" });
    expect(body()).not.toHaveProperty("password");
  });

  it("adminCreateUser ส่ง username ไปใน body จริง (และไม่มี password)", async () => {
    const { api } = await load();
    await api.post("adminCreateUser", { username: "user-test-2", fullName: "ผู้ใช้ทดสอบ 2", role: "ward", wards: ["หอทดสอบ A"], requestId: "r1" });
    expect(body()).toEqual({
      action: "adminCreateUser",
      sessionToken: "tok-saved",
      username: "user-test-2",
      fullName: "ผู้ใช้ทดสอบ 2",
      role: "ward",
      wards: ["หอทดสอบ A"],
      requestId: "r1",
    });
    expect(body()).not.toHaveProperty("password");
  });

  it("login ส่ง username + password และไม่ส่ง sessionToken", async () => {
    const { api } = await load();
    await api.post("login", { username: "user-test-1", password: "pw-สมมติ" });
    expect(body()).toEqual({ action: "login", username: "user-test-1", password: "pw-สมมติ" });
  });

  it("ไม่มีรหัสผ่านค้างในเบราว์เซอร์หลังเรียกใด ๆ", async () => {
    const { api } = await load();
    await api.post("login", { username: "user-test-1", password: "pw-สมมติ" });
    expect(JSON.stringify({ ...localStorage })).not.toContain("pw-สมมติ");
  });

  it("Unauthorized (ไม่ใช่ login) → ลบ session แต่เก็บร่างไว้ แล้วไป /login พร้อมจำหน้าที่จะกลับมา", async () => {
    localStorage.setItem(`${DRAFT_PREFIX}user-test-1:หอทดสอบ A`, "{}");
    post.mockResolvedValue({ data: { success: false, message: "Unauthorized" } });
    const { api } = await load();
    const res = await api.post("getWards");
    expect(res).toEqual({ success: false, message: "Unauthorized" });
    expect(getSession()).toBeNull();
    expect(localStorage.getItem(`${DRAFT_PREFIX}user-test-1:หอทดสอบ A`)).not.toBeNull();
    expect(sessionStorage.getItem("bgt_return_to")).toBe("/dashboard?ward=A");
    expect(assign).toHaveBeenCalledWith("/login");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("logout ที่ได้ Unauthorized ไม่ต้องเด้งหน้า (ผู้เรียกจัดการเอง)", async () => {
    post.mockResolvedValue({ data: { success: false, message: "Unauthorized" } });
    const { api } = await load();
    await api.post("logout");
    expect(assign).not.toHaveBeenCalled();
  });

  it("อยู่หน้า /login อยู่แล้วไม่สั่งเปลี่ยนหน้าซ้ำ; ข้อผิดพลาดอื่นไม่ล้าง session", async () => {
    vi.stubGlobal("location", { assign, pathname: "/login", search: "" });
    post.mockResolvedValue({ data: { success: false, message: "Unauthorized" } });
    const { api } = await load();
    await api.post("getWards");
    expect(assign).not.toHaveBeenCalled();

    setSession({ token: "tok-saved", user: USER });
    post.mockResolvedValue({ data: { success: false, message: "Forbidden ward" } });
    await api.post("getLastRecord", { ward: "X" });
    expect(getSession()).not.toBeNull();
  });

  it("เครือข่ายล้ม → success:false พร้อมรหัส network", async () => {
    post.mockRejectedValue(new Error("boom"));
    const { api } = await load();
    expect(await api.post("getWards")).toEqual({ success: false, message: "NETWORK_ERROR" });
  });
});

describe("โหมด mock", () => {
  it("ไม่เปิดเองเมื่อไม่ตั้ง NEXT_PUBLIC_MOCK (แม้มีค่าเก่า NEXT_PUBLIC_FORCE_MOCK / NEXT_PUBLIC_GAS_URL)", async () => {
    const { api, isMockMode } = await load({ NEXT_PUBLIC_FORCE_MOCK: "true", NEXT_PUBLIC_GAS_URL: "x" });
    expect(isMockMode).toBe(false);
    await api.post("getWards");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("NEXT_PUBLIC_MOCK=1 เท่านั้นที่เปิด และไม่เรียกเครือข่าย", async () => {
    const { api, isMockMode } = await load({ NEXT_PUBLIC_MOCK: "1" });
    expect(isMockMode).toBe(true);
    const res = await api.post("getWards");
    expect(res.success).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });
});
