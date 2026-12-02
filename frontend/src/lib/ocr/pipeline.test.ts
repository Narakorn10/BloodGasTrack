import { describe, expect, it, vi } from "vitest";
import type { OcrEngine } from "./engine";
import { OCR_LAYOUT } from "./layout";
import { createImage } from "./pixels";
import { READ_CELL_KEYS, readCellsFromImage } from "./pipeline";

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
