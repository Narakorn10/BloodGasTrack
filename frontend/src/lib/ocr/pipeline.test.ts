import { describe, expect, it, vi } from "vitest";
import type { OcrEngine } from "./engine";
import { OCR_LAYOUT } from "./layout";
import { createImage } from "./pixels";
import { OcrEngineError } from "./engine";
import { READ_CELL_KEYS, readCellsFromImage, runOcr } from "./pipeline";

describe("readCellsFromImage", () => {
  const corners = [{ x: 10, y: 10 }, { x: 390, y: 10 }, { x: 390, y: 290 }, { x: 10, y: 290 }] as const;

  it("ส่งให้ OCR เฉพาะ 6 ช่องที่ใช้ (% และวันหมดอายุ ×3) — ไม่อ่าน % ขยะ/เวลา และส่งเฉพาะภาพช่องที่ตัดแล้ว", async () => {
    const readCells = vi.fn(async (cells: Array<{ key: string; image: { width: number; height: number } }>) =>
      cells.map((c) => ({ key: c.key, text: "1", confidence: 90 })));
    const engine = { readCells, dispose: vi.fn() } as unknown as OcrEngine;
    const out = await readCellsFromImage(createImage(400, 300, [150, 205, 240]), [...corners] as never, engine);
    const sent = readCells.mock.calls[0][0];
    expect(sent.map((c) => c.key)).toEqual([...READ_CELL_KEYS]);
    expect(READ_CELL_KEYS).toHaveLength(6);
    expect(READ_CELL_KEYS).not.toContain("wastePct");
    // ภาพที่ส่ง = ช่องเล็ก ๆ ที่เตรียมแล้ว ไม่ใช่ภาพเต็ม
    const full = OCR_LAYOUT.width * OCR_LAYOUT.height;
    for (const c of sent) expect(c.image.width * c.image.height).toBeLessThan(full / 4);
    expect(out).toHaveLength(6);
  });
});

describe("runOcr", () => {
  const corners = [{ x: 10, y: 10 }, { x: 390, y: 10 }, { x: 390, y: 290 }, { x: 10, y: 290 }] as const;
  const img = createImage(400, 300, [150, 205, 240]);
  const okEngine = () => ({
    readCells: vi.fn(async (cells: Array<{ key: string }>) => cells.map((c) => ({ key: c.key, text: "1", confidence: 90 }))),
    dispose: vi.fn(async () => undefined),
  });

  it("สำเร็จ: คืนผลดิบ 6 ช่อง + ภาพประกอบแถบสถานะ (ไม่ใช่ภาพเต็ม) และ dispose เสมอ", async () => {
    const engine = okEngine();
    const out = await runOcr(img, [...corners] as never, { createEngine: async () => engine as never });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.cells).toHaveLength(6);
    expect(out.evidence.width * out.evidence.height).toBeLessThan((OCR_LAYOUT.width * OCR_LAYOUT.height) / 4);
    expect(engine.dispose).toHaveBeenCalledTimes(1);
  });

  it("กรอบเสีย (solveHomography โยน) → bad_corners โดยไม่สร้าง engine เลย", async () => {
    const createEngine = vi.fn();
    const bad = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];
    const out = await runOcr(img, bad as never, { createEngine });
    expect(out).toEqual({ ok: false, failure: "bad_corners" });
    expect(createEngine).not.toHaveBeenCalled();
  });

  it.each(["worker_load_failed", "wasm_unsupported", "recognize_failed"] as const)("OcrEngineError(%s) ตอนสร้าง → unsupported", async (code) => {
    const out = await runOcr(img, [...corners] as never, { createEngine: async () => { throw new OcrEngineError(code); } });
    expect(out).toEqual({ ok: false, failure: "unsupported" });
  });

  it("recognize ล้ม → unsupported และ dispose ยังถูกเรียก", async () => {
    const engine = okEngine();
    engine.readCells.mockRejectedValue(new OcrEngineError("recognize_failed"));
    const out = await runOcr(img, [...corners] as never, { createEngine: async () => engine as never });
    expect(out).toEqual({ ok: false, failure: "unsupported" });
    expect(engine.dispose).toHaveBeenCalledTimes(1);
  });

  it("error อื่น → failed (ไม่เอา message ใส่ผลลัพธ์)", async () => {
    const engine = okEngine();
    engine.readCells.mockRejectedValue(new Error("secret 81"));
    const out = await runOcr(img, [...corners] as never, { createEngine: async () => engine as never });
    expect(out).toEqual({ ok: false, failure: "failed" });
    expect(JSON.stringify(out)).not.toContain("81");
  });

  it("เกินเวลา → timeout และ dispose", async () => {
    const engine = okEngine();
    engine.readCells.mockReturnValue(new Promise(() => undefined));
    const out = await runOcr(img, [...corners] as never, { createEngine: async () => engine as never, timeoutMs: 20 });
    expect(out).toEqual({ ok: false, failure: "timeout" });
    expect(engine.dispose).toHaveBeenCalledTimes(1);
  });

  it("เกินเวลาระหว่างโหลด engine แล้ว engine เสร็จทีหลัง → ถูกปิดทิ้ง ไม่ค้าง", async () => {
    const engine = okEngine();
    let release!: () => void;
    const slow = new Promise<typeof engine>((r) => { release = () => r(engine); });
    const out = await runOcr(img, [...corners] as never, { createEngine: () => slow as never, timeoutMs: 20 });
    expect(out).toEqual({ ok: false, failure: "timeout" });
    release();
    await new Promise((r) => setTimeout(r, 0));
    expect(engine.dispose).toHaveBeenCalledTimes(1);
  });

  it("dispose ล้มก็ไม่ทำให้ผลที่อ่านได้หาย", async () => {
    const engine = okEngine();
    engine.dispose.mockRejectedValue(new Error("x"));
    const out = await runOcr(img, [...corners] as never, { createEngine: async () => engine as never });
    expect(out.ok).toBe(true);
  });
});
