import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.fn();
vi.mock("axios", () => ({ default: { post: (...a: unknown[]) => post(...a) } }));

// ค่าทดสอบสมมติทั้งหมด
const SAVED_USER = { username: "nurse1", fullName: "พยาบาลสมมติ", role: "ward", ward: "ICU", company: "", sessionToken: "tok-saved" };
let store: Map<string, string>;
let assign: ReturnType<typeof vi.fn>;
let pathname: string;

function installBrowser() {
  store = new Map<string, string>();
  assign = vi.fn();
  pathname = "/dashboard";
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal("window", { location: { assign, get pathname() { return pathname; } } });
}

// โหลดโมดูลใหม่ทุกครั้ง เพราะ api.ts อ่านค่า env ตอนโหลด
async function load(env: Record<string, string | undefined>) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [k, v] of Object.entries(env)) if (v !== undefined) vi.stubEnv(k, v);
  return import("./api");
}

const sentBody = () => JSON.parse(post.mock.calls[0][1] as string) as Record<string, unknown>;
const sentUrl = () => post.mock.calls[0][0] as string;

beforeEach(() => {
  post.mockReset();
  post.mockResolvedValue({ data: { success: true } });
  installBrowser();
  store.set("user", JSON.stringify(SAVED_USER));
  store.set("cred", "รหัสเก่าที่ค้างอยู่-สมมติ");
  store.set("sessionToken", "tok-saved");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("NEXT_PUBLIC_BACKEND=neon", () => {
  const env = { NEXT_PUBLIC_BACKEND: "neon", NEXT_PUBLIC_GAS_URL: "fake-gas-id" };

  it("ส่งไป /api/rpc และ body ไม่มี password/username (ยกเว้น login) แม้มี cred ค้างอยู่", async () => {
    const { api, isMockMode } = await load(env);
    expect(isMockMode).toBe(false);
    await api.post("getWards");
    expect(sentUrl()).toBe("/api/rpc");
    const body = sentBody();
    expect(body).toMatchObject({ action: "getWards", sessionToken: "tok-saved" });
    expect(body).not.toHaveProperty("password");
    expect(body).not.toHaveProperty("username");
    expect(JSON.stringify(body)).not.toContain("รหัสเก่า");
  });

  it("แม้ผู้เรียกส่ง password/username มาใน payload ก็ไม่ถูกส่งออก (ยกเว้น action login)", async () => {
    const { api } = await load(env);
    await api.post("getLogs", { ward: "ICU", username: "x", password: "y" });
    expect(sentBody()).toMatchObject({ action: "getLogs", ward: "ICU" });
    expect(sentBody()).not.toHaveProperty("password");
    expect(sentBody()).not.toHaveProperty("username");
  });

  it("action login ส่ง username + password ตามปกติ และไม่ต้องมี sessionToken", async () => {
    const { api } = await load(env);
    store.clear();
    await api.post("login", { username: "nurse1", password: "pw-สมมติ" });
    expect(sentUrl()).toBe("/api/rpc");
    expect(sentBody()).toMatchObject({ action: "login", username: "nurse1", password: "pw-สมมติ" });
  });

  it("โหลดโมดูลแล้ว localStorage.cred ที่ค้างจากเวอร์ชันเดิมถูกลบ (อย่างอื่นไม่ถูกแตะ)", async () => {
    await load(env);
    expect(store.has("cred")).toBe(false);
    expect(store.get("sessionToken")).toBe("tok-saved");
    expect(store.has("user")).toBe(true);
  });

  it("ได้ Unauthorized -> ล้าง session ทั้งหมดแล้วไปหน้า /login (ไม่ล็อกอินซ้ำเอง)", async () => {
    post.mockResolvedValue({ data: { success: false, message: "Unauthorized" } });
    const { api } = await load(env);
    const res = await api.post("getWards");
    expect(res).toEqual({ success: false, message: "Unauthorized" });
    expect(store.has("user")).toBe(false);
    expect(store.has("sessionToken")).toBe(false);
    expect(store.has("cred")).toBe(false);
    expect(assign).toHaveBeenCalledWith("/login");
    expect(post).toHaveBeenCalledTimes(1); // ไม่ส่งซ้ำด้วยรหัสที่เก็บไว้
  });

  it("อยู่หน้า /login อยู่แล้วไม่สั่งเปลี่ยนหน้าซ้ำ; ข้อผิดพลาดอื่นไม่ล้าง session", async () => {
    pathname = "/login";
    post.mockResolvedValue({ data: { success: false, message: "Unauthorized" } });
    const { api } = await load(env);
    await api.post("getWards");
    expect(assign).not.toHaveBeenCalled();

    installBrowser();
    store.set("user", JSON.stringify(SAVED_USER));
    post.mockResolvedValue({ data: { success: false, message: "Forbidden ward" } });
    await api.post("getLastRecord", { ward: "X" });
    expect(store.has("user")).toBe(true);
    expect(assign).not.toHaveBeenCalled();
  });

  it("เครือข่ายล้ม -> success:false ข้อความเดิม", async () => {
    post.mockRejectedValue(new Error("boom"));
    const { api } = await load(env);
    expect(await api.post("getWards")).toEqual({ success: false, message: "การเชื่อมต่อหลังบ้านผิดพลาด" });
  });
});

describe("ไม่ตั้ง NEXT_PUBLIC_BACKEND (= gas) ทำงานเหมือนเดิมทุกอย่าง", () => {
  const env = { NEXT_PUBLIC_GAS_URL: "fake-gas-id" };

  it("เรียก Apps Script พร้อม username/password จาก cred เหมือนเดิม และไม่ลบ cred", async () => {
    const { api, isMockMode } = await load(env);
    expect(isMockMode).toBe(false);
    expect(store.get("cred")).toBe("รหัสเก่าที่ค้างอยู่-สมมติ");
    await api.post("getWards");
    expect(sentUrl()).toBe("https://script.google.com/macros/s/fake-gas-id/exec");
    expect(sentBody()).toMatchObject({ action: "getWards", username: "nurse1", password: "รหัสเก่าที่ค้างอยู่-สมมติ", sessionToken: "tok-saved" });
    expect(post.mock.calls[0][2]).toMatchObject({ headers: { "Content-Type": "text/plain;charset=utf-8" } });
  });

  it("Unauthorized จาก Apps Script ไม่ล้าง session และไม่เปลี่ยนหน้าเอง (หน้าเว็บจัดการเอง เหมือนเดิม)", async () => {
    post.mockResolvedValue({ data: { success: false, message: "Unauthorized" } });
    const { api } = await load(env);
    await api.post("getWards");
    expect(store.has("user")).toBe(true);
    expect(store.has("cred")).toBe(true);
    expect(assign).not.toHaveBeenCalled();
  });

  it("ค่า BACKEND ที่ไม่รู้จัก = gas และไม่ตั้ง GAS_URL = โหมด mock (ไม่เรียกเครือข่าย)", async () => {
    const odd = await load({ NEXT_PUBLIC_BACKEND: "whatever", NEXT_PUBLIC_GAS_URL: "fake-gas-id" });
    await odd.api.post("getWards");
    expect(sentUrl()).toContain("script.google.com");

    post.mockClear();
    const mock = await load({});
    expect(mock.isMockMode).toBe(true);
    await mock.api.post("getWards");
    expect(post).not.toHaveBeenCalled();
  });
});
