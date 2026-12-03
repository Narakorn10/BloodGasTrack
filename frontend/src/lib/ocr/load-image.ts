// โหลดรูปจากไฟล์ที่ผู้ใช้เลือก → ImageData ในหน่วยความจำ (ไม่แตะ storage/เครือข่าย; ไม่สร้าง blob URL)
// EXIF: ให้เบราว์เซอร์หมุนเองด้วย createImageBitmap(..., { imageOrientation: "from-image" }) — รูปแนวตั้งจากมือถือจึงไม่ตะแคง
import type { PixelImage } from "./pixels";

export const MAX_SIDE = 2000;

export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export interface DecodedBitmap { readonly width: number; readonly height: number; close(): void }
/** แยกส่วนที่ต้องใช้เบราว์เซอร์ออก เพื่อเทสต์ได้ (ของจริงทดสอบใน Chromium) */
export interface ImageDecoder {
  decode(file: Blob, options: { imageOrientation: "from-image" }): Promise<DecodedBitmap>;
  draw(bitmap: DecodedBitmap, width: number, height: number): PixelImage;
}

export const browserDecoder: ImageDecoder = {
  decode: (file, options) => createImageBitmap(file, options),
  draw(bitmap, width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("no 2d context");
    ctx.drawImage(bitmap as ImageBitmap, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height);
    canvas.width = canvas.height = 0; // คืนหน่วยความจำของ canvas ทันที
    return data;
  },
};

export async function loadImage(file: Blob, decoder: ImageDecoder = browserDecoder): Promise<PixelImage> {
  let bitmap: DecodedBitmap;
  try {
    bitmap = await decoder.decode(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("image_decode_failed"); // ไม่เอา message เดิมมา (อาจมีชื่อไฟล์)
  }
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, MAX_SIDE);
    return decoder.draw(bitmap, width, height);
  } catch {
    throw new Error("image_decode_failed");
  } finally {
    bitmap.close();
  }
}
