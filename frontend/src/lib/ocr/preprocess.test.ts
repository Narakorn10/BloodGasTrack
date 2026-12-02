import { describe, expect, it } from "vitest";
import { createImage } from "./pixels";
import { preprocessCell } from "./preprocess";

// ภาพสังเคราะห์ทั้งหมด (ไม่ใช่รูปจริง)
function textLike(bg: [number, number, number], fg: [number, number, number]) {
  const img = createImage(40, 20, bg);
  for (let y = 6; y < 14; y++) for (let x = 15; x < 25; x++) {
    const i = (y * 40 + x) * 4;
    img.data[i] = fg[0]; img.data[i + 1] = fg[1]; img.data[i + 2] = fg[2];
  }
  return img;
}
const lum = (img: { data: Uint8ClampedArray; width: number }, x: number, y: number) => img.data[(y * img.width + x) * 4];

describe("preprocessCell", () => {
  it("พื้นอ่อนตัวอักษรเข้ม → พื้นขาว ตัวดำ ขยาย ×2 และมีขอบขาว", () => {
    const out = preprocessCell(textLike([170, 210, 245], [20, 30, 40]));
    expect(out.width).toBeGreaterThanOrEqual(80);
    expect(out.height).toBeGreaterThanOrEqual(40);
    expect(lum(out, 1, 1)).toBe(255);
    const cx = Math.floor(out.width / 2), cy = Math.floor(out.height / 2);
    expect(lum(out, cx, cy)).toBe(0);
  });

  it("พื้นเข้มตัวอักษรอ่อน → กลับสีให้เป็นพื้นขาว ตัวดำเหมือนกัน", () => {
    const out = preprocessCell(textLike([20, 30, 60], [240, 240, 230]));
    const cx = Math.floor(out.width / 2), cy = Math.floor(out.height / 2);
    expect(lum(out, 1, 1)).toBe(255);
    expect(lum(out, cx, cy)).toBe(0);
  });

  it("ภาพสีเดียวทั้งภาพ → ไม่ล้ม และเป็นพื้นขาวทั้งภาพ", () => {
    const out = preprocessCell(createImage(10, 10, [100, 100, 100]));
    expect(lum(out, 5, 5)).toBe(255);
  });

  it("ภาพว่าง (กว้างหรือสูง 0) → error ชัดเจน", () => {
    expect(() => preprocessCell({ data: new Uint8ClampedArray(0), width: 0, height: 5 })).toThrow();
  });
});
