"use client";

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Info, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Quad } from "@/lib/ocr/homography";
import { isUsableQuad } from "@/lib/ocr/quad";
import type { PixelImage } from "@/lib/ocr/pixels";
import { Button } from "../ui/Button";

const CORNER_NAMES = ["มุมซ้ายบน", "มุมขวาบน", "มุมขวาล่าง", "มุมซ้ายล่าง"] as const;
const STEP = 0.004; // ขยับครั้งละ 0.4% ของด้านภาพ (Shift = ×5)
const DISPLAY_MAX = 900; // ย่อภาพที่แสดงให้กว้าง ≤ 900 px (ลดหน่วยความจำ)
const LOUPE = 96;
const LOUPE_ZOOM = 3;

interface CornerPickerProps {
  image: PixelImage;
  initial: Quad;
  /** true = ระบบเดากรอบให้ · false = เดาไม่ได้/ไม่สมเหตุสมผล ใช้กรอบเริ่มต้น */
  guessed: boolean;
  /** true = รูปจากกล้องในแอป มุมเริ่มต้นคือกรอบเล็ง */
  aimed?: boolean;
  onConfirm: (corners: Quad) => void;
  onCancel: () => void;
}

const clone = (q: Quad): Quad => q.map((p) => ({ ...p })) as Quad;

/** วางกรอบ 4 มุมรอบหน้าจอ: ลากได้ / แตะมุมแล้วกดลูกศร / โฟกัสมุมแล้วใช้ปุ่มลูกศรบนคีย์บอร์ด — ผู้ใช้เห็นกรอบและกด "ใช้กรอบนี้" เสมอก่อนอ่าน */
export function CornerPicker({ image, initial, guessed, aimed = false, onConfirm, onCancel }: CornerPickerProps) {
  const [quad, setQuad] = useState<Quad>(() => clone(initial));
  const [active, setActive] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);

  // วาดภาพ (ย่อแล้ว) ลง canvas; ถอด component = ล้างภาพ
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const scale = Math.min(1, DISPLAY_MAX / image.width);
    const w = Math.round(image.width * scale), h = Math.round(image.height * scale);
    const full = document.createElement("canvas");
    const fctx = full.getContext("2d");
    if (!fctx) return;
    full.width = image.width;
    full.height = image.height;
    const data = fctx.createImageData(image.width, image.height);
    data.data.set(image.data);
    fctx.putImageData(data, 0, 0);
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(full, 0, 0, w, h);
    full.width = full.height = 0;
    return () => {
      canvas.width = canvas.height = 0;
    };
  }, [image]);

  // แว่นขยายตรงมุมที่กำลังลาก
  useEffect(() => {
    const loupe = loupeRef.current, src = canvasRef.current;
    const ctx = loupe?.getContext("2d");
    if (!loupe || !src || !ctx || !dragging || active === null || src.width === 0) return;
    const sx = (quad[active].x / image.width) * src.width, sy = (quad[active].y / image.height) * src.height;
    const half = LOUPE / LOUPE_ZOOM / 2;
    ctx.clearRect(0, 0, LOUPE, LOUPE);
    ctx.drawImage(src, sx - half, sy - half, half * 2, half * 2, 0, 0, LOUPE, LOUPE);
  }, [dragging, active, quad, image]);

  const move = (i: number, x: number, y: number) =>
    setQuad((q) => {
      const next = clone(q);
      next[i] = { x: Math.min(image.width, Math.max(0, x)), y: Math.min(image.height, Math.max(0, y)) };
      return next;
    });
  const nudge = (i: number, dx: number, dy: number, big = false) => {
    const k = big ? 5 : 1;
    setError("");
    move(i, quad[i].x + dx * STEP * k * image.width, quad[i].y + dy * STEP * k * image.height);
  };

  function onPointerDown(i: number, e: PointerEvent<HTMLButtonElement>) {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setActive(i);
    setDragging(true);
    setError("");
  }
  function onPointerMove(i: number, e: PointerEvent<HTMLButtonElement>) {
    if (!dragging || active !== i) return;
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    move(i, ((e.clientX - rect.left) / rect.width) * image.width, ((e.clientY - rect.top) / rect.height) * image.height);
  }
  function onKeyDown(i: number, e: KeyboardEvent<HTMLButtonElement>) {
    const d: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const v = d[e.key];
    if (!v) return;
    e.preventDefault();
    setActive(i);
    nudge(i, v[0], v[1], e.shiftKey);
  }

  function confirm() {
    if (!isUsableQuad(quad, image.width, image.height)) {
      setError("กรอบไม่ถูกต้อง (มุมไขว้ แคบเกินไป หรืออยู่นอกภาพ) ลากมุมให้ครอบหน้าจอ หรือกด \"รีเซ็ตกรอบ\"");
      return;
    }
    onConfirm(quad);
  }

  const pct = (p: { x: number; y: number }) => ({ left: `${(p.x / image.width) * 100}%`, top: `${(p.y / image.height) * 100}%` });
  const points = quad.map((p) => `${(p.x / image.width) * 100},${(p.y / image.height) * 100}`).join(" ");

  return (
    <div className="flex flex-col gap-4">
      <p className="flex items-start gap-2 rounded-control bg-primary-soft px-3.5 py-2.5">
        <Info aria-hidden size={18} className="mt-1 shrink-0 text-primary" />
        <span>{guessed ? "ระบบเดากรอบหน้าจอให้แล้ว ถ้าตรงขอบจอกด \"ใช้กรอบนี้\" ถ้าไม่ตรงลากมุมแก้ก่อน" : aimed ? "วางมุมตามกรอบเล็งให้แล้ว ถ้าไม่ตรงขอบจอ ลากมุมแก้ก่อน" : "ลากมุมให้ตรงขอบจอ (ระบบเดากรอบจากรูปนี้ไม่ได้)"}</span>
      </p>

      <div ref={wrapRef} className="relative mx-auto w-full max-w-xl touch-none select-none overflow-hidden rounded-control border border-border bg-muted" style={{ aspectRatio: `${image.width} / ${image.height}` }}>
        <canvas ref={canvasRef} aria-hidden className="absolute inset-0 h-full w-full" />
        <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
          <polygon points={points} className="fill-primary/15 stroke-primary" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        {quad.map((p, i) => (
          <button
            key={CORNER_NAMES[i]}
            type="button"
            aria-label={CORNER_NAMES[i]}
            onPointerDown={(e) => onPointerDown(i, e)}
            onPointerMove={(e) => onPointerMove(i, e)}
            onPointerUp={() => setDragging(false)}
            onPointerCancel={() => setDragging(false)}
            onKeyDown={(e) => onKeyDown(i, e)}
            onFocus={() => setActive(i)}
            style={{ ...pct(p), touchAction: "none" }}
            className="absolute flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className={`size-5 rounded-full border-2 border-card shadow ${active === i ? "bg-warn" : "bg-primary"}`} />
          </button>
        ))}
        {dragging && <canvas ref={loupeRef} aria-hidden width={LOUPE} height={LOUPE} className="pointer-events-none absolute top-2 left-2 size-24 rounded-full border-2 border-card bg-card shadow-lg" />}
      </div>

      <div role="group" aria-label={active === null ? "ขยับมุม (เลือกมุมก่อน)" : `ขยับ${CORNER_NAMES[active]}`} className="flex items-center justify-center gap-2">
        {([["ขึ้น", ArrowUp, 0, -1], ["ลง", ArrowDown, 0, 1], ["ซ้าย", ArrowLeft, -1, 0], ["ขวา", ArrowRight, 1, 0]] as const).map(([name, Icon, dx, dy]) => (
          <Button key={name} variant="secondary" disabled={active === null} aria-label={`ขยับมุมที่เลือก${name}`} onClick={() => active !== null && nudge(active, dx, dy)} className="size-11 px-0">
            <Icon aria-hidden size={20} />
          </Button>
        ))}
        <span className="text-sm text-muted-foreground">{active === null ? "แตะมุมเพื่อเลือก" : CORNER_NAMES[active]}</span>
      </div>

      {error && (
        <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3.5 py-2.5 text-danger-text">
          {error}
        </p>
      )}

      <div className="flex flex-col gap-3">
        <Button onClick={confirm} block>
          ใช้กรอบนี้
        </Button>
        <div className="flex gap-3">
          <Button variant="secondary" onClick={() => { setQuad(clone(initial)); setActive(null); setError(""); }} className="flex-1">
            <RotateCcw aria-hidden size={18} />
            รีเซ็ตกรอบ
          </Button>
          <Button variant="secondary" onClick={onCancel} className="flex-1">
            ยกเลิก
          </Button>
        </div>
      </div>
    </div>
  );
}
