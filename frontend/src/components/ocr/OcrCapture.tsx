"use client";

import { AlertTriangle } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { browserCamera, frameQuad, nearFrame, type CameraDeps } from "@/lib/ocr/camera";
import { guessScreenCorners } from "@/lib/ocr/image";
import type { Quad } from "@/lib/ocr/homography";
import { loadImage } from "@/lib/ocr/load-image";
import type { CellRead } from "@/lib/ocr/parse";
import { runOcr, type OcrFailure, type OcrOutcome } from "@/lib/ocr/pipeline";
import { defaultQuad, plausibleGuess } from "@/lib/ocr/quad";
import type { PixelImage } from "@/lib/ocr/pixels";
import { Button } from "../ui/Button";
import { CameraView } from "./CameraView";
import { CaptureButton } from "./CaptureButton";
import { CaptureGuide } from "./CaptureGuide";
import { CornerPicker } from "./CornerPicker";
import { OcrProgress } from "./OcrProgress";

export interface OcrCaptureResult {
  cells: CellRead[];
  /** ภาพครอปแถบสถานะ (memory เท่านั้น) */
  evidence: PixelImage;
}

export interface OcrCaptureDeps {
  loadImage: (file: Blob) => Promise<PixelImage>;
  guess: (img: PixelImage) => Quad | null;
  run: (img: PixelImage, corners: Quad, signal?: AbortSignal) => Promise<OcrOutcome>;
  isSupported: () => boolean;
  camera: CameraDeps;
}

const defaultDeps: OcrCaptureDeps = {
  loadImage,
  guess: guessScreenCorners,
  run: (img, corners, signal) => runOcr(img, corners, { signal }),
  isSupported: () => typeof Worker !== "undefined" && typeof WebAssembly !== "undefined" && typeof createImageBitmap !== "undefined",
  camera: browserCamera,
};

export const UNSUPPORTED_MESSAGE = "เครื่องนี้ไม่รองรับการอ่านจากรูป กรอกเองได้";
const FAILURE_MESSAGE: Record<Exclude<OcrFailure, "aborted">, string> = {
  unsupported: UNSUPPORTED_MESSAGE,
  load_failed: "โหลดตัวอ่านรูปไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองถ่ายใหม่ หรือกรอกเองได้ตามปกติ",
  timeout: "อ่านรูปไม่สำเร็จ (ใช้เวลานานเกินไป) กรอกเองได้ตามปกติ",
  bad_corners: "กรอบหน้าจอไม่ถูกต้อง ลองวางกรอบใหม่ หรือกรอกเองได้ตามปกติ",
  failed: "อ่านรูปไม่สำเร็จ กรอกเองได้ตามปกติ",
};
const LOAD_FAILED = "เปิดรูปนี้ไม่ได้ ลองถ่ายใหม่ หรือกรอกเองได้ตามปกติ";

type Phase =
  | { kind: "idle" }
  | { kind: "camera" }
  | { kind: "loading" }
  | { kind: "picking"; image: PixelImage; initial: Quad; guessed: boolean; aimed?: boolean }
  | { kind: "reading" };

const noCamera = () => false;
const subscribeNever = () => () => undefined;

function safeGuess(d: OcrCaptureDeps, image: PixelImage): Quad | null {
  try {
    return d.guess(image);
  } catch {
    return null;
  }
}

interface OcrCaptureProps {
  onRead: (result: OcrCaptureResult) => void;
  deps?: Partial<OcrCaptureDeps>;
}

/**
 * ถ่ายรูป → วางกรอบ → กำลังอ่าน: รูปเต็มอยู่ใน state ชั่วคราวเท่านั้น (ทิ้งทันทีที่อ่านเสร็จ/ยกเลิก/ออกจากหน้า)
 * กรอกเองใช้ได้เสมอ: ส่วนนี้ไม่ล็อกฟอร์ม และทุกความล้มเหลวมีข้อความไทยที่บอกว่ากรอกเองได้
 */
export function OcrCapture({ onRead, deps }: OcrCaptureProps) {
  const d = { ...defaultDeps, ...deps };
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [message, setMessage] = useState("");
  const runId = useRef(0); // เพิ่มเมื่อยกเลิก/ถอด component: ผลของงานเก่าถูกทิ้ง
  const abortRef = useRef<AbortController | null>(null); // ยกเลิกงานอ่านจริง (dispose worker ทันที)
  const captureRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const cameraRef = useRef<HTMLButtonElement>(null);
  const hasCamera = useSyncExternalStore(subscribeNever, d.camera.available, noCamera);
  // ฝั่งเซิร์ฟเวอร์ถือว่ารองรับ แล้วฝั่งเบราว์เซอร์ตรวจจริงตอน hydrate (ไม่ให้ HTML สองฝั่งไม่ตรงกัน)
  const supported = useSyncExternalStore(subscribeNever, d.isSupported, () => true);

  useEffect(() => {
    const id = runId, abort = abortRef;
    return () => {
      id.current++;
      abort.current?.abort();
    };
  }, []);

  const busy = phase.kind !== "idle";
  const wasBusy = useRef(false);
  useEffect(() => {
    // เปิดหน้าต่าง: โฟกัสหัวข้อ · ปิด: คืนโฟกัสให้ปุ่มถ่ายรูป (เหมือน ui/Sheet)
    if (busy) headingRef.current?.focus(); // ทุกขั้น (โหลด/วางกรอบ/อ่าน) ให้โฟกัสอยู่ในหน้าต่างเสมอ
    if (!busy && wasBusy.current) (cameraRef.current ?? captureRef.current)?.focus();
    wasBusy.current = busy;
  }, [busy, phase.kind]);

  async function onFile(file: File) {
    const id = ++runId.current;
    setMessage("");
    setPhase({ kind: "loading" });
    try {
      const image = await d.loadImage(file);
      if (id !== runId.current) return;
      const guess = safeGuess(d, image);
      const guessed = plausibleGuess(guess, image.width, image.height);
      setPhase({ kind: "picking", image, initial: guessed ? guess : defaultQuad(image.width, image.height), guessed });
    } catch {
      if (id !== runId.current) return;
      setPhase({ kind: "idle" });
      setMessage(LOAD_FAILED);
    }
  }

  /** รูปจากกล้องในแอป: เริ่มมุมที่กรอบเล็ง เว้นแต่ระบบเดามุมได้ใกล้กรอบนั้น (แม่นกว่า) */
  function onCapture(image: PixelImage) {
    runId.current++;
    setMessage("");
    const frame = frameQuad(image.width, image.height);
    const guess = safeGuess(d, image);
    const guessed = plausibleGuess(guess, image.width, image.height) && nearFrame(guess, frame);
    setPhase({ kind: "picking", image, initial: guessed && guess ? guess : frame, guessed, aimed: true });
  }

  async function onConfirmCorners(image: PixelImage, corners: Quad) {
    const id = ++runId.current;
    const abort = new AbortController();
    abortRef.current = abort;
    setPhase({ kind: "reading" });
    let outcome: OcrOutcome;
    try {
      outcome = await d.run(image, corners, abort.signal);
    } catch {
      outcome = { ok: false, failure: "failed" }; // กันหน้าค้างที่ "กำลังอ่าน"
    }
    if (id !== runId.current) return;
    setPhase({ kind: "idle" }); // ทิ้งรูปเต็มทันที
    if (outcome.ok) onRead({ cells: outcome.cells, evidence: outcome.evidence });
    else if (outcome.failure !== "aborted") setMessage(FAILURE_MESSAGE[outcome.failure]);
  }

  function cancel() {
    runId.current++;
    abortRef.current?.abort();
    setPhase({ kind: "idle" });
  }

  // หน้าต่างอยู่บน body (portal) แล้วทำให้ส่วนอื่นของหน้า inert: Tab/อ่านจอ/คลิก ไม่หลุดไปฟอร์มด้านหลัง
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!busy) return;
    const others = [...document.body.children].filter((el) => el !== dialogRef.current && !el.hasAttribute("inert"));
    others.forEach((el) => el.setAttribute("inert", ""));
    return () => others.forEach((el) => el.removeAttribute("inert"));
  }, [busy]);

  useEffect(() => {
    if (!busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <section aria-label="อ่านค่าจากรูปหน้าจอ" className="flex flex-col gap-2">
      {supported ? (
        <CaptureButton
          onFile={(f) => void onFile(f)}
          disabled={busy}
          inputRef={captureRef}
          cameraRef={cameraRef}
          onCamera={hasCamera ? () => { setMessage(""); setPhase({ kind: "camera" }); } : undefined}
        />
      ) : (
        <p role="status" className="flex items-start gap-2 rounded-control border border-border bg-muted px-3.5 py-2.5">
          <AlertTriangle aria-hidden size={18} className="mt-1 shrink-0" />
          {UNSUPPORTED_MESSAGE}
        </p>
      )}
      {supported && <p className="text-sm text-muted-foreground">ถ่ายหน้าจอ Cartridge Status ให้เห็นทั้งจอ ระบบอ่านในเครื่องนี้และไม่เก็บรูป — หรือกรอกเองด้านล่างก็ได้</p>}
      {supported && <CaptureGuide />}
      {message && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-control border border-warn bg-warn-soft px-3.5 py-2.5 text-warn">
          <span>{message}</span>
          <Button variant="ghost" onClick={() => setMessage("")} className="min-h-9 px-2 py-0">
            ปิด
          </Button>
        </div>
      )}

      {phase.kind !== "idle" && createPortal(
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="อ่านค่าจากรูป" className="fixed inset-0 z-50 overflow-y-auto bg-background p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto flex max-w-xl flex-col gap-4">
            <h2 ref={headingRef} tabIndex={-1} className="text-xl outline-none">
              {phase.kind === "camera" ? "ถ่ายรูปหน้าจอเครื่อง" : "วางกรอบรอบหน้าจอเครื่อง"}
            </h2>
            {phase.kind === "camera" && <CameraView camera={d.camera} onCapture={onCapture} onFile={(f) => void onFile(f)} onCancel={cancel} />}
            {phase.kind === "loading" && <p role="status">กำลังเปิดรูป…</p>}
            {phase.kind === "picking" && (
              <CornerPicker image={phase.image} initial={phase.initial} guessed={phase.guessed} aimed={phase.aimed} onConfirm={(q) => void onConfirmCorners(phase.image, q)} onCancel={cancel} />
            )}
            {phase.kind === "reading" && <OcrProgress onCancel={cancel} />}
          </div>
        </div>
      ,
        document.body,
      )}
    </section>
  );
}
