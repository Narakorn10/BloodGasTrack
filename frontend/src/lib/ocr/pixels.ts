// ภาพแบบ RGBA ที่ใช้ร่วมกันทั้งในเบราว์เซอร์และ Node (ImageData ของเบราว์เซอร์ใช้แทนได้เพราะโครงสร้างตรงกัน)
export interface PixelImage { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number }

export function createImage(width: number, height: number, fill?: readonly [number, number, number]): { data: Uint8ClampedArray; width: number; height: number } {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fill ? fill[0] : 0;
    data[i * 4 + 1] = fill ? fill[1] : 0;
    data[i * 4 + 2] = fill ? fill[2] : 0;
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
}

/** ค่าสีที่ตำแหน่งต่อเนื่อง (x,y) โดยจุดกึ่งกลางพิกเซล i อยู่ที่ i+0.5; นอกภาพใช้ค่าขอบ */
export function sampleBilinear(img: PixelImage, x: number, y: number, out: number[]): void {
  const fx = Math.min(Math.max(x - 0.5, 0), img.width - 1);
  const fy = Math.min(Math.max(y - 0.5, 0), img.height - 1);
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const x1 = Math.min(x0 + 1, img.width - 1), y1 = Math.min(y0 + 1, img.height - 1);
  const tx = fx - x0, ty = fy - y0;
  for (let c = 0; c < 3; c++) {
    const a = img.data[(y0 * img.width + x0) * 4 + c], b = img.data[(y0 * img.width + x1) * 4 + c];
    const d = img.data[(y1 * img.width + x0) * 4 + c], e = img.data[(y1 * img.width + x1) * 4 + c];
    out[c] = (a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty;
  }
}
