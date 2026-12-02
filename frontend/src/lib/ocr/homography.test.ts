import { describe, expect, it } from "vitest";
import { applyHomography, solveHomography, type Pt, type Quad } from "./homography";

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
      const q = applyHomography(h, p);
      expect(q.x).toBeCloseTo(rect[i].x, 6);
      expect(q.y).toBeCloseTo(rect[i].y, 6);
    });
    // จุดกึ่งกลางแนวนอน ณ ครึ่งความสูงของคางหมู ต้องไปกึ่งกลางแนวนอนของสี่เหลี่ยม (สมมาตร)
    const mid = applyHomography(h, { x: 500, y: 350 });
    expect(mid.x).toBeCloseTo(500, 6);
    const back = applyHomography(solveHomography(rect, trap), mid);
    expect(back.x).toBeCloseTo(500, 6);
    expect(back.y).toBeCloseTo(350, 6);
  });

  it("โฮโมกราฟีที่รู้ค่าแน่นอน: ขยาย 2 เท่า + เลื่อน (10, 20)", () => {
    const dst: Quad = square.map((p): Pt => ({ x: p.x * 2 + 10, y: p.y * 2 + 20 })) as Quad;
    const h = solveHomography(square, dst);
    const want = [2, 0, 10, 0, 2, 20, 0, 0, 1];
    h.forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThan(1e-9));
  });

  it("มุมซ้อนกัน/เรียงเป็นเส้นตรง = โยนข้อผิดพลาด", () => {
    const line: Quad = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }];
    expect(() => solveHomography(line, square)).toThrow(/degenerate/i);
  });
});
