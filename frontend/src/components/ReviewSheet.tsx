"use client";

import { AlertTriangle, ArrowRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { diffDraft, READING_KEYS, READING_LABEL, type ChangeKey, type DraftChange, type ReadingKey, type RecordDraft } from "@/lib/draft";
import type { BloodGasRecord } from "@/lib/types";
import { Button } from "./ui/Button";

interface ReviewSheetProps {
  draft: RecordDraft;
  last: BloodGasRecord | null;
  /** คำเตือนที่ไม่บล็อก เช่น วันหมดอายุที่ผ่านไปแล้ว */
  warnings: Partial<Record<ReadingKey, string>>;
  busy: boolean;
  /** ข้อความผิดของการบันทึกครั้งล่าสุด (ว่าง = ไม่มี) */
  error: string;
  onBack: () => void;
  onConfirm: () => void;
}

/** หน้ายืนยันก่อนบันทึก: ทุกการบันทึกต้องผ่านหน้านี้; ช่องที่ต้องตรวจ (needsReview) ต้องติ๊กก่อน */
export function ReviewSheet({ draft, last, warnings, busy, error, onBack, onConfirm }: ReviewSheetProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [checked, setChecked] = useState<ReadonlySet<ChangeKey>>(new Set());

  const items = useMemo<DraftChange[]>(() => {
    const changes = diffDraft(draft, last);
    const listed = new Set(changes.map((c) => c.key));
    // ช่องที่ต้องตรวจแต่ค่าเท่าเดิม ก็ต้องแสดงให้คนยืนยัน
    const unchangedReview = READING_KEYS.filter((k) => draft[k].needsReview && !listed.has(k)).map<DraftChange>((k) => {
      const v = String(draft[k].value ?? "");
      return { key: k, label: READING_LABEL[k], before: v, after: v, needsReview: true };
    });
    return [...changes, ...unchangedReview];
  }, [draft, last]);

  const pending = items.filter((i) => i.needsReview && !checked.has(i.key)).length;
  const warningList = Object.entries(warnings) as [ReadingKey, string][];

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

  const toggle = (key: ChangeKey) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/40 sm:items-center">
      <div role="dialog" aria-modal="true" aria-labelledby="review-title" className="sheet-in flex max-h-[92dvh] w-full max-w-xl flex-col rounded-t-card bg-card sm:rounded-card">
        <div className="flex flex-col gap-4 overflow-y-auto p-5">
          <div>
            <h2 id="review-title" ref={headingRef} tabIndex={-1} className="text-xl outline-none">
              ตรวจก่อนบันทึก
            </h2>
            <p className="text-muted-foreground">{draft.ward}</p>
          </div>

          {items.length === 0 ? (
            <p className="rounded-control bg-muted px-4 py-3">ไม่มีค่าเปลี่ยน กดยืนยันเพื่อบันทึกว่าตรวจแล้ว</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {items.map((c) => (
                <li key={c.key} aria-label={c.label} className={c.needsReview ? "rounded-control border-2 border-warn bg-warn-soft p-3" : "rounded-control border border-border p-3"}>
                  <p className="text-sm font-semibold text-muted-foreground">{c.label}</p>
                  <p className="flex flex-wrap items-center gap-2 text-lg">
                    <span className="text-muted-foreground line-through decoration-1">{c.before}</span>
                    <ArrowRight aria-hidden size={18} className="shrink-0 text-muted-foreground" />
                    <span className="font-semibold tabular-nums">{c.after}</span>
                  </p>
                  {c.needsReview && (
                    <label className="mt-2 flex min-h-11 items-center gap-3 font-semibold text-warn">
                      <input type="checkbox" aria-label={`ตรวจแล้ว ${c.label}`} className="size-5 accent-primary" checked={checked.has(c.key)} onChange={() => toggle(c.key)} />
                      <span aria-hidden>ตรวจแล้ว</span>
                    </label>
                  )}
                </li>
              ))}
            </ul>
          )}

          {warningList.length > 0 && (
            <ul className="flex flex-col gap-2">
              {warningList.map(([key, text]) => (
                <li key={key} className="flex items-start gap-2 text-warn">
                  <AlertTriangle aria-hidden size={18} className="mt-1 shrink-0" />
                  <span>
                    {READING_LABEL[key]} {text}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {error && (
            <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3.5 py-2.5 text-danger">
              {error}
            </p>
          )}
        </div>

        <div className="flex gap-3 border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button variant="secondary" onClick={onBack} disabled={busy} className="flex-1">
            กลับไปแก้
          </Button>
          <Button onClick={onConfirm} loading={busy} loadingText="กำลังบันทึก…" disabled={pending > 0} className="flex-[2]">
            {error ? "ลองอีกครั้ง" : "ยืนยันบันทึก"}
          </Button>
        </div>
      </div>
    </div>
  );
}
