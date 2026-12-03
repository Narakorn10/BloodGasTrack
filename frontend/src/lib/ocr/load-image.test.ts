import { describe, expect, it, vi } from "vitest";
import { fitWithin, loadImage, MAX_SIDE, type ImageDecoder } from "./load-image";

describe("fitWithin", () => {
  it("ย่อด้านยาวให้ ≤ 2000 px คงสัดส่วน และไม่ขยายรูปเล็ก", () => {
    expect(fitWithin(4000, 3000, MAX_SIDE)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(3000, 4000, MAX_SIDE)).toEqual({ width: 1500, height: 2000 });
    expect(fitWithin(800, 600, MAX_SIDE)).toEqual({ width: 800, height: 600 });
  });
});

describe("loadImage", () => {
  const fakeDecoder = (w: number, h: number) => {
    const close = vi.fn();
    const decoder: ImageDecoder = {
      decode: vi.fn(async () => ({ width: w, height: h, close })),
      draw: vi.fn((_bmp, width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height })),
    };
    return { decoder, close };
  };

  it("ให้เบราว์เซอร์หมุนตาม EXIF (imageOrientation: from-image) แล้วย่อก่อนทำอย่างอื่น และปิด bitmap", async () => {
    const { decoder, close } = fakeDecoder(4032, 3024);
    const file = new Blob(["x"]);
    const img = await loadImage(file, decoder);
    expect(decoder.decode).toHaveBeenCalledWith(file, { imageOrientation: "from-image" });
    expect(img.width).toBe(2000);
    expect(img.height).toBe(1500);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("ขนาดหลังหมุนเป็นตัวกำหนด (bitmap แนวตั้งหลังหมุนแล้ว → ภาพแนวตั้ง)", async () => {
    const { decoder } = fakeDecoder(3024, 4032);
    const img = await loadImage(new Blob(["x"]), decoder);
    expect([img.width, img.height]).toEqual([1500, 2000]);
  });

  it("decode ล้ม (ไฟล์ไม่ใช่รูป) → โยน error ที่มีแต่รหัส ไม่มีชื่อไฟล์", async () => {
    const decoder: ImageDecoder = { decode: async () => { throw new Error("secret-name.jpg broken"); }, draw: vi.fn() };
    await expect(loadImage(new Blob(["x"]), decoder)).rejects.toThrow(/^image_decode_failed$/);
  });

  it("ปิด bitmap แม้วาดไม่สำเร็จ", async () => {
    const { decoder, close } = fakeDecoder(100, 100);
    decoder.draw = () => { throw new Error("boom"); };
    await expect(loadImage(new Blob(["x"]), decoder)).rejects.toThrow("image_decode_failed");
    expect(close).toHaveBeenCalled();
  });
});
