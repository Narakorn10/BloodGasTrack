import { describe, expect, it } from "vitest";
import { CELL_KEYS, OCR_LAYOUT } from "./layout";

describe("OCR_LAYOUT", () => {
  const entries = CELL_KEYS.map((k) => [k, OCR_LAYOUT.cells[k]] as const);

  it("ขนาดรูปตรงคงที่ 1000×750 และมีครบทุกช่อง", () => {
    expect(OCR_LAYOUT.width).toBe(1000);
    expect(OCR_LAYOUT.height).toBe(750);
    expect(Object.keys(OCR_LAYOUT.cells).sort()).toEqual([...CELL_KEYS].sort());
  });

  it("ทุกช่องอยู่ในกรอบ 0–1 และมีขนาดบวก", () => {
    for (const [, c] of entries) {
      expect(c.w).toBeGreaterThan(0);
      expect(c.h).toBeGreaterThan(0);
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.y).toBeGreaterThanOrEqual(0);
      expect(c.x + c.w).toBeLessThanOrEqual(1);
      expect(c.y + c.h).toBeLessThanOrEqual(1);
    }
  });

  it("ไม่มีช่องทับกัน", () => {
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const [ka, a] = entries[i];
        const [kb, b] = entries[j];
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap, `${ka} ทับ ${kb}`).toBe(false);
      }
    }
  });
});
