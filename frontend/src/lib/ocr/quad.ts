// ตรวจกรอบ 4 มุมของจอ (ก่อนส่งให้ solveHomography) และสร้างกรอบเริ่มต้น — ทำบนตัวเลขล้วน
import type { Quad } from "./homography";

const MIN_AREA_RATIO = 0.05; // กรอบต้องใหญ่ ≥ 5% ของภาพ
const MAX_OUTSIDE_RATIO = 0.05; // มุมอยู่นอกภาพได้ไม่เกิน 5% ของด้านภาพ
const SCREEN_ASPECT = 4 / 3;
const MIN_GUESS_ASPECT = 0.75; // สัดส่วน (กว้าง/สูง) ของกรอบที่เดาได้ ต้องอยู่ในช่วงนี้ถึงจะเชื่อ (จอ 4:3 + เอียง)
const MAX_GUESS_ASPECT = 2.4;

const finite = (q: Quad) => q.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
const cross = (a: Quad[number], b: Quad[number], c: Quad[number]) => (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
const dist = (a: Quad[number], b: Quad[number]) => Math.hypot(a.x - b.x, a.y - b.y);

function area(q: Quad): number {
  let s = 0;
  for (let i = 0; i < 4; i++) s += q[i].x * q[(i + 1) % 4].y - q[(i + 1) % 4].x * q[i].y;
  return Math.abs(s) / 2;
}

/** กรอบกลางภาพ สัดส่วน 4:3 กว้าง ~70% ของด้านที่จำกัด — ใช้เมื่อเดาไม่ได้ */
export function defaultQuad(width: number, height: number): Quad {
  let w = width * 0.7, h = w / SCREEN_ASPECT;
  if (h > height * 0.7) { h = height * 0.7; w = h * SCREEN_ASPECT; }
  const x0 = (width - w) / 2, y0 = (height - h) / 2;
  return [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h }];
}

/** กรอบใช้ได้: ตัวเลขจริง, อยู่ในภาพ (เกินขอบได้นิดหน่อย), นูน ลำดับ บนซ้าย→บนขวา→ล่างขวา→ล่างซ้าย ไม่ไขว้, ใหญ่พอ */
export function isUsableQuad(q: Quad, width: number, height: number): boolean {
  if (!finite(q)) return false;
  const mx = width * MAX_OUTSIDE_RATIO, my = height * MAX_OUTSIDE_RATIO;
  if (q.some((p) => p.x < -mx || p.x > width + mx || p.y < -my || p.y > height + my)) return false;
  const signs = [0, 1, 2, 3].map((i) => Math.sign(cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4])));
  if (signs.some((s) => s === 0 || s !== signs[0])) return false;
  if (signs[0] < 0) return false; // ลำดับต้องวนตามเข็ม (แกน y ลงล่าง) เหมือน [บนซ้าย, บนขวา, ล่างขวา, ล่างซ้าย]
  return area(q) >= MIN_AREA_RATIO * width * height;
}
/** ระบบเดามุมได้และดูสมเหตุสมผลหรือไม่ (ไม่ผ่าน = ใช้กรอบเริ่มต้นและบอกผู้ใช้ให้ลากเอง) */
export function plausibleGuess(q: Quad | null, width: number, height: number): q is Quad {
  if (!q || !isUsableQuad(q, width, height)) return false;
  const aspect = (dist(q[0], q[1]) + dist(q[3], q[2])) / (dist(q[0], q[3]) + dist(q[1], q[2]));
  return aspect >= MIN_GUESS_ASPECT && aspect <= MAX_GUESS_ASPECT;
}
