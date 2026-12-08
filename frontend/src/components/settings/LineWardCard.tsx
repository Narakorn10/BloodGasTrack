"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, inputClass } from "@/components/ui/Field";
import type { LineWardSettings } from "@/lib/settingsTypes";

export type LineForm = Pick<LineWardSettings, "enabled" | "notifyExpiry" | "expiryDaysBefore" | "notifyLow" | "lowThresholdPct" | "notifyRecord">;

interface Props {
  ward: LineWardSettings;
  busy: boolean;
  error: string;
  onSave: (form: LineForm) => void;
  onSetGroup: (groupId: string) => void;
  onUnlink: () => void;
  onTest: () => void;
}

const toInt = (v: string) => (/^\d{1,3}$/.test(v.trim()) ? Number(v) : NaN);
// LINE group id = C + เลขฐาน 16 ตัวเล็ก 32 ตัว (ตรงกับฝั่งเซิร์ฟเวอร์)
const GROUP_ID = /^C[0-9a-f]{32}$/;

export function LineWardCard({ ward, busy, error, onSave, onSetGroup, onUnlink, onTest }: Props) {
  const [enabled, setEnabled] = useState(ward.enabled);
  const [notifyExpiry, setNotifyExpiry] = useState(ward.notifyExpiry);
  const [days, setDays] = useState(String(ward.expiryDaysBefore));
  const [notifyLow, setNotifyLow] = useState(ward.notifyLow);
  const [pct, setPct] = useState(String(ward.lowThresholdPct));
  const [notifyRecord, setNotifyRecord] = useState(ward.notifyRecord);
  const [touched, setTouched] = useState(false);
  const [groupId, setGroupId] = useState("");
  const [groupTouched, setGroupTouched] = useState(false);
  const groupError = groupTouched && !GROUP_ID.test(groupId.trim()) ? "Group ID ต้องขึ้นต้นด้วย C ตามด้วยตัวอักษร a-f/ตัวเลข 32 ตัว" : "";

  const daysN = toInt(days);
  const pctN = toInt(pct);
  const daysError = notifyExpiry && !(daysN >= 1 && daysN <= 90) ? "กรอกจำนวนวัน 1–90" : "";
  const pctError = notifyLow && !(pctN >= 1 && pctN <= 99) ? "กรอกเปอร์เซ็นต์ 1–99" : "";

  function save() {
    setTouched(true);
    if (daysError || pctError) return;
    onSave({
      enabled,
      notifyExpiry,
      expiryDaysBefore: daysN >= 1 && daysN <= 90 ? daysN : ward.expiryDaysBefore,
      notifyLow,
      lowThresholdPct: pctN >= 1 && pctN <= 99 ? pctN : ward.lowThresholdPct,
      notifyRecord,
    });
  }

  return (
    <section aria-label={ward.name} className="flex flex-col gap-4 rounded-card border border-border bg-card p-4">
      <header className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-semibold">{ward.name}</h2>
        <span className={`rounded-full px-3 py-1 text-sm font-semibold ${ward.linked ? "bg-primary-soft text-primary" : "bg-muted text-muted-foreground"}`}>
          {ward.linked ? `ใช้กลุ่ม …${ward.groupHint ?? ""}` : "ยังไม่ได้ใส่ Group ID"}
        </span>
      </header>

      {!ward.linked && (
        <div className="flex flex-col gap-3">
          <Field label="Group ID ของกลุ่มไลน์ที่บอทอยู่แล้ว" hint="บอทส่งแจ้งเตือนออกอย่างเดียว ไม่อ่านข้อความในกลุ่ม · ขึ้นต้นด้วย C ตามด้วยตัวอักษร/ตัวเลข 32 ตัว" error={groupError}>
            <input className={inputClass} autoComplete="off" spellCheck={false} value={groupId} onChange={(e) => setGroupId(e.target.value)} />
          </Field>
          <Button
            variant="secondary"
            disabled={busy}
            className="self-start"
            onClick={() => {
              setGroupTouched(true);
              if (GROUP_ID.test(groupId.trim())) onSetGroup(groupId.trim());
            }}
          >
            บันทึก Group ID
          </Button>
        </div>
      )}

      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" className="size-5 accent-primary" checked={enabled} disabled={!ward.linked} onChange={(e) => setEnabled(e.target.checked)} />
        <span className="font-semibold">เปิดการแจ้งเตือนของหอนี้</span>
      </label>

      <fieldset className="flex flex-col gap-3" disabled={!ward.linked}>
        <legend className="sr-only">เรื่องที่แจ้ง</legend>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 accent-primary" checked={notifyExpiry} onChange={(e) => setNotifyExpiry(e.target.checked)} />
          <span>น้ำยาใกล้หมดอายุ</span>
        </label>
        {notifyExpiry && (
          <Field label="เริ่มแจ้งก่อนหมดอายุ (วัน)" hint="แจ้งเมื่อเข้าช่วงนี้ และเตือนซ้ำที่ 7, 3, 1 วัน วันหมดอายุ และเมื่อเลยกำหนด" error={touched ? daysError : ""}>
            <input className={inputClass} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
        )}
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 accent-primary" checked={notifyLow} onChange={(e) => setNotifyLow(e.target.checked)} />
          <span>ปริมาณ % ต่ำกว่าเกณฑ์</span>
        </label>
        {notifyLow && (
          <Field label="แจ้งเมื่อ % ต่ำกว่า" hint="ตรวจเมื่อมีการบันทึกค่าใหม่ของช่องนั้น" error={touched ? pctError : ""}>
            <input className={inputClass} inputMode="numeric" value={pct} onChange={(e) => setPct(e.target.value)} />
          </Field>
        )}
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 accent-primary" checked={notifyRecord} onChange={(e) => setNotifyRecord(e.target.checked)} />
          <span>มีการบันทึก/แก้ไขใหม่ (ส่งทุกครั้ง อาจถี่)</span>
        </label>
        <p className="text-sm text-muted-foreground">ข้อความที่ส่งมีชื่อหอ ชื่อผู้บันทึก และค่า % เท่านั้น ไม่ส่งหมายเหตุ</p>
      </fieldset>

      {error && <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3.5 py-2.5 text-danger-text">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={busy}>บันทึกการตั้งค่า</Button>
        {ward.linked && <Button variant="secondary" onClick={onTest} disabled={busy}>ส่งข้อความทดสอบ</Button>}
        {ward.linked && <Button variant="danger" onClick={onUnlink} disabled={busy}>ยกเลิกการผูกกลุ่ม</Button>}
      </div>
    </section>
  );
}
