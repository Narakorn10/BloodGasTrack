import { describe, expect, it } from "vitest";
import { TEMP_PASSWORD_ALPHABET, TEMP_PASSWORD_LENGTH } from "./policy";
import { generateTempPassword } from "./temp-password";

describe("generateTempPassword", () => {
  it("ยาวตามค่ากำหนด ใช้เฉพาะตัวอักษรในชุด", () => {
    for (let i = 0; i < 200; i++) {
      const pw = generateTempPassword();
      expect(pw).toHaveLength(TEMP_PASSWORD_LENGTH);
      for (const ch of pw) expect(TEMP_PASSWORD_ALPHABET).toContain(ch);
    }
  });

  it("1,000 ครั้งไม่ซ้ำกัน", () => {
    const seen = new Set(Array.from({ length: 1000 }, generateTempPassword));
    expect(seen.size).toBe(1000);
  });

  it("ชุดตัวอักษรไม่มีตัวที่สับสน (0 O o 1 l I i) และไม่มีตัวซ้ำ", () => {
    for (const ch of "0Oo1lIi") expect(TEMP_PASSWORD_ALPHABET).not.toContain(ch);
    expect(new Set(TEMP_PASSWORD_ALPHABET).size).toBe(TEMP_PASSWORD_ALPHABET.length);
  });

  it("ใช้ครบทุกตัวในชุด เมื่อสุ่มจำนวนมาก (ไม่เอนเอียงจนบางตัวไม่เคยออก)", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) for (const ch of generateTempPassword()) seen.add(ch);
    expect(seen.size).toBe(TEMP_PASSWORD_ALPHABET.length);
  });
});
