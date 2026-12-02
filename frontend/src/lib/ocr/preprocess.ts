// เตรียมภาพช่องก่อน OCR: ขยาย ×2 → เทา → Otsu → พื้นขาวตัวดำ (กลับสีเมื่อพื้นเข้ม) → เติมขอบขาว
// ทำงานบน ImageData ล้วน (รันใน Node ได้) และไม่ log ใด ๆ
import { createImage, sampleBilinear, type PixelImage } from "./pixels";

const SCALE = 2;
const MARGIN = 8;

function otsu(gray: Uint8Array): number {
  const hist = new Array<number>(256).fill(0);
  for (const g of gray) hist[g]++;
  const total = gray.length;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let wB = 0, sumB = 0, best = -1, threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; threshold = t; }
  }
  return threshold;
}

export function preprocessCell(img: PixelImage): { data: Uint8ClampedArray; width: number; height: number } {
  if (!(img.width > 0 && img.height > 0)) throw new Error("empty image");
  const w = img.width * SCALE, h = img.height * SCALE;
  const gray = new Uint8Array(w * h);
  const rgb = [0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    sampleBilinear(img, (x + 0.5) / SCALE, (y + 0.5) / SCALE, rgb);
    gray[y * w + x] = Math.round(0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]);
  }
  const t = otsu(gray);
  let dark = 0;
  for (const g of gray) if (g <= t) dark++;
  const darkIsBackground = dark > gray.length / 2; // พื้นคือกลุ่มที่มีพิกเซลมากกว่า
  const out = createImage(w + 2 * MARGIN, h + 2 * MARGIN, [255, 255, 255]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const isDark = gray[y * w + x] <= t;
    const ink = darkIsBackground ? !isDark : isDark;
    if (!ink) continue;
    const i = ((y + MARGIN) * out.width + x + MARGIN) * 4;
    out.data[i] = out.data[i + 1] = out.data[i + 2] = 0;
  }
  return out;
}
