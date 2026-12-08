import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Quad } from "@/lib/ocr/homography";
import type { OcrOutcome } from "@/lib/ocr/pipeline";
import { createImage } from "@/lib/ocr/pixels";
import { browserCamera } from "@/lib/ocr/camera";
import { OcrCapture, UNSUPPORTED_MESSAGE, type OcrCaptureDeps } from "./OcrCapture";

const img = createImage(400, 300, [150, 205, 240]);
const goodGuess: Quad = [{ x: 40, y: 30 }, { x: 360, y: 30 }, { x: 360, y: 270 }, { x: 40, y: 270 }];
const evidence = createImage(8, 4);
const cells = [{ key: "washPct" as const, text: "81", confidence: 90 }];

let getContext: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: vi.fn(), drawImage: vi.fn(), clearRect: vi.fn(),
  } as never);
});
afterEach(() => getContext.mockRestore());

function setup(over: Partial<OcrCaptureDeps> = {}) {
  const onRead = vi.fn();
  const deps: OcrCaptureDeps = {
    loadImage: vi.fn(async () => img),
    guess: vi.fn(() => goodGuess),
    run: vi.fn(async (): Promise<OcrOutcome> => ({ ok: true, cells, evidence })),
    isSupported: () => true,
    camera: browserCamera,
    ...over,
  };
  const view = render(<OcrCapture onRead={onRead} deps={deps} />);
  const input = () => view.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const pick = () => userEvent.setup().upload(input(), new File(["x"], "p.jpg", { type: "image/jpeg" }));
  return { onRead, deps, input, pick, ...view };
}

describe("OcrCapture", () => {
  it("ปุ่มถ่ายรูปเปิดกล้องหลัง (capture=environment, accept=image/*) และมีข้อความบอกว่าไม่ส่งรูปออก/กรอกเองได้", () => {
    const { input } = setup();
    expect(input().getAttribute("capture")).toBe("environment");
    expect(input().accept).toBe("image/*");
    expect(screen.getByText("ถ่ายรูปหน้าจอ")).toBeTruthy();
    expect(screen.getByText(/ไม่เก็บรูป/)).toBeTruthy();
  });

  it("มีปุ่ม 'เลือกรูปจากคลังรูปภาพ' (ไม่มี capture จึงเปิดคลังรูปได้บน iOS) และเลือกจากคลังแล้วเข้าขั้นวางกรอบเหมือนถ่ายรูป", async () => {
    const { container, deps } = setup();
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]');
    expect(inputs).toHaveLength(2);
    const gallery = inputs[1];
    expect(gallery.hasAttribute("capture")).toBe(false);
    expect(gallery.accept).toBe("image/*");
    expect(screen.getByText("เลือกรูปจากคลังรูปภาพ")).toBeTruthy();
    await userEvent.setup().upload(gallery, new File(["x"], "g.jpg", { type: "image/jpeg" }));
    expect(await screen.findByText(/ระบบเดากรอบหน้าจอให้แล้ว/)).toBeTruthy();
    expect(deps.loadImage).toHaveBeenCalledTimes(1);
  });

  it("เลือกรูป → แสดงตัววางมุมพร้อมกรอบที่ระบบเดา → ยังไม่อ่านจนกว่าจะกด 'ใช้กรอบนี้'", async () => {
    const { pick, deps } = setup();
    await pick();
    expect(await screen.findByText(/ระบบเดากรอบหน้าจอให้แล้ว/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^มุม/ })).toHaveLength(4);
    expect(deps.run).not.toHaveBeenCalled();
  });

  it("เดาไม่ได้ → กรอบเริ่มต้นกลางภาพ + ข้อความ 'ลากมุมให้ตรงขอบจอ'", async () => {
    const { pick } = setup({ guess: () => null });
    await pick();
    expect(await screen.findByText(/ลากมุมให้ตรงขอบจอ/)).toBeTruthy();
  });

  it("เดามุมได้แต่ไม่สมเหตุสมผล (แถบแคบ) → ไม่เชื่อ ใช้กรอบเริ่มต้น", async () => {
    const strip: Quad = [{ x: 0, y: 140 }, { x: 400, y: 140 }, { x: 400, y: 160 }, { x: 0, y: 160 }];
    const { pick } = setup({ guess: () => strip });
    await pick();
    expect(await screen.findByText(/ลากมุมให้ตรงขอบจอ/)).toBeTruthy();
  });

  it("กด 'ใช้กรอบนี้' → ขั้น 'กำลังอ่าน… (ทำงานในเครื่องนี้ ไม่ส่งรูปออก)' → ส่งผลให้ฟอร์ม (cells + ภาพครอป) และปิดหน้าจอ", async () => {
    let finish!: (o: OcrOutcome) => void;
    const run = vi.fn(() => new Promise<OcrOutcome>((r) => { finish = r; }));
    const { pick, onRead } = setup({ run });
    await pick();
    await userEvent.setup().click(await screen.findByRole("button", { name: "ใช้กรอบนี้" }));
    expect(screen.getByRole("status").textContent).toMatch(/กำลังอ่าน/);
    expect(screen.getByText(/ทำงานในเครื่องนี้ ไม่ส่งรูปออก/)).toBeTruthy();
    expect(run).toHaveBeenCalledWith(img, goodGuess, expect.anything());
    finish({ ok: true, cells, evidence });
    await waitFor(() => expect(onRead).toHaveBeenCalledWith({ cells, evidence }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["unsupported", /เครื่องนี้ไม่รองรับการอ่านจากรูป กรอกเองได้/],
    ["load_failed", /โหลดตัวอ่านรูปไม่สำเร็จ.*อินเทอร์เน็ต.*กรอกเองได้/],
    ["failed", /อ่านรูปไม่สำเร็จ กรอกเองได้ตามปกติ/],
    ["timeout", /กรอกเองได้ตามปกติ/],
    ["bad_corners", /กรอกเองได้ตามปกติ/],
  ] as const)("อ่านล้ม (%s) → ข้อความไทยที่บอกว่ากรอกเองได้ และไม่เรียก onRead", async (failure, text) => {
    const { pick, onRead } = setup({ run: async () => ({ ok: false, failure }) });
    await pick();
    await userEvent.setup().click(await screen.findByRole("button", { name: "ใช้กรอบนี้" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(text);
    expect(onRead).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("เปิดรูปไม่ได้ → ข้อความไทย กรอกเองได้", async () => {
    const { pick } = setup({ loadImage: async () => { throw new Error("image_decode_failed"); } });
    await pick();
    expect((await screen.findByRole("alert")).textContent).toMatch(/เปิดรูปนี้ไม่ได้.*กรอกเองได้/);
  });

  it("เบราว์เซอร์ไม่รองรับ → ไม่มีปุ่มถ่ายรูป มีข้อความ 'เครื่องนี้ไม่รองรับการอ่านจากรูป กรอกเองได้'", async () => {
    const { input } = setup({ isSupported: () => false });
    expect((await screen.findByRole("status")).textContent).toContain(UNSUPPORTED_MESSAGE);
    expect(input()).toBeNull();
  });

  it("ยกเลิกระหว่างอ่าน → ผลที่มาทีหลังถูกทิ้ง ไม่เติมฟอร์ม", async () => {
    let finish!: (o: OcrOutcome) => void;
    const { pick, onRead } = setup({ run: () => new Promise<OcrOutcome>((r) => { finish = r; }) });
    const u = userEvent.setup();
    await pick();
    await u.click(await screen.findByRole("button", { name: "ใช้กรอบนี้" }));
    await u.click(screen.getByRole("button", { name: "ยกเลิก" }));
    finish({ ok: true, cells, evidence });
    await new Promise((r) => setTimeout(r, 0));
    expect(onRead).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("ออกจากหน้า (unmount) ระหว่างอ่าน → ผลที่มาทีหลังถูกทิ้ง", async () => {
    let finish!: (o: OcrOutcome) => void;
    const { pick, onRead, unmount } = setup({ run: () => new Promise<OcrOutcome>((r) => { finish = r; }) });
    await pick();
    await userEvent.setup().click(await screen.findByRole("button", { name: "ใช้กรอบนี้" }));
    unmount();
    finish({ ok: true, cells, evidence });
    await new Promise((r) => setTimeout(r, 0));
    expect(onRead).not.toHaveBeenCalled();
  });

  it("กรอบที่ผู้ใช้ลากจนใช้ไม่ได้ (ไขว้) → เตือน ไม่อ่าน · 'รีเซ็ตกรอบ' คืนกรอบเดิม", async () => {
    const { pick, deps } = setup();
    const u = userEvent.setup();
    await pick();
    const tl = await screen.findByRole("button", { name: "มุมซ้ายบน" });
    tl.focus();
    for (let i = 0; i < 100; i++) await u.keyboard("{Shift>}{ArrowRight}{/Shift}"); // ลากข้ามมุมขวาบน → กรอบไขว้
    await u.click(screen.getByRole("button", { name: "ใช้กรอบนี้" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/กรอบไม่ถูกต้อง/);
    expect(deps.run).not.toHaveBeenCalled();
    await u.click(screen.getByRole("button", { name: "รีเซ็ตกรอบ" }));
    expect(screen.queryByRole("alert")).toBeNull();
    await u.click(screen.getByRole("button", { name: "ใช้กรอบนี้" }));
    expect(deps.run).toHaveBeenCalledWith(img, goodGuess, expect.anything());
  });

  it("ขยับมุมด้วยปุ่มลูกศรบนจอ (ไม่ต้องลาก) แล้วกรอบที่ส่งอ่านเปลี่ยนตาม", async () => {
    const { pick, deps } = setup();
    const u = userEvent.setup();
    await pick();
    await u.click(await screen.findByRole("button", { name: "มุมขวาล่าง" }));
    await u.click(screen.getByRole("button", { name: "ขยับมุมที่เลือกซ้าย" }));
    await u.click(screen.getByRole("button", { name: "ใช้กรอบนี้" }));
    const sent = (deps.run as ReturnType<typeof vi.fn>).mock.calls[0][1] as Quad;
    expect(sent[2].x).toBeCloseTo(360 - 0.004 * 400, 5);
    expect(sent[2].y).toBeCloseTo(270, 5);
  });

  it("d.run โยน error → ไม่ค้างที่ 'กำลังอ่าน' แสดงข้อความล้มเหลว กรอกเองได้", async () => {
    const { pick, onRead } = setup({ run: async () => { throw new Error("boom"); } });
    await pick();
    await userEvent.setup().click(await screen.findByRole("button", { name: "ใช้กรอบนี้" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/อ่านรูปไม่สำเร็จ กรอกเองได้ตามปกติ/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onRead).not.toHaveBeenCalled();
  });

  it("ยกเลิกระหว่างอ่าน → ส่ง AbortSignal ที่ถูก abort ให้ run (ยกเลิกงานจริง ไม่ใช่แค่ทิ้งผล)", async () => {
    let signal: AbortSignal | undefined;
    const run = vi.fn((_i: unknown, _c: unknown, s?: AbortSignal) => { signal = s; return new Promise<OcrOutcome>(() => undefined); });
    const { pick } = setup({ run });
    const u = userEvent.setup();
    await pick();
    await u.click(await screen.findByRole("button", { name: "ใช้กรอบนี้" }));
    expect(signal?.aborted).toBe(false);
    await u.click(screen.getByRole("button", { name: "ยกเลิก" }));
    expect(signal?.aborted).toBe(true);
  });

  it("ออกจากหน้า (unmount) ระหว่างอ่าน → abort งานจริง", async () => {
    let signal: AbortSignal | undefined;
    const run = vi.fn((_i: unknown, _c: unknown, s?: AbortSignal) => { signal = s; return new Promise<OcrOutcome>(() => undefined); });
    const { pick, unmount } = setup({ run });
    await pick();
    await userEvent.setup().click(await screen.findByRole("button", { name: "ใช้กรอบนี้" }));
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("หน้าต่างวางกรอบเป็น dialog จริง: โฟกัสไปที่หัวข้อ, Esc = ยกเลิก, แล้วคืนโฟกัสให้ปุ่มถ่ายรูป", async () => {
    const { pick, input, onRead, deps } = setup();
    const u = userEvent.setup();
    await pick();
    const heading = await screen.findByRole("heading", { name: "วางกรอบรอบหน้าจอเครื่อง" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(input()));
    expect(deps.run).not.toHaveBeenCalled();
    expect(onRead).not.toHaveBeenCalled();
  });

  it("ระหว่างเปิดหน้าต่างวางกรอบ ส่วนที่เหลือของหน้าเป็น inert (Tab ออกไปฟอร์มด้านหลังไม่ได้) และปลด inert เมื่อปิด", async () => {
    const { pick, container } = setup();
    const u = userEvent.setup();
    expect(container.hasAttribute("inert")).toBe(false);
    await pick();
    await screen.findByRole("dialog");
    expect(container.hasAttribute("inert")).toBe(true);
    expect(screen.getByRole("dialog").closest("[inert]")).toBeNull(); // ตัวหน้าต่างเองไม่ inert
    await u.keyboard("{Escape}");
    expect(container.hasAttribute("inert")).toBe(false);
  });
});
