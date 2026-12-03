import { describe, expect, it } from "vitest";
import { defaultQuad, isUsableQuad, plausibleGuess } from "./quad";
import type { Quad } from "./homography";

const rect = (x0: number, y0: number, x1: number, y1: number): Quad => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

describe("defaultQuad", () => {
  it("กรอบเริ่มต้นกลางภาพ สัดส่วน 4:3 และใช้ได้เสมอ", () => {
    for (const [w, h] of [[2000, 1500], [1500, 2000], [800, 800]] as const) {
      const q = defaultQuad(w, h);
      expect(isUsableQuad(q, w, h)).toBe(true);
      const cx = (q[0].x + q[2].x) / 2, cy = (q[0].y + q[2].y) / 2;
      expect(cx).toBeCloseTo(w / 2, 5);
      expect(cy).toBeCloseTo(h / 2, 5);
    }
  });
});

describe("isUsableQuad (ใช้ตอนกด 'ใช้กรอบนี้')", () => {
  it("สี่เหลี่ยมปกติผ่าน", () => expect(isUsableQuad(rect(100, 100, 900, 700), 1000, 800)).toBe(true));
  it("มุมไขว้ (ลำดับสลับ) ไม่ผ่าน", () => {
    const q = rect(100, 100, 900, 700);
    expect(isUsableQuad([q[1], q[0], q[2], q[3]], 1000, 800)).toBe(false);
  });
  it("พื้นที่เล็กเกินไป (< 5% ของภาพ) ไม่ผ่าน", () => expect(isUsableQuad(rect(100, 100, 200, 180), 1000, 800)).toBe(false));
  it("ไม่นูน (มุมหนึ่งยุบเข้า) ไม่ผ่าน", () => {
    const q: Quad = [{ x: 100, y: 100 }, { x: 900, y: 100 }, { x: 200, y: 300 }, { x: 100, y: 700 }];
    expect(isUsableQuad(q, 1000, 800)).toBe(false);
  });
  it("ค่า NaN/Infinity ไม่ผ่าน", () => {
    const q = rect(100, 100, 900, 700);
    expect(isUsableQuad([{ x: NaN, y: 0 }, q[1], q[2], q[3]], 1000, 800)).toBe(false);
  });
  it("มุมอยู่นอกภาพมากเกินไปไม่ผ่าน", () => expect(isUsableQuad(rect(-500, 100, 900, 700), 1000, 800)).toBe(false));
});

describe("plausibleGuess (ตรวจสิ่งที่ระบบเดา)", () => {
  it("กรอบที่เดาได้และดูเป็นจอ (สัดส่วนใกล้ 4:3) ผ่าน", () => expect(plausibleGuess(rect(100, 100, 900, 700), 1000, 800)).toBe(true));
  it("แถบแคบยาว (สัดส่วน > 3) ไม่ผ่าน → ให้ใช้กรอบเริ่มต้น", () => expect(plausibleGuess(rect(0, 300, 1000, 400), 1000, 800)).toBe(false));
  it("null (เดาไม่ได้) ไม่ผ่าน", () => expect(plausibleGuess(null, 1000, 800)).toBe(false));
});
