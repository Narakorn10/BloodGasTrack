import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadDraftLocally } from "@/lib/draft";
import { DRAFT_PREFIX, setSession } from "@/lib/session";
import type { CellRead } from "@/lib/ocr/parse";
import type { Quad } from "@/lib/ocr/homography";
import type { OcrOutcome } from "@/lib/ocr/pipeline";
import { createImage } from "@/lib/ocr/pixels";
import type { BloodGasRecord } from "@/lib/types";
import type { OcrCaptureDeps } from "./ocr/OcrCapture";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: push }) }));
const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
import { RecordForm } from "./RecordForm";

const WARD = "หอทดสอบ A";
const last: BloodGasRecord = {
  timestamp: "2026-11-01T03:00:00.000Z", ward: WARD, worker: "ผู้ใช้ทดสอบ 1",
  reagent: 80, reagentExpiry: "2027-01-31", reagentLot: "LOT-R1",
  wash: 60, washExpiry: "2027-02-28", washLot: "LOT-W1",
  qc: 40, qcExpiry: "2027-03-31", qcLot: "LOT-Q1",
  comment: "", deprotein: false, condition: false, waste: "ไม่ได้ทิ้ง Waste",
};
const img = createImage(400, 300, [150, 205, 240]);
const guess: Quad = [{ x: 40, y: 30 }, { x: 360, y: 30 }, { x: 360, y: 270 }, { x: 40, y: 270 }];
const evidence = createImage(8, 4);
const cell = (key: CellRead["key"], text: string, confidence = 95): CellRead => ({ key, text, confidence });
// ค่าสังเคราะห์ (วันนี้ถูกตั้งเป็น 2026-12-02): ทุกค่าเท่าครั้งก่อน
const SAME: CellRead[] = [
  cell("washPct", "60"), cell("reagentPct", "80"), cell("qcPct", "40"),
  cell("washDate", "28.02"), cell("reagentDate", "31.01"), cell("qcDate", "31.03"),
];
const pct = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-02T03:00:00Z") });
  push.mockReset();
  post.mockReset();
  post.mockResolvedValue({ success: true, message: "บันทึกสำเร็จ", logId: "x" });
  localStorage.clear();
  setSession({ token: "t", user: { username: "user-test-1", fullName: "ผู้ใช้ทดสอบ 1", role: "ward", company: "", wards: [WARD] } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: vi.fn(), drawImage: vi.fn(), clearRect: vi.fn(),
  } as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function open(cells: CellRead[], deps: Partial<OcrCaptureDeps> = {}) {
  const run = vi.fn(async (): Promise<OcrOutcome> => ({ ok: true, cells, evidence }));
  const view = render(<RecordForm ward={WARD} last={last} ocrDeps={{ loadImage: async () => img, guess: () => guess, run, isSupported: () => true, ...deps }} />);
  const u = userEvent.setup();
  const read = async () => {
    await u.upload(view.container.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["x"], "p.jpg", { type: "image/jpeg" }));
    await u.click(await screen.findByRole("button", { name: "ใช้กรอบนี้" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  return { u, read, run, ...view };
}

describe("RecordForm + ถ่ายรูปหน้าจอ", () => {
  it("ปุ่มถ่ายรูปอยู่บนสุดของฟอร์ม (ก่อนช่องกรอกแรก)", () => {
    open(SAME);
    const button = screen.getByText("ถ่ายรูปหน้าจอ");
    expect(button.compareDocumentPosition(screen.getByLabelText("Reagent เหลือ (%)")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("อ่านแล้วเติม 6 ช่อง (ป้าย 'อ่านจากรูป') และช่อง Lot ยังกรอกเอง", async () => {
    const { read } = open([cell("washPct", "55"), cell("reagentPct", "78"), cell("qcPct", "40"), cell("washDate", "15.12"), cell("reagentDate", "20.12"), cell("qcDate", "02.01")]);
    await read();
    expect(pct("Wash เหลือ (%)").value).toBe("55");
    expect(pct("Reagent เหลือ (%)").value).toBe("78");
    expect(pct("Wash วันหมดอายุ").value).toBe("2026-12-15");
    expect(pct("QC วันหมดอายุ").value).toBe("2027-01-02");
    expect(pct("Reagent เหลือ (%)").dataset.source).toBe("ocr");
    expect(pct("Wash Lot").value).toBe("LOT-W1");
    expect(pct("Wash Lot").dataset.source).toBe("previous");
    expect(screen.getAllByText("อ่านจากรูป").length).toBeGreaterThanOrEqual(6);
  });

  it("ค่าอ่านไม่ได้ → ช่องเดิมคงไว้ + ข้อความใต้ช่อง และหายเมื่อผู้ใช้พิมพ์เอง", async () => {
    const { read, u } = open([...SAME.filter((c) => c.key !== "qcPct"), cell("qcPct", "")]);
    await read();
    expect(pct("QC เหลือ (%)").value).toBe("40");
    expect(screen.getByText(/อ่านไม่ได้ ยังเป็นค่าเดิม กรุณากรอกเอง/)).toBeTruthy();
    await u.type(pct("QC เหลือ (%)"), "1");
    expect(screen.queryByText(/อ่านไม่ได้ ยังเป็นค่าเดิม/)).toBeNull();
  });

  it("ช่องที่อ่านไม่ได้ต้องไปโผล่ในหน้ายืนยันและบังคับติ๊ก (Wash 59→อ่านไม่ออก ต้องไม่ถูกบันทึกเป็น 60 เงียบ ๆ)", async () => {
    const { read, u } = open([...SAME.filter((c) => c.key !== "washPct"), cell("washPct", "")]);
    await read();
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    const dialog = screen.getByRole("dialog");
    const item = within(dialog).getByRole("listitem", { name: "Wash (%)" });
    expect(within(item).getByText(/อ่านจากรูปไม่ได้ — ยังเป็นค่าเดิม/)).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "ยืนยันบันทึก" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await u.click(within(item).getByRole("checkbox"));
    expect(confirm.disabled).toBe(true); // ช่องที่อ่านได้ก็ต้องติ๊กด้วย
    for (const cb of within(dialog).getAllByRole("checkbox")) if (!(cb as HTMLInputElement).checked) await u.click(cb);
    expect(confirm.disabled).toBe(false);
  });

  it("ไม่เขียนทับค่าที่ผู้ใช้พิมพ์เองก่อนอ่านรูป และบอกผู้ใช้ว่าข้ามกี่ช่อง", async () => {
    const { read, u } = open([cell("washPct", "81"), cell("reagentPct", "78"), cell("qcPct", "40"), cell("washDate", "15.12"), cell("reagentDate", "20.12"), cell("qcDate", "02.01")]);
    await u.clear(pct("Reagent เหลือ (%)"));
    await u.type(pct("Reagent เหลือ (%)"), "77");
    await read();
    expect(pct("Reagent เหลือ (%)").value).toBe("77");
    expect(pct("Reagent เหลือ (%)").dataset.source).toBe("manual");
    expect(pct("Wash เหลือ (%)").value).toBe("81");
    expect(screen.getByText(/ไม่เขียนทับ 1 ช่องที่พิมพ์เองไว้แล้ว/)).toBeTruthy();
    // แสดงค่าที่รูปอ่านได้เทียบกับค่าที่พิมพ์ ให้ผู้ใช้ตัดสินเอง
    expect(screen.getByText(/Reagent \(%\).*พิมพ์ 77.*รูปอ่านได้ 78/)).toBeTruthy();
  });

  it("ค่าที่รูปอ่านได้แต่ไม่มั่นใจ (ความมั่นใจต่ำ) ที่แสดงเทียบกับค่าที่พิมพ์ ต้องติดป้าย (ไม่มั่นใจ); ค่ามั่นใจไม่ติด", async () => {
    const { read, u } = open([cell("washPct", "81"), cell("reagentPct", "78", 40), cell("qcPct", "40"), cell("washDate", "15.12"), cell("reagentDate", "20.12"), cell("qcDate", "02.01")]);
    await u.clear(pct("Reagent เหลือ (%)"));
    await u.type(pct("Reagent เหลือ (%)"), "77");
    await u.clear(pct("QC เหลือ (%)"));
    await u.type(pct("QC เหลือ (%)"), "41");
    await read();
    expect(screen.getByText(/Reagent \(%\).*พิมพ์ 77.*รูปอ่านได้ 78 \(ไม่มั่นใจ\)/)).toBeTruthy();
    const qc = screen.getByText(/QC \(%\).*พิมพ์ 41.*รูปอ่านได้ 40/);
    expect(qc.textContent).not.toMatch(/ไม่มั่นใจ\)/);
  });

  it("ผู้ใช้แก้ค่าที่อ่านจากรูป → กลายเป็น manual", async () => {
    const { read, u } = open(SAME);
    await read();
    expect(pct("Wash เหลือ (%)").dataset.source).toBe("ocr");
    await u.type(pct("Wash เหลือ (%)"), "1");
    expect(pct("Wash เหลือ (%)").dataset.source).toBe("manual");
  });

  it("OCR เติม 6 ช่องที่ค่าเหมือนครั้งก่อนทั้งหมด → หน้ายืนยันแสดงครบ 6 ช่อง + ภาพครอป และต้องติ๊กครบ 6 ช่องก่อนยืนยัน", async () => {
    const { read, u } = open(SAME);
    await read();
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("img", { name: /แถบสถานะ/ })).toBeTruthy();
    for (const label of ["Reagent (%)", "Reagent วันหมดอายุ", "Wash (%)", "Wash วันหมดอายุ", "QC (%)", "QC วันหมดอายุ"]) {
      expect(within(dialog).getByRole("listitem", { name: label })).toBeTruthy();
    }
    const boxes = within(dialog).getAllByRole("checkbox");
    expect(boxes).toHaveLength(6);
    const confirm = within(dialog).getByRole("button", { name: "ยืนยันบันทึก" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    for (const b of boxes) await u.click(b);
    await u.click(confirm);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(push).toHaveBeenCalledWith("/dashboard");
  });

  it("ติ๊ก/เอาติ๊ก 'เปลี่ยนแพ็ก' หลังอ่านรูป → ค่าจากรูปยังต้องตรวจครบทุกช่อง (นโยบายบังคับติ๊กทุกช่อง ไม่ขึ้นกับความมั่นใจ)", async () => {
    const { read, u } = open([...SAME.filter((c) => c.key !== "reagentPct"), cell("reagentPct", "95")]); // ครั้งก่อน 80 → ขึ้น 15 จุด
    await read();
    const review = async () => {
      await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
      const dialog = screen.getByRole("dialog");
      const n = within(dialog).queryAllByRole("checkbox").length;
      await u.click(within(dialog).getByRole("button", { name: "กลับไปแก้" }));
      return n;
    };
    expect(screen.getAllByText("ค่านี้อ่านจากรูป กรุณาตรวจกับหน้าจอเครื่อง")).toHaveLength(6);
    expect(await review()).toBe(6);
    await u.click(screen.getByLabelText("เปลี่ยนแพ็ก Reagent ใหม่"));
    expect(screen.getAllByText("ค่านี้อ่านจากรูป กรุณาตรวจกับหน้าจอเครื่อง")).toHaveLength(6);
    expect(await review()).toBe(6);
    await u.click(screen.getByLabelText("เปลี่ยนแพ็ก Reagent ใหม่"));
    expect(await review()).toBe(6);
  });

  it("ติ๊กเปลี่ยนแพ็กไม่ไปแตะช่องที่ผู้ใช้พิมพ์ทับแล้ว", async () => {
    const { read, u } = open([...SAME.filter((c) => c.key !== "reagentPct"), cell("reagentPct", "95")]);
    await read();
    await u.clear(pct("Reagent เหลือ (%)"));
    await u.type(pct("Reagent เหลือ (%)"), "96");
    await u.click(screen.getByLabelText("เปลี่ยนแพ็ก Reagent ใหม่"));
    expect(pct("Reagent เหลือ (%)").value).toBe("96");
    expect(pct("Reagent เหลือ (%)").dataset.source).toBe("manual");
  });

  it("ปุ่มถ่ายรูปไม่ทำให้กรอกเองพัง: อ่านล้มแล้วฟอร์มไม่ถูกแตะ และกรอก/บันทึกเองได้", async () => {
    const { read, u } = open(SAME, { run: async () => ({ ok: false, failure: "failed" }) });
    await read();
    expect(screen.getByRole("alert").textContent).toContain("อ่านรูปไม่สำเร็จ กรอกเองได้ตามปกติ");
    expect(pct("Wash เหลือ (%)").value).toBe("60");
    expect(pct("Wash เหลือ (%)").dataset.source).toBe("previous");
    await u.type(pct("Wash เหลือ (%)"), "5");
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("ความเป็นส่วนตัว: ไม่มี fetch/XHR/sendBeacon, ไม่มี console, ไม่แตะ IndexedDB/Cache API/sessionStorage และ localStorage เก็บแค่ร่างตัวเลข", async () => {
    const fetchSpy = vi.fn();
    const beacon = vi.fn();
    const xhrSend = vi.spyOn(XMLHttpRequest.prototype, "send");
    const idbOpen = vi.fn();
    const cachesOpen = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("indexedDB", { open: idbOpen });
    vi.stubGlobal("caches", { open: cachesOpen });
    Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
    const consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const sessionBefore = sessionStorage.length;
    const sessionSet = vi.spyOn(Storage.prototype, "setItem");

    const { read, u } = open([cell("washPct", "73"), cell("reagentPct", "78"), cell("qcPct", "40"), cell("washDate", "15.12"), cell("reagentDate", "20.12"), cell("qcDate", "02.01")]);
    await read();
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
    expect(xhrSend).not.toHaveBeenCalled();
    expect(idbOpen).not.toHaveBeenCalled();
    expect(cachesOpen).not.toHaveBeenCalled();
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
    // ที่ถูกเขียนลง storage มีแค่ร่าง (คีย์ bgt_draft:) เป็นข้อความสั้น ไม่มีข้อมูลภาพ
    for (const [key, value] of sessionSet.mock.calls) {
      expect(String(key).startsWith(DRAFT_PREFIX)).toBe(true);
      expect(String(value).length).toBeLessThan(4000);
    }
    expect(sessionStorage.length).toBe(sessionBefore);
  });

  it("ทิ้งร่างที่กู้มา → ผลอ่านจากรูป (และภาพครอป) ถูกล้าง หน้ายืนยันไม่มีภาพอีก", async () => {
    const { read, u, unmount } = open(SAME);
    await read();
    unmount();
    const again = render(<RecordForm ward={WARD} last={last} initialDraft={loadDraftLocally(WARD)} ocrDeps={{ isSupported: () => true }} />); // กู้ร่างจากเครื่อง: ไม่มีภาพ
    expect(screen.getByText(/ร่างที่ยังไม่ได้บันทึก/)).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "ตรวจและบันทึก" }));
    expect(screen.queryByRole("img", { name: /แถบสถานะ/ })).toBeNull();
    expect(screen.getByText(/ไม่มีภาพประกอบ/)).toBeTruthy();
    again.unmount();
  });
});
