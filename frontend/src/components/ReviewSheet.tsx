"use client";

import { AlertTriangle, ArrowRight, ScanText } from "lucide-react";
import { useMemo, useState } from "react";
import { diffDraft, READING_KEYS, READING_LABEL, type ChangeKey, type DraftChange, type ReadingKey, type RecordDraft } from "@/lib/draft";
import { prettyValue } from "@/lib/format";
import type { PixelImage } from "@/lib/ocr/pixels";
import type { BloodGasRecord } from "@/lib/types";
import { EvidenceImage } from "./ocr/EvidenceImage";
import { Sheet } from "./ui/Sheet";

interface ReviewSheetProps {
  draft: RecordDraft;
  last: BloodGasRecord | null;
  /** คำเตือนที่ไม่บล็อก เช่น วันหมดอายุที่ผ่านไปแล้ว */
  warnings: Partial<Record<ReadingKey, string>>;
  busy: boolean;
  /** ข้อความผิดของการบันทึกครั้งล่าสุด (ว่าง = ไม่มี) */
  error: string;
  /** ภาพครอปแถบสถานะที่ระบบอ่าน (อยู่ใน memory เท่านั้น) — แสดงบนสุดเสมอเมื่อมีค่าจากรูป */
  evidence?: PixelImage | null;
  onBack: () => void;
  onConfirm: () => void;
}

const NONE_VALUE = "—"; // ค่าที่ diffDraft ใช้แทนช่องว่าง

interface ReviewItem extends DraftChange {
  fromOcr: boolean;
  /** ระบบอ่านจากรูปไม่ได้ ยังเป็นค่าเดิมของครั้งก่อน */
  unread: boolean;
  /** ค่าเท่ากับครั้งก่อน (แสดงเพราะมาจากรูป คนต้องเห็นทุกค่าที่ระบบเติม) */
  unchanged: boolean;
}

/** หน้ายืนยันก่อนบันทึก: ทุกการบันทึกต้องผ่านหน้านี้; ช่องที่ต้องตรวจ (needsReview) ต้องติ๊กก่อน
 * ค่าจากรูป (source "ocr") แสดงครบทุกช่องเสมอ + ภาพครอป; ถ้าไม่มีภาพ (เช่น ร่างที่กู้จากเครื่อง) ต้องติ๊กตรวจทุกช่องที่มาจากรูป */
export function ReviewSheet({ draft, last, warnings, busy, error, evidence = null, onBack, onConfirm }: ReviewSheetProps) {
  const [checked, setChecked] = useState<ReadonlySet<ChangeKey>>(new Set());
  const ocrKeys = READING_KEYS.filter((k) => draft[k].source === "ocr");
  const evidenceMissing = ocrKeys.length > 0 && !evidence;

  const items = useMemo<ReviewItem[]>(() => {
    const changes = diffDraft(draft, last);
    const listed = new Set<ChangeKey>(changes.map((c) => c.key));
    const forced = (k: ReadingKey) => draft[k].needsReview || draft[k].unread === true || (draft[k].source === "ocr" && evidenceMissing);
    const changed = changes.map<ReviewItem>((c) => {
      const isReading = (READING_KEYS as readonly string[]).includes(c.key);
      const k = c.key as ReadingKey;
      return { ...c, needsReview: isReading ? forced(k) : c.needsReview, fromOcr: isReading && draft[k].source === "ocr", unread: isReading && draft[k].unread === true, unchanged: false };
    });
    // ช่องจากรูปที่ค่าเท่าเดิม ก็ต้องแสดงให้คนเห็น (และช่องที่ต้องตรวจแต่ค่าเท่าเดิม)
    const rest = READING_KEYS.filter((k) => !listed.has(k) && (draft[k].source === "ocr" || draft[k].needsReview || draft[k].unread)).map<ReviewItem>((k) => {
      const v = String(draft[k].value ?? "").trim();
      return { key: k, label: READING_LABEL[k], before: v, after: v, needsReview: forced(k), fromOcr: draft[k].source === "ocr", unread: draft[k].unread === true, unchanged: true };
    });
    return [...changed, ...rest];
  }, [draft, last, evidenceMissing]);

  const pending = items.filter((i) => i.needsReview && !checked.has(i.key)).length;
  const warningList = Object.entries(warnings) as [ReadingKey, string][];

  const toggle = (key: ChangeKey) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <Sheet title="ตรวจก่อนบันทึก" subtitle={draft.ward} busy={busy} error={error} confirmDisabled={pending > 0} onBack={onBack} onConfirm={onConfirm}>
      {evidence && ocrKeys.length > 0 && (
        <figure className="flex flex-col gap-1.5">
          <EvidenceImage image={evidence} label="ภาพแถบสถานะที่ระบบอ่านค่า" />
          <figcaption className="text-sm text-muted-foreground">ภาพที่ระบบอ่านค่า (เฉพาะแถบสถานะ ไม่เก็บไว้) — เทียบกับค่าด้านล่างก่อนยืนยัน</figcaption>
        </figure>
      )}
      {evidenceMissing && (
        <p className="flex items-start gap-2 rounded-control border border-warn bg-warn-soft px-3.5 py-2.5 text-warn">
          <AlertTriangle aria-hidden size={18} className="mt-1 shrink-0" />
          <span>ไม่มีภาพประกอบ (ระบบไม่เก็บรูปไว้) ตรวจค่าที่อ่านจากรูปกับหน้าจอเครื่องแล้วติ๊ก “ตรวจแล้ว” ทุกช่อง</span>
        </p>
      )}
      {items.length === 0 ? (
        <p className="rounded-control bg-muted px-4 py-3">ไม่มีค่าเปลี่ยน กดยืนยันเพื่อบันทึกว่าตรวจแล้ว</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((c) => (
            <li key={c.key} aria-label={c.label} className={c.needsReview ? "rounded-control border-2 border-warn bg-warn-soft p-3" : "rounded-control border border-border p-3"}>
              <p className="flex items-center justify-between gap-2 text-sm font-semibold text-muted-foreground">
                <span>{c.label}</span>
                {c.fromOcr && (
                  <span className="inline-flex items-center gap-1 rounded-control bg-primary-soft px-2 py-0.5 text-primary">
                    <ScanText aria-hidden size={14} />
                    อ่านจากรูป
                  </span>
                )}
              </p>
              {c.unchanged ? (
                <p className="flex flex-wrap items-baseline gap-2 text-lg">
                  <span className="font-semibold tabular-nums">{prettyValue(c.after)}</span>
                  <span className="text-sm text-muted-foreground">เท่าค่าครั้งก่อน</span>
                </p>
              ) : (
                <p className="flex flex-wrap items-center gap-2 text-lg">
                  <span className="text-muted-foreground line-through decoration-1">{prettyValue(c.before)}</span>
                  <ArrowRight aria-hidden size={18} className="shrink-0 text-muted-foreground" />
                  <span className="font-semibold tabular-nums">{prettyValue(c.after)}</span>
                </p>
              )}
              {c.unread && (
                <p className="mt-1 flex items-start gap-2 font-semibold text-warn">
                  <AlertTriangle aria-hidden size={18} className="mt-0.5 shrink-0" />
                  {c.after === "" || c.after === NONE_VALUE
                    ? "อ่านจากรูปไม่ได้ — ช่องนี้ยังว่าง (ไม่มีค่าครั้งก่อน) กลับไปกรอกเองได้"
                    : "อ่านจากรูปไม่ได้ — ยังเป็นค่าเดิม (ครั้งก่อน) ถ้าไม่ถูกให้กลับไปแก้"}
                </p>
              )}
              {c.needsReview && (
                <label className="mt-2 flex min-h-11 items-center gap-3 font-semibold text-warn">
                  <input type="checkbox" aria-label={`ตรวจแล้ว ${c.label}`} className="size-5 accent-primary" checked={checked.has(c.key)} onChange={() => toggle(c.key)} />
                  <span aria-hidden>{c.unread ? (c.after === "" || c.after === NONE_VALUE ? "ยืนยันว่าเว้นว่าง" : "ยืนยันใช้ค่าเดิม") : "ตรวจแล้ว"}</span>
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
    </Sheet>
  );
}
