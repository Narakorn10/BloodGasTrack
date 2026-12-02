"use client";

import { useEffect, useRef } from "react";
import type { PixelImage } from "@/lib/ocr/pixels";

/** วาดภาพแถบสถานะที่ครอปแล้วลง canvas โดยตรง (ไม่สร้าง blob URL/ไฟล์ — รูปอยู่ใน memory เท่านั้น และหายเมื่อ component ถูกถอด) */
export function EvidenceImage({ image, label }: { image: PixelImage; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    canvas.width = image.width;
    canvas.height = image.height;
    const out = ctx.createImageData(image.width, image.height);
    out.data.set(image.data);
    ctx.putImageData(out, 0, 0);
    return () => {
      canvas.width = canvas.height = 0;
    };
  }, [image]);
  return (
    <canvas ref={ref} role="img" aria-label={label} className="h-auto w-full rounded-control border border-border bg-muted" style={{ aspectRatio: `${image.width} / ${image.height}` }} />
  );
}
