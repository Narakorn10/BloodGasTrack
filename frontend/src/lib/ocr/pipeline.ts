// ต่อขั้นทั้งหมดที่ไม่ใช่หน้าจอ: แปลงรูปให้ตรง → ตัดช่อง → เตรียมภาพ → OCR (ใช้ร่วมกันทั้งหน้าเว็บและ scripts/ocr-eval.ts)
import { createOcrEngine, OcrEngineError, type OcrEngine } from "./engine";
import { cropCell, cropStrip, warpToLayout, type Quad } from "./image";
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

export const OCR_TIMEOUT_MS = 30_000;

/** unsupported = เครื่อง/เบราว์เซอร์อ่านจากรูปไม่ได้ (worker/wasm/recognize ล้ม) · bad_corners = กรอบเสีย · timeout = เกินเวลา · failed = อื่น ๆ */
export type OcrFailure = "unsupported" | "bad_corners" | "timeout" | "failed";
export type OcrOutcome = { ok: true; cells: CellRead[]; evidence: PixelImage } | { ok: false; failure: OcrFailure };

export interface RunOcrOptions {
  createEngine?: () => Promise<OcrEngine>;
  timeoutMs?: number;
}

class Deadline extends Error {}

/**
 * ทางเข้าเดียวของหน้าเว็บ: แปลงรูป → (ครอปภาพประกอบ) → สร้าง engine → อ่าน → ปิด engine เสมอ (try/finally)
 * ไม่โยน error และไม่ใส่ข้อความ/ค่าที่อ่านได้ในผลลัพธ์ล้มเหลว — ผู้เรียกแสดงข้อความไทยตาม failure
 */
export async function runOcr(img: PixelImage, corners: Quad, opts: RunOcrOptions = {}): Promise<OcrOutcome> {
  const { createEngine = () => createOcrEngine(), timeoutMs = OCR_TIMEOUT_MS } = opts;

  let warped: PixelImage;
  try {
    warped = warpToLayout(img, corners); // มุมเสื่อม/ไขว้/NaN → solveHomography โยน error
  } catch {
    return { ok: false, failure: "bad_corners" };
  }
  const evidence = cropStrip(warped);
  const cells = READ_CELL_KEYS.map((key) => ({ key, image: preprocessCell(cropCell(warped, key)) }));

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Deadline()), timeoutMs); });
  let engine: OcrEngine | null = null;
  let expired = false;
  try {
    const creating = createEngine();
    // ถ้าหมดเวลาระหว่างโหลด engine แล้วมันเสร็จทีหลัง ต้องปิดมัน (กัน worker ค้าง)
    creating.then((e) => { if (expired) void e.dispose().catch(() => undefined); }, () => undefined);
    engine = await Promise.race([creating, deadline]);
    const read = await Promise.race([engine.readCells(cells), deadline]);
    return { ok: true, cells: read, evidence };
  } catch (e) {
    expired = e instanceof Deadline;
    return { ok: false, failure: e instanceof Deadline ? "timeout" : e instanceof OcrEngineError ? "unsupported" : "failed" };
  } finally {
    clearTimeout(timer);
    if (engine) await engine.dispose().catch(() => undefined);
  }
}
