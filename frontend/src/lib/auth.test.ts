// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DRAFT_PREFIX, getSession, setSession } from "./session";

const post = vi.fn();
vi.mock("./api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import { signIn, signOut } from "./auth";

const USER = { username: "user-test-1", fullName: "ผู้ใช้ทดสอบ 1", role: "ward", company: "", wards: ["หอทดสอบ A"] };

beforeEach(() => {
  post.mockReset();
  localStorage.clear();
});

describe("signIn", () => {
  it("login สำเร็จ → ถามหอที่เข้าถึงได้ด้วย token นั้น แล้วเก็บ session ครบ", async () => {
    post.mockImplementation(async (action: string) =>
      action === "login"
        ? { success: true, sessionToken: "tok-new", user: { username: "user-test-1", fullName: "ผู้ใช้ทดสอบ 1", role: "ward", ward: "หอทดสอบ A", company: "" } }
        : { success: true, wards: ["หอทดสอบ A"] },
    );
    const r = await signIn("user-test-1", "pw-สมมติ");
    expect(r).toEqual({ ok: true, user: USER });
    expect(post).toHaveBeenNthCalledWith(2, "getWards", { sessionToken: "tok-new" });
    expect(getSession()).toEqual({ token: "tok-new", user: USER });
    expect(JSON.stringify({ ...localStorage })).not.toContain("pw-สมมติ");
  });

  it("login ไม่สำเร็จ → ข้อความไทย ไม่เก็บ session", async () => {
    post.mockResolvedValue({ success: false, message: "Invalid credentials" });
    expect(await signIn("a", "b")).toEqual({ ok: false, message: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" });
    expect(getSession()).toBeNull();
  });

  it("ถาม getWards ไม่สำเร็จ → ถือว่าเข้าไม่สำเร็จ ไม่เก็บ session ครึ่งทาง", async () => {
    post.mockImplementation(async (action: string) =>
      action === "login" ? { success: true, sessionToken: "t", user: { username: "u", fullName: "n", role: "ward", ward: "", company: "" } } : { success: false, message: "NETWORK_ERROR" },
    );
    const r = await signIn("u", "p");
    expect(r.ok).toBe(false);
    expect(getSession()).toBeNull();
  });
});

describe("signOut", () => {
  it("เรียก logout ด้วย token แล้วล้าง session และร่างของผู้ใช้นั้น", async () => {
    setSession({ token: "tok-1", user: USER });
    localStorage.setItem(`${DRAFT_PREFIX}user-test-1:หอทดสอบ A`, "{}");
    post.mockResolvedValue({ success: true });
    await signOut();
    expect(post).toHaveBeenCalledWith("logout");
    expect(getSession()).toBeNull();
    expect(localStorage.getItem(`${DRAFT_PREFIX}user-test-1:หอทดสอบ A`)).toBeNull();
  });

  it("แม้ API ล้ม (เน็ตหลุด/ throw) ก็ล้าง session ในเครื่อง", async () => {
    setSession({ token: "tok-1", user: USER });
    post.mockRejectedValue(new Error("boom"));
    await signOut();
    expect(getSession()).toBeNull();
  });
});
