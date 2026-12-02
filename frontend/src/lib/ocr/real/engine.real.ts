// เทสต์ที่รัน Tesseract จริง (หนักสำหรับเครื่อง 2 คอร์) — รันด้วย `npm run test:ocr` เท่านั้น ไม่อยู่ใน `npm test`
// ภาพสร้างเองจากฟอนต์เส้น (src/test/synth-screen.ts — ไม่ใช้รูปจริง ไม่ใช้ canvas)
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOcrEngine, type OcrEngine } from "../engine";
import { renderText as render } from "../../../test/synth-screen";
import { preprocessCell } from "../preprocess";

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
