// คำนวณ homography 3×3 จากมุมสี่คู่ (แก้สมการ 8 ตัวแปรด้วย Gaussian elimination) — ไม่พึ่ง canvas/OpenCV
export interface Pt { x: number; y: number }
export type Quad = [Pt, Pt, Pt, Pt];

/** แถวต่อแถวของเมทริกซ์ 3×3 (9 ค่า, ค่าสุดท้ายเป็น 1) */
export type Homography = readonly number[];

const EPS = 1e-12;

/** เมทริกซ์ที่แปลง src[i] → dst[i] */
export function solveHomography(src: Quad, dst: Quad): Homography {
  // สมการต่อจุด: h0x+h1y+h2 - u(h6x+h7y) = u ; h3x+h4y+h5 - v(h6x+h7y) = v
  const a: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    if (Math.abs(a[pivot][col]) < EPS) throw new Error("degenerate corners: cannot solve homography");
    [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r][col] / a[col][col];
      for (let c = col; c <= n; c++) a[r][c] -= f * a[col][c];
    }
  }
  const h = a.map((row, i) => row[n] / row[i]);
  return [...h, 1];
}

export function applyHomography(h: Homography, p: Pt): Pt {
  const w = h[6] * p.x + h[7] * p.y + h[8];
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
}
