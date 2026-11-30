"use client";

import { useState } from "react";
import { EVENT_LABEL, EVENT_TYPES } from "@/lib/logLabels";
import type { LogEventType } from "@/lib/types";
import { Button } from "./ui/Button";
import { Field, inputClass } from "./ui/Field";

export interface LogFilterValues {
  dateFrom: string;
  dateTo: string;
  eventTypes: LogEventType[];
  onlyWithComment: boolean;
  query: string;
}
export const NO_FILTERS: LogFilterValues = { dateFrom: "", dateTo: "", eventTypes: [], onlyWithComment: false, query: "" };

export function hasFilters(f: LogFilterValues): boolean {
  return f.dateFrom !== "" || f.dateTo !== "" || f.eventTypes.length > 0 || f.onlyWithComment || f.query.trim() !== "";
}

/** ตัวกรองประวัติ: แก้แล้วยังไม่ส่งจนกว่าจะกด "ใช้ตัวกรอง" */
export function LogFilters({ applied, onApply }: { applied: LogFilterValues; onApply: (f: LogFilterValues) => void }) {
  const [f, setF] = useState(applied);
  const toggle = (t: LogEventType) => setF((p) => ({ ...p, eventTypes: p.eventTypes.includes(t) ? p.eventTypes.filter((x) => x !== t) : [...p.eventTypes, t] }));
  return (
    <details open={hasFilters(applied) || undefined} className="rounded-card border border-border bg-card">
      <summary className="flex min-h-12 cursor-pointer items-center px-4 font-semibold">ตัวกรอง</summary>
      <div className="flex flex-col gap-4 border-t border-border p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="ตั้งแต่วันที่">
            <input type="date" className={inputClass} value={f.dateFrom} onChange={(e) => setF({ ...f, dateFrom: e.target.value })} />
          </Field>
          <Field label="ถึงวันที่">
            <input type="date" className={inputClass} value={f.dateTo} onChange={(e) => setF({ ...f, dateTo: e.target.value })} />
          </Field>
        </div>
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-semibold">ชนิดเหตุการณ์</p>
          <div className="flex flex-wrap gap-2">
            {EVENT_TYPES.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={f.eventTypes.includes(t)}
                onClick={() => toggle(t)}
                className="min-h-11 rounded-full border border-input px-4 font-semibold aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
              >
                {EVENT_LABEL[t]}
              </button>
            ))}
          </div>
        </div>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 accent-primary" checked={f.onlyWithComment} onChange={(e) => setF({ ...f, onlyWithComment: e.target.checked })} />
          เฉพาะรายการที่มีหมายเหตุ
        </label>
        <Field label="ค้นหา" hint="ชื่อผู้บันทึก Lot หรือข้อความในหมายเหตุ">
          <input type="search" className={inputClass} value={f.query} onChange={(e) => setF({ ...f, query: e.target.value })} />
        </Field>
        <div className="flex gap-3">
          <Button
            variant="secondary"
            onClick={() => {
              setF(NO_FILTERS);
              onApply(NO_FILTERS);
            }}
          >
            ล้าง
          </Button>
          <Button onClick={() => onApply(f)} className="flex-1">
            ใช้ตัวกรอง
          </Button>
        </div>
      </div>
    </details>
  );
}
