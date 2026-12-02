// ต่อขั้นทั้งหมดที่ไม่ใช่หน้าจอ: แปลงรูปให้ตรง → ตัดช่อง → เตรียมภาพ → OCR (ใช้ร่วมกันทั้งหน้าเว็บและ scripts/ocr-eval.ts)
import type { OcrEngine } from "./engine";
import { cropCell, warpToLayout, type Quad } from "./image";
import type { CellKey, CellRead } from "./parse";
import type { PixelImage } from "./pixels";
import { preprocessCell } from "./preprocess";

/** ช่องที่ระบบใช้จริง; % ขยะและ Exp. Time เจ้าของให้ "อ่านแล้วทิ้ง" จึงไม่ส่งให้ OCR เลย (ประหยัดเวลาและไม่แตะข้อมูลที่ไม่ใช้) */
export const READ_CELL_KEYS: readonly CellKey[] = ["washPct", "reagentPct", "qcPct", "washDate", "reagentDate", "qcDate"];

export async function readCellsFromImage(img: PixelImage, corners: Quad, engine: OcrEngine): Promise<CellRead[]> {
  const warped = warpToLayout(img, corners);
  const cells = READ_CELL_KEYS.map((key) => ({ key, image: preprocessCell(cropCell(warped, key)) }));
  return engine.readCells(cells);
}
