import { describe, expect, it } from "vitest";
import { applyHomography, solveHomography, type Quad } from "./homography";
import { cropCell, guessScreenCorners, warpToLayout } from "./image";
import { OCR_LAYOUT } from "./layout";
import { createImage } from "./pixels";

// ทุกภาพสร้างเองในเทสต์ (ไม่ใช้รูปจริง)
const BLUE: [number, number, number] = [150, 205, 240];
const GRAY: [number, number, number] = [200, 200, 205];

function fillQuad(img: ReturnType<typeof createImage>, quad: Quad, color: [number, number, number]) {
  const h = solveHomography(quad, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const p = applyHomography(h, { x: x + 0.5, y: y + 0.5 });
    if (p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) {
      const i = (y * img.width + x) * 4;
      img.data[i] = color[0]; img.data[i + 1] = color[1]; img.data[i + 2] = color[2];
    }
  }
}
const px = (img: { data: Uint8ClampedArray; width: number }, x: number, y: number) => {
  const i = (Math.round(y) * img.width + Math.round(x)) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
};

describe("warpToLayout", () => {
  // ภาพต้นฉบับ 400×300: สี่เหลี่ยมเอียงสีแดงอยู่ในกรอบ มีจุดสีเขียวที่ตำแหน่งสัดส่วน (0.25, 0.5) ของกรอบ
  const corners: Quad = [{ x: 60, y: 40 }, { x: 340, y: 60 }, { x: 320, y: 260 }, { x: 80, y: 240 }];
  const img = createImage(400, 300, GRAY);
  fillQuad(img, corners, [220, 40, 40]);
  const h = solveHomography([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], corners);
  const g = applyHomography(h, { x: 0.25, y: 0.5 });
  if (!g) throw new Error("setup");
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const i = ((Math.round(g.y) + dy) * 400 + Math.round(g.x) + dx) * 4;
    img.data[i] = 20; img.data[i + 1] = 200; img.data[i + 2] = 20;
  }

  it("ได้ภาพ 1000×750 และจุดเขียวไปอยู่ที่ (250, 375) ±5px", () => {
    const out = warpToLayout(img, corners);
    expect([out.width, out.height]).toEqual([1000, 750]);
    // ค้นหาศูนย์กลางของพิกเซลเขียว
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < out.height; y++) for (let x = 0; x < out.width; x++) {
      const [r, gg, b] = px(out, x, y);
      if (gg > 150 && r < 80 && b < 80) { sx += x; sy += y; n++; }
    }
    expect(n).toBeGreaterThan(50);
    expect(Math.abs(sx / n - 250)).toBeLessThan(5);
    expect(Math.abs(sy / n - 375)).toBeLessThan(5);
  });

  it("มุมถูกแปลงเป็นมุมของภาพปลายทาง (พื้นที่ภายในกรอบเป็นสีแดงเกือบทั้งหมด)", () => {
    const out = warpToLayout(img, corners);
    expect(px(out, 20, 20)[0]).toBeGreaterThan(200);
    expect(px(out, 980, 730)[0]).toBeGreaterThan(200);
  });

  it("มุมเสื่อม → โยน error (ไม่คืนภาพมั่ว)", () => {
    expect(() => warpToLayout(img, [{ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 1 }])).toThrow();
  });
});

describe("cropCell", () => {
  it("ตัดตามสัดส่วนของ OCR_LAYOUT และขนาดตรงกับช่อง", () => {
    const warped = createImage(1000, 750, [255, 255, 255]);
    const c = OCR_LAYOUT.cells.washPct;
    const out = cropCell(warped, "washPct");
    expect(out.width).toBe(Math.round(c.w * 1000));
    expect(out.height).toBe(Math.round(c.h * 750));
  });

  it("พิกเซลที่ตัดมาเป็นของตำแหน่งนั้นจริง", () => {
    const warped = createImage(1000, 750, [255, 255, 255]);
    const c = OCR_LAYOUT.cells.reagentDate;
    const x0 = Math.round(c.x * 1000), y0 = Math.round(c.y * 750);
    const i = (y0 * 1000 + x0) * 4;
    warped.data[i] = 1; warped.data[i + 1] = 2; warped.data[i + 2] = 3;
    const out = cropCell(warped, "reagentDate");
    expect([out.data[0], out.data[1], out.data[2]]).toEqual([1, 2, 3]);
  });

  it("ภาพที่ไม่ใช่ 1000×750 → error (กันใช้ผิดขั้น)", () => {
    expect(() => cropCell(createImage(500, 400), "washPct")).toThrow();
  });
});

describe("guessScreenCorners", () => {
  const W = 640, H = 480;
  const tilted: Quad = [{ x: 120, y: 90 }, { x: 520, y: 70 }, { x: 540, y: 400 }, { x: 100, y: 390 }];
  const img = createImage(W, H, GRAY);
  fillQuad(img, tilted, BLUE);
  // ตัวอักษรเข้มกลางจอ (รูพรุนในบริเวณฟ้า) ต้องไม่ทำให้มุมเพี้ยน
  for (let y = 200; y < 260; y++) for (let x = 250; x < 400; x++) { const i = (y * W + x) * 4; img.data[i] = 30; img.data[i + 1] = 40; img.data[i + 2] = 60; }

  it("สี่เหลี่ยมฟ้าเอียงบนพื้นเทา → มุม TL,TR,BR,BL คลาดไม่เกิน 2% ของด้าน", () => {
    const got = guessScreenCorners(img);
    expect(got).not.toBeNull();
    got!.forEach((p, i) => {
      expect(Math.abs(p.x - tilted[i].x)).toBeLessThanOrEqual(0.02 * W);
      expect(Math.abs(p.y - tilted[i].y)).toBeLessThanOrEqual(0.02 * H);
    });
  });

  it("ไม่มีบริเวณสีฟ้า → null", () => {
    expect(guessScreenCorners(createImage(W, H, GRAY))).toBeNull();
  });

  it("บริเวณฟ้าเล็กเกินไป (เช่น จุดเดียว) → null", () => {
    const small = createImage(W, H, GRAY);
    fillQuad(small, [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }, { x: 10, y: 20 }], BLUE);
    expect(guessScreenCorners(small)).toBeNull();
  });
});

describe("cropStrip (ภาพประกอบหน้ายืนยัน)", () => {
  it("ตัดเฉพาะแถบสถานะตาม STRIP_BOX จากภาพที่แปลงตรงแล้ว และครอบคลุมทุกช่องที่อ่าน", async () => {
    const { cropStrip } = await import("./image");
    const { STRIP_BOX, OCR_LAYOUT } = await import("./layout");
    const { createImage } = await import("./pixels");
    const warped = createImage(OCR_LAYOUT.width, OCR_LAYOUT.height, [10, 20, 30]);
    const strip = cropStrip(warped);
    expect(strip.width).toBe(Math.round(STRIP_BOX.w * OCR_LAYOUT.width));
    expect(strip.height).toBe(Math.round(STRIP_BOX.h * OCR_LAYOUT.height));
    expect(strip.height).toBeLessThan(OCR_LAYOUT.height / 3); // ไม่ใช่รูปเต็ม
    for (const c of Object.values(OCR_LAYOUT.cells)) {
      expect(c.x).toBeGreaterThanOrEqual(STRIP_BOX.x);
      expect(c.x + c.w).toBeLessThanOrEqual(STRIP_BOX.x + STRIP_BOX.w);
      expect(c.y).toBeGreaterThanOrEqual(STRIP_BOX.y);
      expect(c.y + c.h).toBeLessThanOrEqual(STRIP_BOX.y + STRIP_BOX.h);
    }
  });
});
