"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "./Button";

interface SheetProps {
  title: string;
  subtitle?: string;
  busy: boolean;
  /** ข้อความผิดของการบันทึกครั้งล่าสุด (ว่าง = ไม่มี) ปุ่มยืนยันจะเปลี่ยนเป็น "ลองอีกครั้ง" */
  error: string;
  confirmDisabled?: boolean;
  onBack: () => void;
  onConfirm: () => void;
  children: ReactNode;
}

/** แผ่นยืนยันเลื่อนขึ้นจากล่างจอ (dialog): Esc หรือ "กลับไปแก้" = ยังไม่บันทึก; ล็อกทุกปุ่มระหว่างบันทึก */
export function Sheet({ title, subtitle, busy, error, confirmDisabled = false, onBack, onConfirm, children }: SheetProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useEffect(() => {
    if (busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onBack]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/40 sm:items-center">
      <div role="dialog" aria-modal="true" aria-labelledby="sheet-title" className="sheet-in flex max-h-[92dvh] w-full max-w-xl flex-col rounded-t-card bg-card sm:rounded-card">
        <div className="flex flex-col gap-4 overflow-y-auto p-5">
          <div>
            <h2 id="sheet-title" ref={headingRef} tabIndex={-1} className="text-xl outline-none">
              {title}
            </h2>
            {subtitle && <p className="text-muted-foreground">{subtitle}</p>}
          </div>
          {children}
          {error && (
            <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3.5 py-2.5 text-danger-text">
              {error}
            </p>
          )}
        </div>
        <div className="flex gap-3 border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button variant="secondary" onClick={onBack} disabled={busy} className="flex-1">
            กลับไปแก้
          </Button>
          <Button onClick={onConfirm} loading={busy} loadingText="กำลังบันทึก…" disabled={confirmDisabled} className="flex-[2]">
            {error ? "ลองอีกครั้ง" : "ยืนยันบันทึก"}
          </Button>
        </div>
      </div>
    </div>
  );
}
