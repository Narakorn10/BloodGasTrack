"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

interface ModalProps {
  title: string;
  onClose: () => void;
  /** ล็อกการปิด (เช่น ระหว่างกำลังทำงาน) */
  locked?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}

/** ป็อปอัปทั่วไป: Esc/กดพื้นหลัง/ปุ่ม ✕ = ปิด; โฟกัสไปที่หัวเรื่องตอนเปิด; เลื่อนเนื้อหาได้ */
export function Modal({ title, onClose, locked = false, children, footer }: ModalProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useEffect(() => {
    if (locked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [locked, onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/40 sm:items-center" onClick={() => !locked && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        className="sheet-in flex max-h-[92dvh] w-full max-w-xl flex-col rounded-t-card bg-card sm:rounded-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border p-4">
          <h2 id="modal-title" ref={headingRef} tabIndex={-1} className="text-xl outline-none">
            {title}
          </h2>
          <button type="button" aria-label="ปิด" disabled={locked} onClick={onClose} className="grid size-11 shrink-0 place-items-center rounded-control hover:bg-muted disabled:opacity-60">
            <X aria-hidden size={22} />
          </button>
        </div>
        <div className="flex flex-col gap-4 overflow-y-auto p-5">{children}</div>
        {footer && <div className="flex gap-3 border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>
  );
}
