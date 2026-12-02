"use client";

import { CheckCircle2 } from "lucide-react";
import { useEffect } from "react";

const SHOW_MS = 4000;

/** ข้อความแจ้งสำเร็จ ปิดเองใน 4 วินาที (ไม่มีการเคลื่อนไหวเมื่อเครื่องตั้งลดการเคลื่อนไหว) */
export function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  useEffect(() => {
    const t = setTimeout(onClose, SHOW_MS);
    return () => clearTimeout(t);
  }, [onClose]);
  return (
    <div role="status" className="sheet-in fixed inset-x-4 bottom-24 z-40 mx-auto flex max-w-sm items-center gap-2 rounded-control bg-foreground px-4 py-3 text-card">
      <CheckCircle2 aria-hidden size={20} className="shrink-0" />
      <span className="font-semibold">{message}</span>
    </div>
  );
}
