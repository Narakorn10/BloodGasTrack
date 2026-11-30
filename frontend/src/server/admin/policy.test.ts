import { describe, expect, it } from "vitest";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH, USERNAME_PATTERN } from "./policy";

describe("policy (ค่ากำหนดที่เจ้าของแก้ได้)", () => {
  it("ความยาวรหัสผ่านสมเหตุผล: ขั้นต่ำเป็นจำนวนเต็มบวกและไม่เกินสูงสุด", () => {
    expect(Number.isInteger(PASSWORD_MIN_LENGTH)).toBe(true);
    expect(PASSWORD_MIN_LENGTH).toBeGreaterThan(0);
    expect(PASSWORD_MIN_LENGTH).toBeLessThanOrEqual(PASSWORD_MAX_LENGTH);
  });

  it("รูปแบบชื่อผู้ใช้ใหม่: a-z 0-9 . _ - เท่านั้น และไม่มีตัวพิมพ์ใหญ่/ช่องว่าง/ภาษาไทย", () => {
    for (const ok of ["admin", "nurse.1", "tech_a-2", "0"]) expect(USERNAME_PATTERN.test(ok), ok).toBe(true);
    for (const bad of ["Admin", "a b", "ครู", "a@b", "a/b", "", "a\n"]) expect(USERNAME_PATTERN.test(bad), JSON.stringify(bad)).toBe(false);
    expect(USERNAME_MIN_LENGTH).toBeLessThanOrEqual(USERNAME_MAX_LENGTH);
  });
});
