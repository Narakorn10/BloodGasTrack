// OCR ในเบราว์เซอร์: Tesseract.js ใน Web Worker ด้วยไฟล์ที่โฮสต์เอง (/ocr/*) — ไม่โหลดจาก CDN, ไม่เขียน IndexedDB,
// ไม่ log ค่าที่อ่านได้ และไม่ส่งภาพออกนอกเครื่อง
import type { CellKey, CellRead } from "./parse";
import type { PixelImage } from "./pixels";

export const OCR_ASSET_PATHS = {
  worker: "/ocr/worker.min.js",
  core: "/ocr/tesseract-core-simd-lstm.js", // ชี้ไฟล์ตรง (ลงท้าย js) → .wasm อยู่โฟลเดอร์เดียวกัน (เบากว่าแบบ .wasm.js ~1 MB)
  lang: "/ocr", // eng.traineddata.gz (tessdata_fast)
} as const;

const PSM_SINGLE_LINE = "7";
const WHITELIST_PERCENT = "0123456789";
const WHITELIST_DATETIME = "0123456789./:";

const isPercent = (k: CellKey) => k.endsWith("Pct");

export interface OcrWorkerLike {
  setParameters(p: Record<string, string>): Promise<unknown>;
  recognize(image: Uint8Array): Promise<{ data: { text: string; confidence: number } }>;
  terminate(): Promise<unknown>;
}
type CreateWorker = (lang: string, oem: number, options: Record<string, unknown>) => Promise<OcrWorkerLike>;

export type OcrErrorCode = "worker_load_failed" | "wasm_unsupported" | "recognize_failed";

/** ข้อผิดพลาดของ OCR: message = รหัสเท่านั้น (ห้ามใส่พาธ/รูป/ค่าที่อ่านได้ และไม่เก็บ cause เดิม) */
export class OcrEngineError extends Error {
  constructor(readonly code: OcrErrorCode) {
    super(code);
    this.name = "OcrEngineError";
  }
}

/** บิตโค้ด WASM ขนาดเล็กที่ใช้คำสั่ง SIMD (v128) — ใช้ตรวจว่าเบราว์เซอร์รองรับ SIMD ก่อนโหลดไฟล์ core ที่ต้องใช้ SIMD */
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

function browserSupportsWasmSimd(): boolean {
  if (typeof WebAssembly === "undefined") return false;
  try {
    return typeof WebAssembly.validate !== "function" || WebAssembly.validate(SIMD_PROBE);
  } catch {
    return false;
  }
}

/**
 * แยกชนิดโดยไม่ส่งข้อความเดิมต่อ: "ไม่รองรับ" เฉพาะเมื่อไม่มี WebAssembly หรือ compile/link/SIMD ล้มจริง
 * อย่างอื่น (เช่น "both async and sync fetching of the wasm failed", Failed to fetch, 404) = โหลดไฟล์ไม่สำเร็จ ลองใหม่ได้
 * (ข้อความที่มีคำว่า wasm อย่างเดียวไม่พอ — core โยนข้อความแบบนั้นตอนเน็ตหลุดด้วย)
 */
// "simd" เปล่า ๆ ไม่นับ: เป็นชื่อไฟล์ tesseract-core-simd-lstm.wasm ที่โผล่ในข้อความโหลดไฟล์ไม่ได้ ต้องมาคู่คำที่บอกว่าชุดคำสั่ง/ฟีเจอร์ไม่รองรับ
const UNSUPPORTED_SIGNS = /compileerror|linkerror|simd[^\n]*(v128|unsupported|not (enabled|supported)|feature|validation)|(v128|unsupported|feature)[^\n]*simd|invalid (value|opcode|type)|validation|magic (word|number)/i;
function classifyLoadError(e: unknown): OcrErrorCode {
  if (typeof WebAssembly === "undefined") return "wasm_unsupported";
  const name = e instanceof Error ? e.name : "";
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  return UNSUPPORTED_SIGNS.test(name) || UNSUPPORTED_SIGNS.test(msg) ? "wasm_unsupported" : "worker_load_failed";
}

export interface OcrEngine {
  readCells(cells: Array<{ key: CellKey; image: PixelImage }>): Promise<CellRead[]>;
  dispose(): Promise<void>;
}

/** BMP 24 บิต (ไม่บีบอัด) — Tesseract/Leptonica อ่านได้โดยไม่ต้องใช้ canvas จึงใช้ได้ทั้งเบราว์เซอร์และ Node */
export function encodeBmp(img: PixelImage): Uint8Array {
  const { width, height } = img;
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const header = 54;
  const out = new Uint8Array(header + rowSize * height);
  const dv = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d;
  dv.setUint32(2, out.length, true);
  dv.setUint32(10, header, true);
  dv.setUint32(14, 40, true);
  dv.setInt32(18, width, true);
  dv.setInt32(22, height, true);
  dv.setUint16(26, 1, true);
  dv.setUint16(28, 24, true);
  dv.setUint32(34, rowSize * height, true);
  for (let y = 0; y < height; y++) {
    const rowStart = header + (height - 1 - y) * rowSize;
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4, d = rowStart + x * 3;
      out[d] = img.data[s + 2]; out[d + 1] = img.data[s + 1]; out[d + 2] = img.data[s];
    }
  }
  return out;
}

/**
 * ตรวจว่าไฟล์ที่ engine ต้องใช้ยังอยู่ (HEAD: ไม่ดึงเนื้อไฟล์ จึงไม่โหลด ~5 MB ซ้ำบนเบราว์เซอร์ที่แคชไม่ได้) — ได้ผลทันทีเมื่อ 404/เน็ตหลุด
 * ล้ม/ยกเลิกด้วย signal = โยน error
 */
export async function browserPreflight(urls: readonly string[], signal?: AbortSignal): Promise<void> {
  await Promise.all(
    urls.map(async (u) => {
      const r = await fetch(u, { method: "HEAD", cache: "no-cache", signal });
      if (!r.ok) throw new Error("preflight_failed");
    }),
  );
}

export interface OcrEngineOptions {
  /** ตรวจไฟล์ก่อนสร้าง worker; ค่าเริ่มต้น: browserPreflight เมื่อใช้ในเบราว์เซอร์จริง (ไม่ใช้เมื่อใส่ createWorker/nodeLangDir) */
  preflight?: (urls: readonly string[], signal?: AbortSignal) => Promise<void>;
  /** ยกเลิก/หมดเวลา: หยุด preflight (ไม่สร้าง worker ต่อ) */
  signal?: AbortSignal;
  createWorker?: CreateWorker;
  /** ใช้ใน Node เท่านั้น (ocr-eval/test:ocr): โฟลเดอร์ไฟล์ภาษาในดิสก์ — Node ใช้ worker/core จาก node_modules เอง */
  nodeLangDir?: string;
}

export async function createOcrEngine(opts: OcrEngineOptions = {}): Promise<OcrEngine> {
  if (!browserSupportsWasmSimd()) throw new OcrEngineError("wasm_unsupported"); // ก่อนโหลดไฟล์ 5 MB
  const preflight = opts.preflight ?? (opts.createWorker || opts.nodeLangDir ? undefined : browserPreflight);
  if (preflight) {
    try {
      await preflight([OCR_ASSET_PATHS.worker, OCR_ASSET_PATHS.core.replace(/\.js$/, ".wasm"), `${OCR_ASSET_PATHS.lang}/eng.traineddata.gz`], opts.signal);
    } catch {
      throw new OcrEngineError("worker_load_failed"); // ไม่เอาข้อความเดิมมา
    }
  }
  if (opts.signal?.aborted) throw new OcrEngineError("worker_load_failed");
  const create = opts.createWorker ?? ((await import("tesseract.js")).createWorker as unknown as CreateWorker);
  // errorHandler ของ Tesseract: ข้อผิดพลาดตอนโหลด core/.wasm/ภาษา มาทางนี้แล้ว promise ของ createWorker "ค้าง" ไม่ reject
  // (เช่น .wasm ได้ 404) → ใช้มันตัดสินทันทีโดยแปลงเป็นรหัสชนิด ไม่เก็บ/ส่งต่อข้อความดิบ (อาจมีพาธ/ค่าที่อ่านได้) และไม่ log
  let failLoad: (code: OcrErrorCode) => void = () => undefined;
  const loadFailed = new Promise<never>((_, reject) => { failLoad = (code) => reject(new OcrEngineError(code)); });
  loadFailed.catch(() => undefined); // กัน unhandled rejection เมื่อไม่มีใครรออยู่แล้ว
  const common = { cacheMethod: "none", logger: () => undefined, errorHandler: (e: unknown) => failLoad(classifyLoadError(e)) };
  // เบราว์เซอร์: OEM 1 = LSTM อย่างเดียว; workerBlobURL:false ให้ new Worker("/ocr/worker.min.js") ตรง ๆ (CSP worker-src 'self' พอ)
  let worker: OcrWorkerLike;
  let settled = false; // ล้มไปแล้ว: worker ที่เสร็จทีหลังต้องถูกปิด
  try {
    const creating = create("eng", 1, opts.nodeLangDir
      ? { ...common, langPath: opts.nodeLangDir }
      : { ...common, workerPath: OCR_ASSET_PATHS.worker, corePath: OCR_ASSET_PATHS.core, langPath: OCR_ASSET_PATHS.lang, workerBlobURL: false });
    creating.then((w) => { if (settled) void w.terminate().catch(() => undefined); }, () => undefined);
    worker = await Promise.race([creating, loadFailed]);
  } catch (e) {
    settled = true;
    throw e instanceof OcrEngineError ? e : new OcrEngineError(classifyLoadError(e));
  }
  failLoad = () => undefined; // โหลดเสร็จแล้ว: ข้อผิดพลาดหลังจากนี้มาทาง promise ของ recognize
  let whitelist = "";
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM_SINGLE_LINE, user_defined_dpi: "300" });
  } catch (e) {
    await worker.terminate().catch(() => undefined);
    throw new OcrEngineError(classifyLoadError(e));
  }

  return {
    async readCells(cells) {
      const out: CellRead[] = [];
      for (const { key, image } of cells) {
        const wanted = isPercent(key) ? WHITELIST_PERCENT : WHITELIST_DATETIME;
        if (wanted !== whitelist) {
          try {
            await worker.setParameters({ tessedit_pageseg_mode: PSM_SINGLE_LINE, tessedit_char_whitelist: wanted });
          } catch {
            throw new OcrEngineError("recognize_failed");
          }
          whitelist = wanted;
        }
        let data: { text: string; confidence: number };
        try {
          ({ data } = await worker.recognize(encodeBmp(image)));
        } catch {
          throw new OcrEngineError("recognize_failed");
        }
        out.push({ key, text: data.text.trim(), confidence: data.confidence });
      }
      return out;
    },
    async dispose() {
      await worker.terminate();
    },
  };
}
