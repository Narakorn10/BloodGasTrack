"use client";

import { useRef, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { thaiError } from "@/lib/messages";
import type { SessionUser } from "@/lib/session";
import { Button } from "./ui/Button";
import { Field, inputClass } from "./ui/Field";
import { Sheet } from "./ui/Sheet";

const CHECKS = [
  { key: "servicePmPerformed", label: "ทำ PM" },
  { key: "serviceReagentChanged", label: "เปลี่ยน Reagent" },
  { key: "serviceWashChanged", label: "เปลี่ยน Wash" },
  { key: "serviceQcChanged", label: "เปลี่ยน QC" },
] as const;
type CheckKey = (typeof CHECKS)[number]["key"];
type Checks = Record<CheckKey, boolean>;
const NO_CHECKS: Checks = { servicePmPerformed: false, serviceReagentChanged: false, serviceWashChanged: false, serviceQcChanged: false };

interface ServiceReportFormProps {
  user: SessionUser;
  /** เรียกเมื่อส่งสำเร็จ (หน้าแม่แสดงข้อความ) */
  onSent: () => void;
}

export function ServiceReportForm({ user, onSent }: ServiceReportFormProps) {
  const single = user.wards.length === 1 ? user.wards[0] : "";
  const [ward, setWard] = useState(single);
  const [work, setWork] = useState("");
  const [comment, setComment] = useState("");
  const [checks, setChecks] = useState<Checks>(NO_CHECKS);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [showErrors, setShowErrors] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const savingRef = useRef(false);
  const sentRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  const errors = { ward: ward ? "" : "กรุณาเลือกหอ", work: work.trim() ? "" : "กรุณาระบุงานที่ทำ" };

  // แก้ข้อมูลหลังเคยส่งแล้ว (ผลอาจไม่ชัดเจน) = คำขอใหม่ ต้องใช้ requestId ใหม่; ลองซ้ำโดยไม่แก้ใช้ id เดิม
  function edit(apply: () => void) {
    if (sentRef.current) {
      sentRef.current = false;
      setRequestId(crypto.randomUUID());
    }
    apply();
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const firstBad = errors.ward ? "ward" : errors.work ? "serviceWork" : "";
    if (firstBad) {
      setShowErrors(true);
      formRef.current?.querySelector<HTMLElement>(`[name="${firstBad}"]`)?.focus();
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
    sentRef.current = true;
    const res = await api.post("saveServiceReport", { data: { ward, serviceWork: work.trim(), comment: comment.trim(), ...checks, requestId } });
    if (res.success) {
      setWork("");
      setComment("");
      setChecks(NO_CHECKS);
      setWard(single);
      setShowErrors(false);
      setReviewing(false);
      sentRef.current = false;
      setRequestId(crypto.randomUUID());
      onSent();
    } else {
      setSaveError(thaiError(res.message));
    }
    savingRef.current = false;
    setBusy(false);
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-1 flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 rounded-card border border-border bg-card p-4 sm:grid-cols-2">
        <Field label="บริษัท">
          <input className={inputClass} value={user.company} readOnly />
        </Field>
        <Field label="ชื่อช่าง">
          <input className={inputClass} value={user.fullName || user.username} readOnly />
        </Field>
      </div>

      <div className="flex flex-col gap-4 rounded-card border border-border bg-card p-4">
        {single ? (
          <p className="text-lg font-semibold">{single}</p>
        ) : (
          <Field label="หอ" error={showErrors ? errors.ward : ""}>
            <select name="ward" className={inputClass} value={ward} onChange={(e) => edit(() => setWard(e.target.value))}>
              <option value="">เลือกหอ</option>
              {user.wards.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="งานที่ทำ" error={showErrors ? errors.work : ""}>
          <textarea name="serviceWork" className={`${inputClass} min-h-28`} rows={4} value={work} onChange={(e) => edit(() => setWork(e.target.value))} />
        </Field>
        <div className="flex flex-col">
          {CHECKS.map((c) => (
            <label key={c.key} className="flex min-h-11 items-center gap-3">
              <input type="checkbox" className="size-5 accent-primary" checked={checks[c.key]} onChange={(e) => edit(() => setChecks({ ...checks, [c.key]: e.target.checked }))} />
              {c.label}
            </label>
          ))}
        </div>
        <Field label="หมายเหตุ">
          <textarea className={`${inputClass} min-h-20`} rows={2} value={comment} onChange={(e) => edit(() => setComment(e.target.value))} />
        </Field>
      </div>

      <div className="sticky bottom-0 -mx-4 mt-auto border-t border-border bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Button type="submit" block>
          ตรวจและส่งรายงาน
        </Button>
      </div>

      {reviewing && (
        <Sheet title="ตรวจก่อนบันทึก" subtitle={ward} busy={busy} error={saveError} onBack={() => setReviewing(false)} onConfirm={() => void confirm()}>
          <dl className="flex flex-col gap-3">
            <div>
              <dt className="text-sm font-semibold text-muted-foreground">งานที่ทำ</dt>
              <dd className="whitespace-pre-wrap text-lg">{work.trim()}</dd>
            </div>
            <div>
              <dt className="text-sm font-semibold text-muted-foreground">รายการที่ทำ</dt>
              <dd>{CHECKS.filter((c) => checks[c.key]).map((c) => c.label).join(", ") || "ไม่มี"}</dd>
            </div>
            {comment.trim() && (
              <div>
                <dt className="text-sm font-semibold text-muted-foreground">หมายเหตุ</dt>
                <dd className="whitespace-pre-wrap">{comment.trim()}</dd>
              </div>
            )}
          </dl>
        </Sheet>
      )}
    </form>
  );
}
