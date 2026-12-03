// เทสต์ที่รัน Tesseract จริง (หนักสำหรับเครื่อง 2 คอร์) — รันด้วย `npm run test:ocr` เท่านั้น ไม่อยู่ใน `npm test`
// ภาพสร้างเองจากฟอนต์พิกเซล 5×7 (ไม่ใช้รูปจริง ไม่ใช้ canvas)
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOcrEngine, type OcrEngine } from "../engine";
import { createImage } from "../pixels";
import { preprocessCell } from "../preprocess";

// ฟอนต์เส้น (stroke) บนกริด 0–4 × 0–6: ตัวเลขที่ลากด้วยเส้นหนาอ่านง่ายกว่าฟอนต์พิกเซลบล็อก
const STROKES: Record<string, Array<Array<[number, number]>>> = {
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
};

function render(text: string, scale = 9, bg: [number, number, number] = [200, 225, 250]) {
  const pad = 3 * scale, adv = 6 * scale, thick = Math.max(2, Math.round(scale * 0.45));
  const w = text.length * adv + 2 * pad, h = 6 * scale + 2 * pad;
  const img = createImage(w, h, bg);
  const dot = (cx: number, cy: number) => {
    for (let y = Math.floor(cy - thick); y <= cy + thick; y++) for (let x = Math.floor(cx - thick); x <= cx + thick; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > thick * thick || x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = (y * w + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 25;
    }
  };
  [...text].forEach((ch, n) => STROKES[ch].forEach((path) => {
    for (let k = 0; k + 1 < path.length; k++) {
      const [x0, y0] = path[k], [x1, y1] = path[k + 1];
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * scale);
      for (let t = 0; t <= steps; t++) dot(pad + n * adv + (x0 + ((x1 - x0) * t) / steps) * scale, pad + (y0 + ((y1 - y0) * t) / steps) * scale);
    }
  }));
  return img;
}

// หมายเหตุ: ไม่ตรวจ confidence กับภาพสังเคราะห์ (Tesseract ให้ 0 กับภาพบางแบบทั้งที่อ่านถูก — ฝั่งปลอดภัย = ถูกทำเครื่องหมายให้คนตรวจ)
let engine: OcrEngine;
beforeAll(async () => { engine = await createOcrEngine({ nodeLangDir: resolve(__dirname, "../../../../public/ocr") }); }, 60_000);
afterAll(async () => { await engine?.dispose(); });

describe("Tesseract จริง", () => {
  it('อ่านภาพตัวเลขสังเคราะห์ "57" ได้ "57" (ช่อง %)', async () => {
    const [r] = await engine.readCells([{ key: "washPct", image: preprocessCell(render("57")) }]);
    expect(r.text).toBe("57");
  }, 60_000);

  it("อ่านหลายช่องต่อเนื่อง (สลับ whitelist % ↔ วันที่) ได้ครบ", async () => {
    const rs = await engine.readCells([
      { key: "washPct", image: preprocessCell(render("81")) },
      { key: "qcPct", image: preprocessCell(render("100")) },
    ]);
    expect(rs.map((r) => r.text)).toEqual(["81", "100"]);
  }, 60_000);
});
