// กล้องในแอปพร้อมกรอบเล็ง — ภาพอยู่ในหน่วยความจำเท่านั้น (ไม่แตะ storage/เครือข่าย)
import type { Quad } from "./homography";
import { fitWithin, MAX_SIDE } from "./load-image";
import type { PixelImage } from "./pixels";

const FRAME_ASPECT = 4 / 3; // สัดส่วนจอเครื่อง
const FRAME_FILL = 0.9; // กรอบกินด้านที่จำกัด 90% เหลือขอบให้ลากมุมแก้ได้
const SNAP_RATIO = 0.1; // มุมที่ระบบเดา ห่างกรอบเล็งไม่เกิน 10% ของความกว้างกรอบ = เชื่อได้

/** กรอบเล็งกลางภาพ ใช้ทั้งวาดทับภาพสด และเป็นมุมเริ่มต้นของรูปที่ถ่าย */
export function frameQuad(width: number, height: number): Quad {
  let w = width * FRAME_FILL, h = w / FRAME_ASPECT;
  if (h > height * FRAME_FILL) { h = height * FRAME_FILL; w = h * FRAME_ASPECT; }
  const x0 = (width - w) / 2, y0 = (height - h) / 2;
  return [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h }];
}

/** ใช้มุมที่ระบบเดาเฉพาะเมื่อใกล้กรอบเล็งทั้ง 4 มุม (กันเดาไปจับวัตถุอื่น) */
export function nearFrame(guess: Quad, frame: Quad): boolean {
  const limit = (frame[1].x - frame[0].x) * SNAP_RATIO;
  return guess.every((p, i) => Math.hypot(p.x - frame[i].x, p.y - frame[i].y) <= limit);
}

export interface CameraDeps {
  available: () => boolean;
  open: () => Promise<MediaStream>;
  /** ตัดเฟรมปัจจุบันของวิดีโอเป็นภาพ */
  grab: (video: HTMLVideoElement) => PixelImage;
}

export const browserCamera: CameraDeps = {
  available: () => typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function",
  open: () =>
    navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } },
    }),
  grab(video) {
    const { width, height } = fitWithin(video.videoWidth, video.videoHeight, MAX_SIDE);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("no 2d context");
    ctx.drawImage(video, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height);
    canvas.width = canvas.height = 0;
    return data;
  },
};
