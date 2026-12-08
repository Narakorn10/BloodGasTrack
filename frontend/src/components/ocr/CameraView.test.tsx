// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { frameQuad, nearFrame, type CameraDeps } from "@/lib/ocr/camera";
import { OcrCapture } from "./OcrCapture";

const image = { width: 1200, height: 1600, data: new Uint8ClampedArray(1200 * 1600 * 4) };

function fakeCamera(over: Partial<CameraDeps> = {}) {
  const stop = vi.fn();
  const camera: CameraDeps = {
    available: () => true,
    open: vi.fn(async () => ({ getTracks: () => [{ stop }] }) as unknown as MediaStream),
    grab: vi.fn(() => image),
    ...over,
  };
  return { camera, stop };
}

const open = (camera: CameraDeps) => {
  render(<OcrCapture onRead={vi.fn()} deps={{ camera, isSupported: () => true, guess: () => null }} />);
  fireEvent.click(screen.getByRole("button", { name: "ถ่ายรูปหน้าจอ" }));
};

const videoReady = () => {
  const video = screen.getByLabelText("ภาพจากกล้อง");
  Object.defineProperty(video, "videoWidth", { value: 1200, configurable: true });
  Object.defineProperty(video, "videoHeight", { value: 1600, configurable: true });
  fireEvent.loadedMetadata(video);
};

beforeAll(() => {
  HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as never;
});
afterEach(cleanup);

describe("กรอบเล็ง", () => {
  it("เป็น 4:3 อยู่กลางภาพ ทั้งแนวตั้งและแนวนอน", () => {
    for (const [w, h] of [[1200, 1600], [1920, 1080]]) {
      const [tl, tr, br] = frameQuad(w, h);
      expect((tr.x - tl.x) / (br.y - tr.y)).toBeCloseTo(4 / 3);
      expect(tl.x + tr.x).toBeCloseTo(w);
      expect(tl.y + br.y).toBeCloseTo(h);
    }
  });

  it("รับมุมที่เดาได้เฉพาะเมื่อใกล้กรอบ", () => {
    const frame = frameQuad(1200, 1600);
    const shift = (d: number) => frame.map((p) => ({ x: p.x + d, y: p.y })) as typeof frame;
    expect(nearFrame(shift(50), frame)).toBe(true);
    expect(nearFrame(shift(200), frame)).toBe(false);
  });
});

describe("กล้องในแอป", () => {
  it("แสดงกรอบ ถ่าย แล้วไปหน้าวางมุม และปิดกล้อง", async () => {
    const { camera, stop } = fakeCamera();
    open(camera);
    expect(screen.getByRole("button", { name: "กำลังเปิดกล้อง…" })).toHaveProperty("disabled", true);
    await waitFor(() => expect(camera.open).toHaveBeenCalled());
    videoReady();
    expect(screen.getByTestId("aim-frame")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "ถ่าย" }));
    expect(screen.getByRole("button", { name: /ใช้กรอบนี้/ })).toBeTruthy();
    expect(stop).toHaveBeenCalled();
  });

  it("ยกเลิกแล้วปิดกล้อง", async () => {
    const { camera, stop } = fakeCamera();
    open(camera);
    await waitFor(() => expect(camera.open).toHaveBeenCalled());
    await Promise.resolve();
    fireEvent.click(screen.getByRole("button", { name: "ยกเลิก" }));
    expect(stop).toHaveBeenCalled();
  });

  it("ปิดหน้าก่อนกล้องเปิดเสร็จ ก็ยังปิดกล้อง", async () => {
    const stop = vi.fn();
    let resolve!: (s: MediaStream) => void;
    const { camera } = fakeCamera({ open: () => new Promise<MediaStream>((r) => (resolve = r)) });
    open(camera);
    fireEvent.click(screen.getByRole("button", { name: "ยกเลิก" }));
    resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    await waitFor(() => expect(stop).toHaveBeenCalled());
  });

  it("ไม่อนุญาตกล้อง = บอกและให้ใช้กล้องของเครื่อง", async () => {
    const { camera } = fakeCamera({ open: async () => Promise.reject(new Error("NotAllowedError")) });
    open(camera);
    expect((await screen.findByRole("alert")).textContent).toContain("เปิดกล้องในแอปไม่ได้");
    expect(screen.getByText("ใช้กล้องของเครื่อง")).toBeTruthy();
  });
});
