import { describe, expect, it } from "vitest";
import { assertWardAccess, isAdmin, isTechnician } from "./access";
import type { SessionUser } from "./auth";

const user = (over: Partial<SessionUser>): SessionUser => ({
  id: 1, username: "u", fullName: "ผู้ใช้ทดสอบ", role: "ward", ward: "WardA", company: "", ...over,
});

describe("assertWardAccess (กฎเดียวกับ Code.js:185-203)", () => {
  it("หอว่างหรือมีแต่ช่องว่าง -> Ward is required (แม้เป็น admin)", () => {
    expect(() => assertWardAccess(user({ role: "admin" }), "")).toThrow("Ward is required");
    expect(() => assertWardAccess(user({}), "   ")).toThrow("Ward is required");
    expect(() => assertWardAccess(user({}), undefined)).toThrow("Ward is required");
  });
  it("admin ขอหอไหนก็ได้ ได้ชื่อที่ตัดช่องว่างแล้ว", () => {
    expect(assertWardAccess(user({ role: "admin", ward: "" }), "  ICU ")).toBe("ICU");
  });
  it("ward ขอหอตัวเองได้ ไม่สนตัวพิมพ์/ช่องว่าง และได้ชื่อหอที่ลงทะเบียนไว้", () => {
    expect(assertWardAccess(user({ ward: "Ward A" }), " ward a ")).toBe("Ward A");
  });
  it("หอคนละหอ หรือผู้ใช้ไม่มีหอ -> Forbidden ward", () => {
    expect(() => assertWardAccess(user({ ward: "WardA" }), "WardB")).toThrow("Forbidden ward");
    expect(() => assertWardAccess(user({ ward: "" }), "WardA")).toThrow("Forbidden ward");
  });
  it("role เทียบแบบไม่สนตัวพิมพ์", () => {
    expect(isAdmin(user({ role: "admin" }))).toBe(true);
    expect(isAdmin(user({ role: "ward" }))).toBe(false);
    expect(isTechnician(user({ role: "technician" }))).toBe(true);
    expect(isTechnician(user({ role: "admin" }))).toBe(false);
  });
});
