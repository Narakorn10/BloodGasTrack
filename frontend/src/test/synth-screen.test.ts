import { describe, expect, it } from "vitest";
import { guessScreenCorners } from "@/lib/ocr/image";
import { OCR_LAYOUT } from "@/lib/ocr/layout";
import { cropCell, warpToLayout } from "@/lib/ocr/image";
import { encodeJpeg, photographScreen, renderScreen, rotateCcw } from "./synth-screen";
import { decode } from "jpeg-js";

describe("รูปสังเคราะห์หน้าจอ (ใช้ในเทสต์ — ไม่ใช่รูปจริง)", () => {
  const screen = renderScreen({ washPct: "57", washDate: "15.12" });
  const quad = [{ x: 220, y: 180 }, { x: 1350, y: 120 }, { x: 1390, y: 980 }, { x: 180, y: 1010 }] as const;
  const photo = photographScreen(screen, [...quad] as never, 1600, 1200);

  it("ระบบเดากรอบจอจากภาพนี้ได้ใกล้กรอบจริง และแปลงกลับตรงได้พิกเซลที่มีตัวเลข", () => {
    const g = guessScreenCorners(photo)!;
    expect(g).not.toBeNull();
    g.forEach((p, i) => { expect(Math.hypot(p.x - quad[i].x, p.y - quad[i].y)).toBeLessThan(40); });
    const warped = warpToLayout(photo, [...quad] as never);
    const cell = cropCell(warped, "washPct");
    let dark = 0;
    for (let i = 0; i < cell.data.length; i += 4) if (cell.data[i] < 100) dark++;
    expect(dark).toBeGreaterThan(40); // มีเส้นตัวเลขในช่อง
    expect(OCR_LAYOUT.width).toBe(1000);
  });

  it("JPEG + EXIF: ข้อมูลภาพถอดรหัสได้ และ rotateCcw สลับด้านกว้าง/สูง", () => {
    const stored = rotateCcw(photo);
    expect([stored.width, stored.height]).toEqual([1200, 1600]);
    const jpg = encodeJpeg(stored, 6);
    const dec = decode(jpg, { useTArray: true });
    expect([dec.width, dec.height]).toEqual([1200, 1600]);
    // แท็ก EXIF Orientation=6 อยู่ในไฟล์
    const text = Buffer.from(jpg.subarray(0, 64)).toString("latin1");
    expect(text).toContain("Exif");
  });
});
