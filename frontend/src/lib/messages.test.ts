import { describe, expect, it } from "vitest";
import { thaiError } from "./messages";

describe("thaiError", () => {
  it.each([
    ["Invalid credentials", "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง"],
    ["User account is inactive", "บัญชีนี้ถูกปิดใช้งาน"],
    ["Too many login attempts, please try again later", "ลองใหม่อีกครั้งใน 15 นาที"],
    ["Password reset required", "บัญชีนี้ต้องตั้งรหัสผ่านใหม่ กรุณาติดต่อผู้ดูแลระบบ"],
    ["NETWORK_ERROR", "เชื่อมต่อไม่ได้ ตรวจสัญญาณอินเทอร์เน็ตแล้วลองอีกครั้ง"],
    ["Unauthorized", "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง"],
    ["Forbidden ward", "ไม่มีสิทธิ์ใช้งานหอนี้"],
    ["Service work is required", "กรุณาระบุงานที่ทำ"],
    ["Invalid reagent percentage", "ค่า Reagent ต้องอยู่ระหว่าง 0–100"],
    ["Invalid washExpiry date", "วันหมดอายุของ Wash ไม่ถูกต้อง"],
  ])("%s → %s", (raw, thai) => expect(thaiError(raw)).toBe(thai));

  it("ข้อความที่ไม่รู้จัก/ว่าง ไม่โชว์ภาษาอังกฤษดิบ ใช้ข้อความกลางแทน", () => {
    expect(thaiError("Internal error")).toBe("เกิดข้อผิดพลาด กรุณาลองอีกครั้ง");
    expect(thaiError(undefined)).toBe("เกิดข้อผิดพลาด กรุณาลองอีกครั้ง");
  });
  it("ข้อความไทยจากเซิร์ฟเวอร์ผ่านตามเดิม", () => expect(thaiError("บันทึกสำเร็จ")).toBe("บันทึกสำเร็จ"));
});
