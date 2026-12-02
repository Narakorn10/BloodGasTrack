"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Field, inputClass } from "@/components/ui/Field";

// ตรงกับ MAX_WARD_NAME_LENGTH ใน server/admin/wards.ts (เซิร์ฟเวอร์ตรวจซ้ำเสมอ)
const MAX_WARD_NAME_LENGTH = 60;

interface Props {
  label: string;
  submitLabel: string;
  initial?: string;
  busy?: boolean;
  /** ข้อผิดจากเซิร์ฟเวอร์ (ภาษาไทยแล้ว) แสดงใต้ช่อง */
  serverError?: string;
  onSubmit: (name: string) => void;
  onCancel?: () => void;
}

/** ฟอร์มชื่อหอ ใช้ทั้งเพิ่มหอและเปลี่ยนชื่อ */
export function WardForm({ label, submitLabel, initial = "", busy = false, serverError = "", onSubmit, onCancel }: Props) {
  const [name, setName] = useState(initial);
  const [touched, setTouched] = useState(false);
  const trimmed = name.trim();
  const clientError = touched && trimmed === "" ? "กรุณากรอกชื่อหอ" : touched && [...trimmed].length > MAX_WARD_NAME_LENGTH ? `ชื่อหอยาวไม่เกิน ${MAX_WARD_NAME_LENGTH} ตัวอักษร` : "";

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (busy || trimmed === "" || [...trimmed].length > MAX_WARD_NAME_LENGTH) return;
    onSubmit(trimmed);
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3 rounded-card border border-border bg-card p-4">
      <Field label={label} error={clientError || serverError || undefined}>
        <input className={inputClass} name="wardName" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      </Field>
      <div className="flex gap-3">
        {onCancel && (
          <Button variant="secondary" onClick={onCancel} disabled={busy} className="flex-1">
            ยกเลิก
          </Button>
        )}
        <Button type="submit" loading={busy} loadingText="กำลังบันทึก…" className="flex-[2]">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
