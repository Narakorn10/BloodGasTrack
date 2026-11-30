import { describe, expect, it } from "vitest";
import { assertWardAccess, isAdmin, isTechnician } from "./access";
import type { SessionUser } from "./auth";

const user = (over: Partial<SessionUser>): SessionUser => {
  const base = { id: 1, username: "u", fullName: "ผู้ใช้ทดสอบ", role: "ward" as const, ward: "WardA", company: "", mustChangePassword: false, ...over };
  return { ...base, wards: over.wards ?? (base.ward ? [base.ward] : []) };
};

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

describe("assertWardAccess: ช่างดูแลหลายหอ (งาน 2.4)", () => {
  const tech = (wards: string[], ward = "") => user({ role: "technician", ward, wards });
  it("ช่างเข้าได้ทุกหอที่ผูกไว้ (ไม่สนตัวพิมพ์/ช่องว่าง) และได้ชื่อหอที่ลงทะเบียนไว้", () => {
    const t = tech(["Ward A", "WardB"]);
    expect(assertWardAccess(t, " ward a ")).toBe("Ward A");
    expect(assertWardAccess(t, "WARDB")).toBe("WardB");
  });
  it("หอที่ไม่ได้ผูก -> Forbidden ward; ไม่ผูกหอเลย -> Forbidden ward ทุกหอ", () => {
    expect(() => assertWardAccess(tech(["WardA", "WardB"]), "WardC")).toThrow("Forbidden ward");
    expect(() => assertWardAccess(tech([]), "WardA")).toThrow("Forbidden ward");
  });
  it("ช่างใช้รายการ wards อย่างเดียว ไม่ใช้ช่อง ward (users.ward_id)", () => {
    expect(() => assertWardAccess(tech([], "WardA"), "WardA")).toThrow("Forbidden ward");
  });
  it("หอว่าง -> Ward is required", () => {
    expect(() => assertWardAccess(tech(["WardA"]), "  ")).toThrow("Ward is required");
  });
  it("ผู้ใช้ role ward ใช้หอเดียวของตัวเองเหมือนเดิม", () => {
    expect(assertWardAccess(user({ wards: ["WardA"] }), "wardA")).toBe("WardA");
    expect(() => assertWardAccess(user({ wards: ["WardA"] }), "WardB")).toThrow("Forbidden ward");
  });
});
