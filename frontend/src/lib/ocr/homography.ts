// คำนวณ homography 3×3 จากมุมสี่คู่ (แก้สมการ 8 ตัวแปรด้วย Gaussian elimination) — ไม่พึ่ง canvas/OpenCV
// ย้ายศูนย์/ปรับขนาดพิกัดก่อนแก้สมการ (เพื่อให้เกณฑ์เสื่อมใช้ได้กับพิกัดพิกเซลจริง) และปฏิเสธมุมที่ไม่ใช่จอสี่เหลี่ยมนูน
export interface Pt { x: number; y: number }
export type Quad = [Pt, Pt, Pt, Pt];

/** แถวต่อแถวของเมทริกซ์ 3×3 (9 ค่า, ค่าสุดท้ายเป็น 1) */
export type Homography = readonly number[];

/** sin ของมุมระหว่างสองด้านที่ต่ำกว่านี้ = ถือว่าเรียงเป็นเส้นตรง */
const MIN_SIN_CORNER = 1e-6;
const PIVOT_EPS = 1e-9;
const W_EPS = 1e-12;

const degenerate = (why: string) => new Error(`degenerate corners: ${why}`);
const isFinitePt = (p: Pt) => Number.isFinite(p.x) && Number.isFinite(p.y);

/** สี่เหลี่ยมนูนจริง: cross ของทุกมุมมีเครื่องหมายเดียวกันและไม่ใกล้ 0; คืนเครื่องหมายทิศวน (+1/−1) */
function convexOrientation(q: Quad, name: string): 1 | -1 {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const [abx, aby, bcx, bcy] = [b.x - a.x, b.y - a.y, c.x - b.x, c.y - b.y];
    const len = Math.hypot(abx, aby) * Math.hypot(bcx, bcy);
    if (!(len > 0)) throw degenerate(`${name} has coincident corners`);
    const cross = abx * bcy - aby * bcx;
    if (Math.abs(cross) < MIN_SIN_CORNER * len) throw degenerate(`${name} has collinear corners`);
    const s = cross > 0 ? 1 : -1;
    if (sign !== 0 && s !== sign) throw degenerate(`${name} is not convex (crossed or concave)`);
    sign = s;
  }
  return sign === 1 ? 1 : -1;
}

/** ย้ายจุดศูนย์กลางไป 0 และปรับให้ระยะเฉลี่ยจากศูนย์ = √2 */
function normalization(q: Quad) {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  const mean = q.reduce((sum, p) => sum + Math.hypot(p.x - cx, p.y - cy), 0) / 4;
  if (!(mean > 0)) throw degenerate("corners coincide");
  return { cx, cy, s: Math.SQRT2 / mean };
}

/** เมทริกซ์ที่แปลง src[i] → dst[i] */
export function solveHomography(src: Quad, dst: Quad): Homography {
  if (![...src, ...dst].every(isFinitePt)) throw new Error("corners must be finite numbers");
  if (convexOrientation(src, "src") !== convexOrientation(dst, "dst")) throw degenerate("src and dst corner order differ (mirrored)");

  const ns = normalization(src);
  const nd = normalization(dst);
  // สมการต่อจุด (พิกัดที่ normalize แล้ว): h0x+h1y+h2 - u(h6x+h7y) = u ; h3x+h4y+h5 - v(h6x+h7y) = v
  const a: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const x = (src[i].x - ns.cx) * ns.s, y = (src[i].y - ns.cy) * ns.s;
    const u = (dst[i].x - nd.cx) * nd.s, v = (dst[i].y - nd.cy) * nd.s;
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    if (!(Math.abs(a[pivot][col]) > PIVOT_EPS)) throw degenerate("cannot solve homography");
    [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r][col] / a[col][col];
      for (let c = col; c <= n; c++) a[r][c] -= f * a[col][c];
    }
  }
  const hn = [...a.map((row, i) => row[n] / row[i]), 1];

  // คืนพิกัดเดิม: H = Tdst⁻¹ · Hn · Tsrc
  const tSrc = [ns.s, 0, -ns.s * ns.cx, 0, ns.s, -ns.s * ns.cy, 0, 0, 1];
  const tDstInv = [1 / nd.s, 0, nd.cx, 0, 1 / nd.s, nd.cy, 0, 0, 1];
  const h = mul(tDstInv, mul(hn, tSrc));
  const scale = h[8];
  if (!Number.isFinite(scale) || Math.abs(scale) < PIVOT_EPS) throw degenerate("cannot normalize homography");
  const result = h.map((v) => v / scale);
  if (!result.every(Number.isFinite)) throw degenerate("non-finite homography");
  return result;
}

function mul(p: number[], q: number[]): number[] {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push(p[r * 3] * q[c] + p[r * 3 + 1] * q[3 + c] + p[r * 3 + 2] * q[6 + c]);
  return out;
}

/** แปลงจุด; ตัวหาร w ใกล้ 0 หรือผลไม่ใช่ตัวเลขจำกัด = null (จุดอยู่นอกขอบเขตที่แปลงได้) */
export function applyHomography(h: Homography, p: Pt): Pt | null {
  if (!isFinitePt(p)) return null;
  const w = h[6] * p.x + h[7] * p.y + h[8];
  if (!(Math.abs(w) > W_EPS)) return null;
  const out = { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
  return isFinitePt(out) ? out : null;
}
