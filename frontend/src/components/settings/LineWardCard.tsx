"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, inputClass } from "@/components/ui/Field";
import type { LineWardSettings } from "@/lib/settingsTypes";

export type LineForm = Pick<LineWardSettings, "enabled" | "notifyExpiry" | "notifyLow">;

interface Props {
  ward: LineWardSettings;
  busy: boolean;
  error: string;
  onSave: (form: LineForm) => void;
  onSetGroup: (groupId: string) => void;
  onUnlink: () => void;
  onTest: () => void;
}

// LINE group id = C + เลขฐาน 16 ตัวเล็ก 32 ตัว (ตรงกับฝั่งเซิร์ฟเวอร์)
const GROUP_ID = /^C[0-9a-f]{32}$/;

export function LineWardCard({ ward, busy, error, onSave, onSetGroup, onUnlink, onTest }: Props) {
  const [enabled, setEnabled] = useState(ward.enabled);
  const [notifyExpiry, setNotifyExpiry] = useState(ward.notifyExpiry);
  const [notifyLow, setNotifyLow] = useState(ward.notifyLow);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [groupId, setGroupId] = useState("");
  const [groupTouched, setGroupTouched] = useState(false);
  const groupError = groupTouched && !GROUP_ID.test(groupId.trim()) ? "Group ID ต้องขึ้นต้นด้วย C ตามด้วยตัวอักษร a-f/ตัวเลข 32 ตัว" : "";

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
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 accent-primary" checked={notifyLow} onChange={(e) => setNotifyLow(e.target.checked)} />
          <span>ปริมาณเหลือต่ำกว่า 30%</span>
        </label>
        <p className="text-sm text-muted-foreground">ส่งสรุปวันละครั้งเวลา 08:00 น. · จำนวนวันเตือนตั้งที่เมนู “เตือนวันหมดอายุน้ำยา” · ข้อความไม่มีชื่อผู้บันทึกหรือหมายเหตุ</p>
      </fieldset>

      {error && <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3.5 py-2.5 text-danger-text">{error}</p>}

      {confirmUnlink && (
        <div className="flex flex-col gap-3 rounded-control border border-danger bg-danger-soft p-3.5 text-danger-text">
          <p>ยกเลิกแล้ว {ward.name} จะไม่ได้รับแจ้งเตือนทางไลน์ และต้องใส่ Group ID ใหม่</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={busy} onClick={() => { setConfirmUnlink(false); onUnlink(); }}>ยืนยันยกเลิกการผูก</Button>
            <Button variant="secondary" onClick={() => setConfirmUnlink(false)}>ไม่ยกเลิก</Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onSave({ enabled, notifyExpiry, notifyLow })} disabled={busy}>บันทึกการตั้งค่า</Button>
        {ward.linked && <Button variant="secondary" onClick={onTest} disabled={busy}>ส่งข้อความทดสอบ</Button>}
        {ward.linked && !confirmUnlink && <Button variant="danger" onClick={() => setConfirmUnlink(true)} disabled={busy}>ยกเลิกการผูกกลุ่ม</Button>}
      </div>
    </section>
  );
}
