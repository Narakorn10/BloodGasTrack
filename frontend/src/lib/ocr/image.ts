// จัดตำแหน่งรูป: เดากรอบจอ → แปลงให้ตรง 1000×750 → ตัดช่อง — ทำบน ImageData ล้วน ไม่ใช้ canvas
import { solveHomography, applyHomography, type Pt, type Quad } from "./homography";
import { OCR_LAYOUT, STRIP_BOX, type CellKey } from "./layout";
import { createImage, sampleBilinear, type PixelImage } from "./pixels";

export type { Pt, Quad } from "./homography";

const MAX_GUESS_SIDE = 200; // ย่อรูปให้ด้านยาว ≤ 200 px ก่อนหาบริเวณจอ
const MIN_AREA_RATIO = 0.05; // บริเวณจอต้องใหญ่ ≥ 5% ของรูป

/** พิกเซลที่ "เป็นจอ": สีอิ่มตัว (พื้นฟ้า/แถบน้ำเงิน) หรือมืด (กรอบจอ/ตัวหนังสือ) — ต่างจากตัวเครื่องสีเทา-ขาวสว่าง
 * (ไม่ใช้ "ฟ้า" อย่างเดียวเพราะจอจริงมีแถบหัวสีน้ำเงินเข้ม ปุ่มเทา และช่อง Events Log ทำให้บริเวณฟ้าไม่เต็มสี่เหลี่ยม) */
function isScreenPixel(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max - min >= 28 || max < 120;
}

/** เดามุมจอ [บนซ้าย, บนขวา, ล่างขวา, ล่างซ้าย] จากบริเวณที่ดูเป็นจอที่ใหญ่ที่สุด; ไม่พบ = null */
export function guessScreenCorners(img: PixelImage): Quad | null {
  if (!(img.width > 0 && img.height > 0)) return null;
  const scale = Math.min(1, MAX_GUESS_SIDE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(img.width - 1, Math.floor((x + 0.5) / scale)), sy = Math.min(img.height - 1, Math.floor((y + 0.5) / scale));
    const i = (sy * img.width + sx) * 4;
    mask[y * w + x] = isScreenPixel(img.data[i], img.data[i + 1], img.data[i + 2]) ? 1 : 0;
  }
  // หา connected component ใหญ่สุด (4 ทิศ) ด้วย stack
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  let best: number[] | null = null;
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || seen[s]) continue;
    const comp: number[] = [];
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const p = stack.pop() as number;
      comp.push(p);
      const x = p % w, y = (p - x) / w;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
      if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
      if (y > 0 && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; stack.push(p - w); }
      if (y < h - 1 && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; stack.push(p + w); }
    }
    if (!best || comp.length > best.length) best = comp;
  }
  if (!best || best.length < MIN_AREA_RATIO * w * h) return null;
  // มุม = จุดสุดของ x+y (บนซ้าย/ล่างขวา) และ x−y (ล่างซ้าย/บนขวา) — จุดสุดขอบพิกเซลจึงขยับเข้า/ออกครึ่งพิกเซล
  let tl = best[0], br = best[0], tr = best[0], bl = best[0];
  const sum = (p: number) => (p % w) + Math.floor(p / w), dif = (p: number) => (p % w) - Math.floor(p / w);
  for (const p of best) {
    if (sum(p) < sum(tl)) tl = p;
    if (sum(p) > sum(br)) br = p;
    if (dif(p) > dif(tr)) tr = p;
    if (dif(p) < dif(bl)) bl = p;
  }
  const toPt = (p: number, ox: number, oy: number): Pt => ({ x: ((p % w) + ox) / scale, y: (Math.floor(p / w) + oy) / scale });
  return [toPt(tl, 0, 0), toPt(tr, 1, 0), toPt(br, 1, 1), toPt(bl, 0, 1)];
}

/** แปลงมุมสี่จุดของจอให้เป็นภาพตรงขนาด OCR_LAYOUT (bilinear) — มุมเสื่อมโยน error */
export function warpToLayout(img: PixelImage, corners: Quad): { data: Uint8ClampedArray; width: number; height: number } {
  const { width: W, height: H } = OCR_LAYOUT;
  const dst: Quad = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  const toSrc = solveHomography(dst, corners);
  const out = createImage(W, H);
  const rgb = [0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = applyHomography(toSrc, { x: x + 0.5, y: y + 0.5 });
    const i = (y * W + x) * 4;
    if (!p) { out.data[i] = out.data[i + 1] = out.data[i + 2] = 255; continue; }
    sampleBilinear(img, p.x, p.y, rgb);
    out.data[i] = rgb[0]; out.data[i + 1] = rgb[1]; out.data[i + 2] = rgb[2];
  }
  return out;
}

/** ตัดช่องตาม OCR_LAYOUT จากภาพที่แปลงตรงแล้วเท่านั้น (ส่วนอื่นของภาพไม่ถูกส่งต่อ) */
export function cropCell(warped: PixelImage, key: CellKey): { data: Uint8ClampedArray; width: number; height: number } {
  const { width: W, height: H, cells } = OCR_LAYOUT;
  if (warped.width !== W || warped.height !== H) throw new Error("cropCell expects a warped 1000x750 image");
  const c = cells[key];
  const x0 = Math.round(c.x * W), y0 = Math.round(c.y * H);
  const w = Math.round(c.w * W), h = Math.round(c.h * H);
  const out = createImage(w, h);
  for (let y = 0; y < h; y++) {
    const from = ((y0 + y) * W + x0) * 4;
    out.data.set(warped.data.subarray(from, from + w * 4), y * w * 4);
  }
  return out;
}

/** ตัดแถบสถานะ (STRIP_BOX) จากภาพที่แปลงตรงแล้ว เพื่อแสดงให้คนเทียบกับค่าที่อ่านได้ */
export function cropStrip(warped: PixelImage): { data: Uint8ClampedArray; width: number; height: number } {
  const { width: W, height: H } = OCR_LAYOUT;
  if (warped.width !== W || warped.height !== H) throw new Error("cropStrip expects a warped 1000x750 image");
  const x0 = Math.round(STRIP_BOX.x * W), y0 = Math.round(STRIP_BOX.y * H);
  const w = Math.round(STRIP_BOX.w * W), h = Math.round(STRIP_BOX.h * H);
  const out = createImage(w, h);
  for (let y = 0; y < h; y++) {
    const from = ((y0 + y) * W + x0) * 4;
    out.data.set(warped.data.subarray(from, from + w * 4), y * w * 4);
  }
  return out;
}
