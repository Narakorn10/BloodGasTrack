"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import {
  applyOcrReadings, clearDraftLocally, draftFromLastRecord, draftToSavePayload, editDraft, markDraftSent, READING_KEYS, READING_LABEL, saveDraftLocally, setDraftField, validateDraft, warnDraft,
  type ReadingKey, type RecordDraft, type Waste,
} from "@/lib/draft";
import { bangkokDay, prettyValue } from "@/lib/format";
import { setFlash } from "@/lib/flash";
import { thaiError } from "@/lib/messages";
import { toReadings } from "@/lib/ocr/parse";
import type { BloodGasRecord } from "@/lib/types";
import { OcrCapture, type OcrCaptureDeps, type OcrCaptureResult } from "./ocr/OcrCapture";
import { ReadingFields } from "./ReadingFields";
import { ReviewSheet } from "./ReviewSheet";
import { Button } from "./ui/Button";
import { Field, inputClass } from "./ui/Field";

const SECTIONS = [
  { title: "Reagent", keys: { pct: "reagent", expiry: "reagentExpiry", lot: "reagentLot" } },
  { title: "Wash", keys: { pct: "wash", expiry: "washExpiry", lot: "washLot" } },
  { title: "QC", keys: { pct: "qc", expiry: "qcExpiry", lot: "qcLot" } },
] as const;

type Flag = "reagentPackChanged" | "washPackChanged" | "qcPackChanged" | "deprotein" | "condition";
const FLAGS: { key: Flag; label: string }[] = [
  { key: "reagentPackChanged", label: "เปลี่ยนแพ็ก Reagent ใหม่" },
  { key: "washPackChanged", label: "เปลี่ยนแพ็ก Wash ใหม่" },
  { key: "qcPackChanged", label: "เปลี่ยนแพ็ก QC ใหม่" },
  { key: "deprotein", label: "Deprotein" },
  { key: "condition", label: "Conditioning" },
];

interface RecordFormProps {
  ward: string;
  last: BloodGasRecord | null;
  /** ร่างที่กู้จากเครื่อง (ถ้ามี) */
  initialDraft?: RecordDraft | null;
  /** ใช้ในเทสต์เท่านั้น: แทนตัวโหลดรูป/OCR */
  ocrDeps?: Partial<OcrCaptureDeps>;
}

const hasOtherValues = (d: RecordDraft) => d.comment !== "" || d.waste !== "ไม่ได้ทิ้ง Waste" || FLAGS.some((f) => d[f.key]);

const PACK_FLAGS: readonly Flag[] = ["reagentPackChanged", "washPackChanged", "qcPackChanged"];
const UNREAD_NOTE = "อ่านไม่ได้ ยังเป็นค่าเดิม กรุณากรอกเอง (หรือยืนยันค่าเดิมในหน้ายืนยัน)";
const DOUBT_NOTE = "ค่านี้อ่านจากรูป กรุณาตรวจกับหน้าจอเครื่อง";

export function RecordForm({ ward, last, initialDraft = null, ocrDeps }: RecordFormProps) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const savingRef = useRef(false);
  const [draft, setDraft] = useState<RecordDraft>(() => initialDraft ?? draftFromLastRecord(ward, last));
  const [restored, setRestored] = useState(initialDraft !== null);
  const [showErrors, setShowErrors] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  // ผลอ่านดิบจากรูป + ภาพครอปแถบสถานะ: อยู่ใน memory เท่านั้น (ไม่ลง storage) หายเมื่อทิ้งร่าง/บันทึก/ออกจากหน้า
  const [ocr, setOcr] = useState<OcrCaptureResult | null>(null);
  const [skipped, setSkipped] = useState<Array<{ key: ReadingKey; typed: string; read: string; unsure: boolean }>>([]);

  const errors = validateDraft(draft);
  const ocrReadings = (d: RecordDraft, result: OcrCaptureResult) =>
    toReadings(result.cells, {
      today: bangkokDay(new Date()),
      previous: last,
      packChanged: { reagent: d.reagentPackChanged, wash: d.washPackChanged, qc: d.qcPackChanged },
    });
  const warnings: Partial<Record<ReadingKey, string>> = { ...warnDraft(draft) };
  if (ocr) {
    for (const k of READING_KEYS) {
      if (draft[k].unread) warnings[k] = UNREAD_NOTE;
      else if (draft[k].source === "ocr" && draft[k].needsReview) warnings[k] = DOUBT_NOTE;
    }
  }

  // ทุกครั้งที่ผู้ใช้แก้ เก็บร่างไว้ในเครื่อง (ผูกกับชื่อผู้ใช้) กันข้อมูลหายเมื่อ session หมดอายุ
  function commit(next: RecordDraft) {
    setDraft(next);
    saveDraftLocally(next);
  }

  function onOcrRead(result: OcrCaptureResult) {
    const readings = ocrReadings(draft, result);
    // ช่องที่ผู้ใช้พิมพ์เองแล้วไม่ถูกเขียนทับ: นับไว้บอกผู้ใช้
    setSkipped(
      READING_KEYS.flatMap((k) => {
        const r = readings[k], typed = String(draft[k].value ?? "").trim();
        return r && draft[k].source === "manual" && typed !== "" ? [{ key: k, typed, read: r.value === null ? "" : String(r.value), unsure: !r.confident }] : [];
      }),
    );
    setOcr(result);
    commit(applyOcrReadings(draft, readings));
  }

  // ติ๊ก/เอาติ๊ก "เปลี่ยนแพ็ก" หลังอ่านรูป → คำนวณความมั่นใจของช่องที่ยังเป็นค่าจากรูปใหม่ (กฎ "% กระโดด")
  function commitFlag(patch: Parameters<typeof editDraft>[1]) {
    let next = editDraft(draft, patch);
    if (ocr && PACK_FLAGS.some((f) => f in patch)) next = applyOcrReadings(next, ocrReadings(next, ocr), { onlyOcrSourced: true });
    commit(next);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const firstBad = READING_KEYS.find((k) => errors[k]);
    if (firstBad) {
      setShowErrors(true);
      const el = formRef.current?.querySelector<HTMLElement>(`[name="${firstBad}"]`);
      el?.focus();
      el?.scrollIntoView?.({ block: "center" });
      return;
    }
    setSaveError("");
    setReviewing(true);
  }

  async function confirm() {
    if (savingRef.current) return;
    savingRef.current = true;
    setBusy(true);
    setSaveError("");
    // เก็บว่าเคยส่งด้วย requestId นี้แล้ว (ลงเครื่องด้วย): ถ้าผลไม่ชัดเจนแล้วผู้ใช้แก้ค่า จะได้ requestId ใหม่
    const sending = markDraftSent(draft);
    setDraft(sending);
    saveDraftLocally(sending);
    const res = await api.post("saveRecord", { data: draftToSavePayload(sending) });
    if (res.success) {
      clearDraftLocally(ward);
      setOcr(null);
      setFlash("บันทึกแล้ว");
      router.push("/dashboard");
      return;
    }
    setSaveError(thaiError(res.message));
    savingRef.current = false;
    setBusy(false);
  }

  function discard() {
    clearDraftLocally(ward);
    setDraft(draftFromLastRecord(ward, last));
    setRestored(false);
    setShowErrors(false);
    setOcr(null);
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-1 flex-col gap-4">
      {restored && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-primary-soft px-4 py-3">
          <p>ร่างที่ยังไม่ได้บันทึก (กู้ให้จากเครื่องนี้)</p>
          <Button variant="secondary" onClick={discard}>
            ทิ้งร่าง
          </Button>
        </div>
      )}

      <OcrCapture onRead={onOcrRead} deps={ocrDeps} />
      {ocr && (
        <p role="status" className="rounded-control bg-primary-soft px-4 py-3">
          เติมค่าจากรูปแล้ว ตรวจค่าด้านล่างให้ตรงกับหน้าจอเครื่อง ช่องที่อ่านไม่ได้หรือไม่มั่นใจมีข้อความเตือน แล้วกด “ตรวจและบันทึก”
          {skipped.length > 0 && ` (ไม่เขียนทับ ${skipped.length} ช่องที่พิมพ์เองไว้แล้ว)`}
          {skipped.map((k) => (
            <span key={k.key} className="mt-1 block text-sm">
              {READING_LABEL[k.key]}: พิมพ์ {k.typed}
              {k.read ? `, รูปอ่านได้ ${prettyValue(k.read)}${k.unsure ? " (ไม่มั่นใจ)" : ""}` : ", รูปอ่านไม่ได้"}
            </span>
          ))}
        </p>
      )}

      {SECTIONS.map((s) => (
        <ReadingFields
          key={s.title}
          title={s.title}
          keys={s.keys}
          draft={draft}
          errors={showErrors ? errors : {}}
          warnings={warnings}
          onChange={(key: ReadingKey, v) => commit(setDraftField(draft, key, v))}
        />
      ))}

      <details open={hasOtherValues(draft) || undefined} className="rounded-card border border-border bg-card">
        <summary className="flex min-h-12 cursor-pointer items-center px-4 font-semibold">รายการอื่น ๆ</summary>
        <div className="flex flex-col gap-1 border-t border-border p-4">
          {FLAGS.map((f) => (
            <label key={f.key} className="flex min-h-11 items-center gap-3">
              <input type="checkbox" className="size-5 accent-primary" checked={draft[f.key]} onChange={(e) => commitFlag({ [f.key]: e.target.checked })} />
              {f.label}
            </label>
          ))}
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5 accent-primary"
              checked={draft.waste === "ทิ้ง Waste"}
              onChange={(e) => commit(editDraft(draft, { waste: (e.target.checked ? "ทิ้ง Waste" : "ไม่ได้ทิ้ง Waste") satisfies Waste }))}
            />
            ทิ้ง Waste ในรอบนี้
          </label>
          <div className="mt-3">
            <Field label="หมายเหตุ">
              <textarea className={`${inputClass} min-h-24`} rows={3} value={draft.comment} onChange={(e) => commit(editDraft(draft, { comment: e.target.value }))} />
            </Field>
          </div>
        </div>
      </details>

      <div className="sticky bottom-0 -mx-4 mt-auto border-t border-border bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Button type="submit" block>
          ตรวจและบันทึก
        </Button>
      </div>

      {reviewing && (
        <ReviewSheet draft={draft} last={last} warnings={warnDraft(draft)} evidence={ocr?.evidence ?? null} busy={busy} error={saveError} onBack={() => setReviewing(false)} onConfirm={() => void confirm()} />
      )}
    </form>
  );
}
