import { describe, expect, it } from "vitest";
import { applyHomography, solveHomography, type Pt, type Quad } from "./homography";

const must = (p: Pt | null): Pt => {
  if (!p) throw new Error("expected a point");
  return p;
};
const RECT: Quad = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 750 }, { x: 0, y: 750 }];
const square: Quad = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

describe("solveHomography", () => {
  it("สี่เหลี่ยมจัตุรัสไปตัวเอง = เมทริกซ์เอกลักษณ์", () => {
    const h = solveHomography(square, square);
    const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    expect(h).toHaveLength(9);
    h.forEach((v, i) => expect(Math.abs(v - identity[i])).toBeLessThan(1e-9));
  });

  it("สี่เหลี่ยมคางหมูที่รู้คำตอบ: มุมไปมุม และจุดกึ่งกลางแปลงตรงตามที่คำนวณ", () => {
    // คางหมู (ด้านบนแคบ) → สี่เหลี่ยม 1000×750 ; แปลงย้อนกลับต้องได้จุดเดิม
    const trap: Quad = [{ x: 200, y: 100 }, { x: 800, y: 100 }, { x: 1000, y: 600 }, { x: 0, y: 600 }];
    const rect: Quad = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 750 }, { x: 0, y: 750 }];
    const h = solveHomography(trap, rect);
    trap.forEach((p, i) => {
      const q = must(applyHomography(h, p));
      expect(q.x).toBeCloseTo(rect[i].x, 6);
      expect(q.y).toBeCloseTo(rect[i].y, 6);
    });
    // จุดกึ่งกลางแนวนอน ณ ครึ่งความสูงของคางหมู ต้องไปกึ่งกลางแนวนอนของสี่เหลี่ยม (สมมาตร)
    const mid = must(applyHomography(h, { x: 500, y: 350 }));
    expect(mid.x).toBeCloseTo(500, 6);
    const back = must(applyHomography(solveHomography(rect, trap), mid));
    expect(back.x).toBeCloseTo(500, 6);
    expect(back.y).toBeCloseTo(350, 6);
  });

  it("โฮโมกราฟีที่รู้ค่าแน่นอน: ขยาย 2 เท่า + เลื่อน (10, 20)", () => {
    const dst: Quad = square.map((p): Pt => ({ x: p.x * 2 + 10, y: p.y * 2 + 20 })) as Quad;
    const h = solveHomography(square, dst);
    const want = [2, 0, 10, 0, 2, 20, 0, 0, 1];
    h.forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThan(1e-9));
  });

  it("มุม 3 จุดเรียงเส้นตรง (พิกัดพิกเซลจริง) = โยนข้อผิดพลาด ไม่ใช่เมทริกซ์ขยะ", () => {
    const bad: Quad = [{ x: 100, y: 200 }, { x: 500, y: 300 }, { x: 900, y: 400 }, { x: 300, y: 900 }];
    expect(() => solveHomography(bad, RECT)).toThrow(/degenerate/i);
  });

  it("มุมทั้งสี่เรียงเป็นเส้นตรง / ซ้อนกัน = โยนข้อผิดพลาด", () => {
    const line: Quad = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }];
    expect(() => solveHomography(line, square)).toThrow(/degenerate/i);
    const same: Quad = [{ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 5 }];
    expect(() => solveHomography(same, RECT)).toThrow(/degenerate/i);
  });

  it("มุมไขว้ (bowtie) = โยนข้อผิดพลาด ทั้งฝั่ง src และ dst", () => {
    const bowtie: Quad = [{ x: 100, y: 100 }, { x: 900, y: 600 }, { x: 900, y: 100 }, { x: 100, y: 600 }];
    expect(() => solveHomography(bowtie, RECT)).toThrow(/degenerate/i);
    expect(() => solveHomography(RECT, bowtie)).toThrow(/degenerate/i);
  });

  it("มุมไม่นูน (เว้า) = โยนข้อผิดพลาด", () => {
    const concave: Quad = [{ x: 0, y: 0 }, { x: 800, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 800 }];
    expect(() => solveHomography(concave, RECT)).toThrow(/degenerate/i);
  });

  it("ลำดับมุมกลับด้าน (ภาพสะท้อน) ระหว่าง src กับ dst = โยนข้อผิดพลาด", () => {
    const mirrored: Quad = [RECT[1], RECT[0], RECT[3], RECT[2]];
    expect(() => solveHomography(RECT, mirrored)).toThrow(/degenerate/i);
  });

  it("NaN / Infinity ในมุม = โยนข้อผิดพลาด ไม่ใช่เมทริกซ์ NaN", () => {
    const nan: Quad = [{ x: Number.NaN, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 750 }, { x: 0, y: 750 }];
    expect(() => solveHomography(nan, RECT)).toThrow(/finite|degenerate/i);
    const inf: Quad = [{ x: 0, y: 0 }, { x: Number.POSITIVE_INFINITY, y: 0 }, { x: 1000, y: 750 }, { x: 0, y: 750 }];
    expect(() => solveHomography(RECT, inf)).toThrow(/finite|degenerate/i);
  });

  it("พิกัดพิกเซลทศนิยมจริง ได้เมทริกซ์ที่แปลงมุมกลับตรง (คลาดเคลื่อน < 1e-6 พิกเซล)", () => {
    const photo: Quad = [{ x: 312.37, y: 211.81 }, { x: 1684.52, y: 268.04 }, { x: 1590.9, y: 1391.66 }, { x: 241.13, y: 1322.25 }];
    const h = solveHomography(photo, RECT);
    photo.forEach((p, i) => {
      const q = must(applyHomography(h, p));
      expect(Math.abs(q.x - RECT[i].x)).toBeLessThan(1e-6);
      expect(Math.abs(q.y - RECT[i].y)).toBeLessThan(1e-6);
    });
  });
});

describe("applyHomography", () => {
  it("ตัวหาร w ใกล้ 0 (จุดอยู่บนเส้นขอบฟ้า) = คืน null ไม่ใช่ Infinity", () => {
    // เมทริกซ์ที่ w = x → จุด x=0 ได้ w=0
    const h = [1, 0, 0, 0, 1, 0, 1, 0, 0];
    expect(applyHomography(h, { x: 0, y: 5 })).toBeNull();
    expect(applyHomography(h, { x: 2, y: 4 })).toEqual({ x: 1, y: 2 });
  });

  it("อินพุต NaN = คืน null", () => {
    expect(applyHomography([1, 0, 0, 0, 1, 0, 0, 0, 1], { x: Number.NaN, y: 0 })).toBeNull();
  });
});
