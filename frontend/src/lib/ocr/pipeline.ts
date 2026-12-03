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

export const OCR_TIMEOUT_MS = 30_000; // เวลาอ่าน (หลัง engine พร้อม)
export const OCR_LOAD_TIMEOUT_MS = 90_000; // เวลาโหลด engine ครั้งแรก (ไฟล์ ~5 MB บนเน็ตมือถือ)

/**
 * unsupported = เบราว์เซอร์ไม่มี WASM/SIMD · load_failed = โหลดไฟล์ OCR ไม่สำเร็จ/ช้าเกิน (เน็ตหลุด, 404 — ลองใหม่ได้)
 * bad_corners = กรอบเสีย · timeout = อ่านเกินเวลา · aborted = ผู้ใช้ยกเลิก · failed = อื่น ๆ
 */
export type OcrFailure = "unsupported" | "load_failed" | "bad_corners" | "timeout" | "aborted" | "failed";
export type OcrOutcome = { ok: true; cells: CellRead[]; evidence: PixelImage } | { ok: false; failure: OcrFailure };

export interface RunOcrOptions {
  createEngine?: (signal?: AbortSignal) => Promise<OcrEngine>;
  timeoutMs?: number;
  loadTimeoutMs?: number;
  /** ยกเลิกแล้ว dispose engine ทันที (ไม่รอ OCR ที่ค้างอยู่) */
  signal?: AbortSignal;
}

class Stop extends Error {
  constructor(readonly kind: "read_timeout" | "load_timeout" | "abort") {
    super(kind);
  }
}

const fail = (failure: OcrFailure): OcrOutcome => ({ ok: false, failure });

/**
 * ทางเข้าเดียวของหน้าเว็บ: แปลงรูป → (ครอปภาพประกอบ) → สร้าง engine → อ่าน → ปิด engine เสมอ (try/finally)
 * ไม่โยน error และไม่ใส่ข้อความ/ค่าที่อ่านได้ในผลลัพธ์ล้มเหลว — ผู้เรียกแสดงข้อความไทยตาม failure
 */
export async function runOcr(img: PixelImage, corners: Quad, opts: RunOcrOptions = {}): Promise<OcrOutcome> {
  const { createEngine = (s?: AbortSignal) => createOcrEngine({ signal: s }), timeoutMs = OCR_TIMEOUT_MS, loadTimeoutMs = OCR_LOAD_TIMEOUT_MS, signal } = opts;
  if (signal?.aborted) return fail("aborted");

  let warped: PixelImage;
  try {
    warped = warpToLayout(img, corners); // มุมเสื่อม/ไขว้/NaN → solveHomography โยน error
  } catch {
    return fail("bad_corners");
  }
  let evidence: PixelImage;
  let cells: Array<{ key: CellKey; image: PixelImage }>;
  try {
    evidence = cropStrip(warped);
    cells = READ_CELL_KEYS.map((key) => ({ key, image: preprocessCell(cropCell(warped, key)) }));
  } catch {
    return fail("failed");
  }

  const timers: Array<ReturnType<typeof setTimeout>> = [];
  const stopper = (kind: "read_timeout" | "load_timeout", ms: number) =>
    new Promise<never>((_, reject) => { timers.push(setTimeout(() => reject(new Stop(kind)), ms)); });
  const aborter = new Promise<never>((_, reject) => { signal?.addEventListener("abort", () => reject(new Stop("abort")), { once: true }); });
  aborter.catch(() => undefined);
  let engine: OcrEngine | null = null;
  let late = false; // หยุดก่อน engine พร้อม: engine ที่เสร็จทีหลังต้องถูกปิด
  try {
    const creating = createEngine(signal);
    creating.then((e) => { if (late) void e.dispose().catch(() => undefined); }, () => undefined);
    const loadStop = stopper("load_timeout", loadTimeoutMs);
    loadStop.catch(() => undefined);
    engine = await Promise.race([creating, loadStop, aborter]);
    const readStop = stopper("read_timeout", timeoutMs);
    readStop.catch(() => undefined);
    const read = await Promise.race([engine.readCells(cells), readStop, aborter]);
    return { ok: true, cells: read, evidence };
  } catch (e) {
    late = engine === null;
    if (e instanceof Stop) return fail(e.kind === "abort" ? "aborted" : e.kind === "load_timeout" ? "load_failed" : "timeout");
    if (e instanceof OcrEngineError) return fail(e.code === "worker_load_failed" ? "load_failed" : e.code === "wasm_unsupported" ? "unsupported" : "failed");
    return fail("failed");
  } finally {
    timers.forEach(clearTimeout);
    if (engine) await engine.dispose().catch(() => undefined);
  }
}
