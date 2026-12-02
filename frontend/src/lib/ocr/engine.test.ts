import { describe, expect, it, vi } from "vitest";
import { createImage } from "./pixels";
import { createOcrEngine, encodeBmp, OcrEngineError, OCR_ASSET_PATHS } from "./engine";

function fakeWorker(texts: Record<string, { text: string; confidence: number }> = {}) {
  const calls: { params: Record<string, string>[]; images: Uint8Array[] } = { params: [], images: [] };
  let current: Record<string, string> = {};
  let n = 0;
  const worker = {
    setParameters: vi.fn(async (p: Record<string, string>) => { current = { ...current, ...p }; calls.params.push({ ...current }); }),
    recognize: vi.fn(async (img: Uint8Array) => {
      calls.images.push(img);
      const r = Object.values(texts)[n++] ?? { text: "", confidence: 0 };
      return { data: { text: r.text + "\n", confidence: r.confidence } };
    }),
    terminate: vi.fn(async () => undefined),
  };
  return { worker, calls };
}

describe("createOcrEngine", () => {
  it("ตั้ง workerPath/corePath/langPath เป็นไฟล์ในเว็บเอง (/ocr/...) ไม่มี URL ภายนอก และปิดแคช IndexedDB", async () => {
    const { worker } = fakeWorker();
    const create = vi.fn(async () => worker);
    await createOcrEngine({ createWorker: create as never });
    expect(create).toHaveBeenCalledTimes(1);
    const [lang, , options] = create.mock.calls[0] as unknown as [string, number, Record<string, unknown>];
    expect(lang).toBe("eng");
    for (const k of ["workerPath", "corePath", "langPath"]) {
      expect(String(options[k])).toMatch(/^\/ocr(\/|$)/);
      expect(String(options[k])).not.toMatch(/https?:|\/\//);
    }
    expect(options.cacheMethod).toBe("none"); // ไม่เขียน IndexedDB
    expect(options.workerBlobURL).toBe(false); // กัน importScripts ใน blob ที่ใช้ path สัมพัทธ์ไม่ได้
    expect(OCR_ASSET_PATHS.worker).toBe("/ocr/worker.min.js");
  });

  it("อ่านช่อง: ตั้ง whitelist ตัวเลขสำหรับ % และ ตัวเลข ./: สำหรับวันที่ และคืน CellRead", async () => {
    const { worker, calls } = fakeWorker({ a: { text: "57", confidence: 91.2 }, b: { text: "15.12", confidence: 88 } });
    const engine = await createOcrEngine({ createWorker: (async () => worker) as never });
    const img = createImage(20, 10, [255, 255, 255]);
    const out = await engine.readCells([{ key: "washPct", image: img }, { key: "washDate", image: img }]);
    expect(out).toEqual([
      { key: "washPct", text: "57", confidence: 91.2 },
      { key: "washDate", text: "15.12", confidence: 88 },
    ]);
    expect(calls.params.some((p) => p.tessedit_char_whitelist === "0123456789")).toBe(true);
    expect(calls.params.some((p) => p.tessedit_char_whitelist === "0123456789./:")).toBe(true);
    expect(calls.params.every((p) => p.tessedit_pageseg_mode === "7")).toBe(true);
    // ภาพที่ส่งให้ OCR เป็น BMP
    expect(String.fromCharCode(calls.images[0][0], calls.images[0][1])).toBe("BM");
  });

  it("ผลลัพธ์เรียงตามลำดับที่ขอ แม้ช่องต่างชนิดสลับกัน", async () => {
    const { worker } = fakeWorker({ a: { text: "1", confidence: 90 }, b: { text: "2", confidence: 90 }, c: { text: "3", confidence: 90 } });
    const engine = await createOcrEngine({ createWorker: (async () => worker) as never });
    const img = createImage(8, 8, [255, 255, 255]);
    const out = await engine.readCells([{ key: "washPct", image: img }, { key: "washDate", image: img }, { key: "qcPct", image: img }]);
    expect(out.map((c) => c.key)).toEqual(["washPct", "washDate", "qcPct"]);
  });

  it("dispose() เรียก worker.terminate()", async () => {
    const { worker } = fakeWorker();
    const engine = await createOcrEngine({ createWorker: (async () => worker) as never });
    await engine.dispose();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("OCR ล้ม → โยน error โดยไม่มีข้อความที่อ่านได้/ภาพใน error", async () => {
    const { worker } = fakeWorker();
    worker.recognize.mockRejectedValueOnce(new Error("boom"));
    const engine = await createOcrEngine({ createWorker: (async () => worker) as never });
    await expect(engine.readCells([{ key: "washPct", image: createImage(4, 4) }])).rejects.toThrow();
  });
});

describe("encodeBmp", () => {
  it("หัว BMP ถูกต้อง: ขนาด ความกว้าง/สูง 24 บิต และพิกเซลเรียง BGR จากล่างขึ้นบน", () => {
    const img = createImage(3, 2, [0, 0, 0]);
    img.data[0] = 10; img.data[1] = 20; img.data[2] = 30; // (0,0) บนซ้าย
    const bmp = encodeBmp(img);
    const dv = new DataView(bmp.buffer, bmp.byteOffset, bmp.byteLength);
    expect(dv.getUint32(2, true)).toBe(bmp.length);
    expect(dv.getInt32(18, true)).toBe(3);
    expect(dv.getInt32(22, true)).toBe(2);
    expect(dv.getUint16(28, true)).toBe(24);
    const rowSize = 12; // 3*3=9 → ปัดเป็น 12
    const topRowStart = dv.getUint32(10, true) + rowSize; // แถวบนอยู่ท้ายไฟล์
    expect([bmp[topRowStart], bmp[topRowStart + 1], bmp[topRowStart + 2]]).toEqual([30, 20, 10]);
  });
});

describe("ข้อผิดพลาดของ engine (แยกชนิดได้ ไม่มีพาธ/ค่าที่อ่านใน message)", () => {
  const SECRET = "/home/someone/ocr-samples/img_81.jpg";

  it("สร้าง worker ไม่ได้ → OcrEngineError code=worker_load_failed และ message มีแต่รหัส", async () => {
    const create = async () => { throw new Error(`Failed to fetch ${SECRET}`); };
    const err = await createOcrEngine({ createWorker: create as never }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OcrEngineError);
    expect((err as OcrEngineError).code).toBe("worker_load_failed");
    expect((err as OcrEngineError).message).toBe("worker_load_failed");
    expect((err as OcrEngineError).cause).toBeUndefined();
  });

  it("เบราว์เซอร์ไม่รองรับ WASM/SIMD → code=wasm_unsupported", async () => {
    const create = async () => { throw new Error("WebAssembly.instantiate(): SIMD unsupported"); };
    const err = await createOcrEngine({ createWorker: create as never }).catch((e: unknown) => e);
    expect((err as OcrEngineError).code).toBe("wasm_unsupported");
    expect((err as OcrEngineError).message).toBe("wasm_unsupported");
  });

  it.each([
    ["both async and sync fetching of the wasm failed"],
    ["failed to asynchronously prepare wasm: TypeError: Failed to fetch"],
    ["failed to asynchronously prepare wasm: RuntimeError: NetworkError when attempting to fetch resource."],
    ["Failed to execute 'importScripts' on 'WorkerGlobalScope': 404"],
    ["failed to load wasm binary file at 'tesseract-core-simd-lstm.wasm'"],
    ["Aborting(both async and sync fetching of the wasm failed) tesseract-core-simd-lstm.js"],
  ])("ไฟล์ .wasm/worker โหลดไม่ได้เพราะเน็ต/404 (%s) → worker_load_failed ไม่ใช่ 'ไม่รองรับ'", async (msg) => {
    const err = await createOcrEngine({ createWorker: (async () => { throw new Error(msg); }) as never }).catch((e: unknown) => e);
    expect((err as OcrEngineError).code).toBe("worker_load_failed");
  });

  it.each([
    ["failed to asynchronously prepare wasm: CompileError: WebAssembly.instantiate(): invalid value type 0x7b"],
    ["WebAssembly.instantiate(): Compiling function #3 failed: SIMD support is not enabled"],
    ["LinkError: WebAssembly.Instance(): Import #0 module=\"env\" function=\"x\" error: function import requires a callable"],
  ])("compile/link/SIMD ล้ม (%s) → wasm_unsupported", async (msg) => {
    const err = await createOcrEngine({ createWorker: (async () => { throw new Error(msg); }) as never }).catch((e: unknown) => e);
    expect((err as OcrEngineError).code).toBe("wasm_unsupported");
  });

  it("error ที่มีชื่อชนิด CompileError → wasm_unsupported แม้ข้อความไม่บอก", async () => {
    const e = Object.assign(new Error("boom"), { name: "CompileError" });
    const err = await createOcrEngine({ createWorker: (async () => { throw e; }) as never }).catch((x: unknown) => x);
    expect((err as OcrEngineError).code).toBe("wasm_unsupported");
  });

  it("ตรวจ SIMD ล่วงหน้า: WebAssembly.validate บอกไม่รองรับ → wasm_unsupported โดยไม่สร้าง worker/ไม่โหลดไฟล์ 5 MB", async () => {
    const create = vi.fn();
    const spy = vi.spyOn(WebAssembly, "validate").mockReturnValue(false);
    try {
      const err = await createOcrEngine({ createWorker: create as never }).catch((x: unknown) => x);
      expect((err as OcrEngineError).code).toBe("wasm_unsupported");
      expect(create).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("Tesseract รายงานข้อผิดพลาดตอนโหลดผ่าน errorHandler แล้ว promise ค้าง (เช่น .wasm 404) → engine ต้องล้มทันที ไม่รอ timeout", async () => {
    const create = vi.fn((_l: string, _o: number, opts: { errorHandler: (e: unknown) => void }) => {
      setTimeout(() => opts.errorHandler(new Error("both async and sync fetching of the wasm failed")), 5);
      return new Promise(() => undefined); // ค้างตลอดกาลเหมือนของจริง
    });
    const err = await createOcrEngine({ createWorker: create as never }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OcrEngineError);
    expect((err as OcrEngineError).code).toBe("worker_load_failed");
  });

  it("errorHandler ตอนโหลดที่เป็น compile/SIMD error → wasm_unsupported", async () => {
    const create = (_l: string, _o: number, opts: { errorHandler: (e: unknown) => void }) => {
      setTimeout(() => opts.errorHandler("CompileError: WebAssembly.instantiate(): invalid opcode"), 5);
      return new Promise(() => undefined);
    };
    const err = await createOcrEngine({ createWorker: create as never }).catch((e: unknown) => e);
    expect((err as OcrEngineError).code).toBe("wasm_unsupported");
  });

  it("worker ที่เสร็จทีหลังหลังล้มไปแล้ว ถูก terminate ทิ้ง (ไม่ค้าง)", async () => {
    const { worker } = fakeWorker();
    let finish!: () => void;
    const create = (_l: string, _o: number, opts: { errorHandler: (e: unknown) => void }) => {
      setTimeout(() => opts.errorHandler(new Error("Failed to fetch")), 5);
      return new Promise((r) => { finish = () => r(worker); });
    };
    await createOcrEngine({ createWorker: create as never }).catch(() => undefined);
    finish();
    await new Promise((r) => setTimeout(r, 0));
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("ตรวจไฟล์ก่อนสร้าง worker (preflight): ไฟล์ใดโหลดไม่ได้ → worker_load_failed ทันที ไม่สร้าง worker", async () => {
    const create = vi.fn();
    const preflight = vi.fn(async () => { throw new Error("404 secret-path"); });
    const err = await createOcrEngine({ createWorker: create as never, preflight }).catch((e: unknown) => e);
    expect((err as OcrEngineError).code).toBe("worker_load_failed");
    expect((err as OcrEngineError).message).toBe("worker_load_failed");
    expect(create).not.toHaveBeenCalled();
  });

  it("preflight ตรวจ 3 ไฟล์ที่ต้องใช้ (worker, .wasm ข้างไฟล์ core, ภาษา) จากเว็บตัวเองเท่านั้น", async () => {
    const preflight = vi.fn(async () => undefined);
    const { worker } = fakeWorker();
    await createOcrEngine({ createWorker: (async () => worker) as never, preflight });
    expect(preflight).toHaveBeenCalledWith(["/ocr/worker.min.js", "/ocr/tesseract-core-simd-lstm.wasm", "/ocr/eng.traineddata.gz"], undefined);
  });

  it("browserPreflight: ใช้ HEAD (ไม่ดึงเนื้อไฟล์ 2.9 MB ซ้ำ); ไม่ ok (404) หรือเครือข่ายล้ม → โยน; ok ทั้งหมด → ผ่าน", async () => {
    const { browserPreflight } = await import("./engine");
    const buf = vi.fn();
    const good = vi.fn(async () => ({ ok: true, arrayBuffer: buf }));
    vi.stubGlobal("fetch", good);
    await expect(browserPreflight(["/a", "/b"])).resolves.toBeUndefined();
    expect(good).toHaveBeenCalledWith("/a", expect.objectContaining({ method: "HEAD" }));
    expect(buf).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (u === "/b" ? { ok: false, status: 404 } : { ok: true })));
    await expect(browserPreflight(["/a", "/b"])).rejects.toThrow();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(browserPreflight(["/a"])).rejects.toThrow();
    vi.unstubAllGlobals();
  });

  it("browserPreflight รับ AbortSignal: ส่งต่อให้ fetch และหยุดเมื่อถูกยกเลิก", async () => {
    const { browserPreflight } = await import("./engine");
    const ac = new AbortController();
    const f = vi.fn((_u: string, init: { signal?: AbortSignal }) => new Promise((_, rej) => init.signal?.addEventListener("abort", () => rej(new DOMException("a", "AbortError")))));
    vi.stubGlobal("fetch", f);
    const p = browserPreflight(["/a"], ac.signal);
    ac.abort();
    await expect(p).rejects.toThrow();
    expect(f.mock.calls[0][1].signal).toBe(ac.signal);
    vi.unstubAllGlobals();
  });

  it("createOcrEngine ส่ง signal ให้ preflight และยกเลิกแล้วไม่สร้าง worker", async () => {
    const ac = new AbortController();
    const create = vi.fn();
    const preflight = vi.fn(async (_u: readonly string[], s?: AbortSignal) => { expect(s).toBe(ac.signal); ac.abort(); throw new Error("x"); });
    await createOcrEngine({ createWorker: create as never, preflight, signal: ac.signal }).catch(() => undefined);
    expect(create).not.toHaveBeenCalled();
  });

  it("recognize ล้ม → recognize_failed (ไม่เอาข้อความเดิมที่อาจมีค่าที่อ่านมาใส่) และ worker ยังถูก terminate ได้", async () => {
    const { worker } = fakeWorker();
    worker.recognize.mockRejectedValueOnce(new Error(`bad text "81" at ${SECRET}`));
    const engine = await createOcrEngine({ createWorker: (async () => worker) as never });
    const err = await engine.readCells([{ key: "washPct", image: createImage(8, 8, [255, 255, 255]) }]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OcrEngineError);
    expect((err as OcrEngineError).code).toBe("recognize_failed");
    expect(String((err as Error).message)).not.toMatch(/81|ocr-samples|jpg/);
    await engine.dispose();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("errorHandler ที่ส่งให้ Tesseract ไม่ log และไม่โยนข้อความดิบ", async () => {
    const { worker } = fakeWorker();
    const create = vi.fn(async () => worker);
    await createOcrEngine({ createWorker: create as never });
    const opts = (create.mock.calls[0] as unknown as [string, number, { errorHandler: (e: unknown) => void }])[2];
    const spies = (["log", "error", "warn"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    expect(() => opts.errorHandler(new Error(SECRET))).not.toThrow();
    spies.forEach((sp) => { expect(sp).not.toHaveBeenCalled(); sp.mockRestore(); });
  });
});

