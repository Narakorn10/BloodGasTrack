// รูปสังเคราะห์ของ "หน้าจอเครื่อง" สำหรับเทสต์/ภาพประกอบรายงาน — วาดเองด้วยฟอนต์เส้น ไม่ใช่รูปจริง ไม่มีข้อมูลจริง ไม่ใช้ canvas
import { encode } from "jpeg-js";
import { applyHomography, solveHomography, type Quad } from "@/lib/ocr/homography";
import { OCR_LAYOUT, type CellKey } from "@/lib/ocr/layout";
import { createImage, sampleBilinear, type PixelImage } from "@/lib/ocr/pixels";

type Stroke = Array<[number, number]>;
// ฟอนต์เส้นบนกริด 0–4 × 0–6
const STROKES: Record<string, Stroke[]> = {
  "0": [[[1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0]]],
  "1": [[[1, 1], [2, 0], [2, 6]], [[1, 6], [3, 6]]],
  "2": [[[0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [0, 6], [4, 6]]],
  "3": [[[0, 0], [4, 0], [2, 3], [3, 3], [4, 4], [4, 5], [3, 6], [1, 6], [0, 5]]],
  "4": [[[3, 0], [0, 4], [4, 4]], [[3, 0], [3, 6]]],
  "5": [[[4, 0], [0, 0], [0, 3], [3, 3], [4, 4], [4, 5], [3, 6], [1, 6], [0, 5]]],
  "6": [[[3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]]],
  "7": [[[0, 0], [4, 0], [1, 6]]],
  "8": [[[1, 0], [3, 0], [4, 1], [3, 3], [1, 3], [0, 1], [1, 0]], [[1, 3], [0, 4], [0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3]]],
  "9": [[[4, 3], [1, 3], [0, 2], [0, 1], [1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6]]],
  ".": [[[1.2, 5.0], [1.2, 6]]],
  "/": [[[3, 0], [1, 6]]],
};
const ADVANCE: Record<string, number> = { ".": 3, "/": 4.5 };
const advance = (ch: string) => ADVANCE[ch] ?? 6;

/** ความกว้างของข้อความเป็นหน่วยกริด */
export const textUnits = (text: string) => [...text].reduce((w, ch) => w + advance(ch), 0);

/** วาดตัวเลข/จุด/ทับ ลงบนภาพ (เส้นหนา ตัวมืดบนพื้นสว่าง) ที่ตำแหน่งมุมซ้ายบน (x,y) ของตัวอักษร */
export function drawText(img: { data: Uint8ClampedArray; width: number; height: number }, text: string, x: number, y: number, scale: number): void {
  const thick = Math.max(1.2, scale * 0.45);
  const dot = (cx: number, cy: number) => {
    for (let py = Math.floor(cy - thick); py <= cy + thick; py++) for (let px = Math.floor(cx - thick); px <= cx + thick; px++) {
      if ((px - cx) ** 2 + (py - cy) ** 2 > thick * thick || px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
      const i = (py * img.width + px) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 25;
    }
  };
  let ox = x;
  for (const ch of text) {
    for (const path of STROKES[ch] ?? []) {
      for (let k = 0; k + 1 < path.length; k++) {
        const [x0, y0] = path[k], [x1, y1] = path[k + 1];
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * scale));
        for (let t = 0; t <= steps; t++) dot(ox + (x0 + ((x1 - x0) * t) / steps) * scale, y + (y0 + ((y1 - y0) * t) / steps) * scale);
      }
    }
    ox += advance(ch) * scale;
  }
}

/** ภาพข้อความเดี่ยว (ใช้ในเทสต์ OCR จริง) */
export function renderText(text: string, scale = 9, bg: [number, number, number] = [200, 225, 250]) {
  const pad = 3 * scale;
  const img = createImage(Math.ceil(textUnits(text) * scale + 2 * pad), 6 * scale + 2 * pad, bg);
  drawText(img, text, pad, pad, scale);
  return img;
}

export const SCREEN_BLUE: [number, number, number] = [150, 205, 240];

/** หน้าจอตรง 1000×750: พื้นฟ้า + แถบหัวเข้ม + ค่าตามช่อง (ตำแหน่งตาม OCR_LAYOUT) */
export function renderScreen(values: Partial<Record<CellKey, string>>) {
  const { width: W, height: H, cells } = OCR_LAYOUT;
  const img = createImage(W, H, SCREEN_BLUE);
  for (let y = 0; y < Math.round(0.12 * H); y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    img.data[i] = 20; img.data[i + 1] = 40; img.data[i + 2] = 110;
  }
  for (const [key, text] of Object.entries(values) as [CellKey, string][]) {
    const c = cells[key];
    drawText(img, text, c.x * W + 4, c.y * H + 4, (c.h * H - 8) / 6);
  }
  return img;
}

/** "ถ่ายรูป" หน้าจอตรง: วางลงบนพื้นเทาตามกรอบ quad (บนซ้าย, บนขวา, ล่างขวา, ล่างซ้าย) ในภาพขนาด w×h */
export function photographScreen(screen: PixelImage, quad: Quad, w: number, h: number, bg: [number, number, number] = [222, 222, 218]) {
  const photo = createImage(w, h, bg);
  const toScreen = solveHomography(quad, [{ x: 0, y: 0 }, { x: screen.width, y: 0 }, { x: screen.width, y: screen.height }, { x: 0, y: screen.height }]);
  const rgb = [0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = applyHomography(toScreen, { x: x + 0.5, y: y + 0.5 });
    if (!p || p.x < 0 || p.y < 0 || p.x >= screen.width || p.y >= screen.height) continue;
    sampleBilinear(screen, p.x, p.y, rgb);
    const i = (y * w + x) * 4;
    photo.data[i] = rgb[0]; photo.data[i + 1] = rgb[1]; photo.data[i + 2] = rgb[2];
  }
  return photo;
}

/** หมุนภาพ 90° ทวนเข็ม (ใช้สร้างไฟล์ที่ "เก็บตะแคง" แล้วใส่ EXIF บอกให้หมุนกลับ) */
export function rotateCcw(img: PixelImage) {
  const { width: w, height: h } = img;
  const out = createImage(h, w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = (y * w + x) * 4, d = ((w - 1 - x) * h + y) * 4;
    out.data.set(img.data.subarray(s, s + 4), d);
  }
  return out;
}

/** JPEG (+ EXIF Orientation ถ้าระบุ: 6 = เบราว์เซอร์ต้องหมุน 90° ตามเข็มตอนแสดง) */
export function encodeJpeg(img: PixelImage, orientation?: number): Uint8Array {
  const jpg = encode({ data: img.data as unknown as Buffer, width: img.width, height: img.height }, 92).data;
  if (!orientation) return new Uint8Array(jpg);
  const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = body.length + 2;
  const app1 = [0xff, 0xe1, len >> 8, len & 255, ...body];
  const out = new Uint8Array(jpg.length + app1.length);
  out.set(jpg.subarray(0, 2), 0);
  out.set(app1, 2);
  out.set(jpg.subarray(2), 2 + app1.length);
  return out;
}
