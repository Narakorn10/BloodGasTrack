"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import type { LineGroupSettings } from "@/lib/settingsTypes";

export type LineForm = Pick<LineGroupSettings, "enabled" | "notifyExpiry" | "notifyLow">;

interface Props {
  group: LineGroupSettings;
  busy: boolean;
  checking: boolean;
  error: string;
  onRefresh: () => void;
  onUseDetected: (hint: string) => void;
  onSave: (form: LineForm) => void;
  onUnlink: () => void;
  onTest: () => void;
  onSendSummary: () => void;
}

const WEBHOOK_PATH = "/api/line/webhook";

export function LineGroupCard({ group, busy, checking, error, onRefresh, onUseDetected, onSave, onUnlink, onTest, onSendSummary }: Props) {
  const [enabled, setEnabled] = useState(group.enabled);
  const [notifyExpiry, setNotifyExpiry] = useState(group.notifyExpiry);
  const [notifyLow, setNotifyLow] = useState(group.notifyLow);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [confirmSummary, setConfirmSummary] = useState(false);
  const { detected } = group;

  return (
    <section aria-label="กลุ่ม Lab" className="flex flex-col gap-4 rounded-card border border-border bg-card p-4">
      <header className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-semibold">กลุ่ม Lab</h2>
        <span className={`rounded-full px-3 py-1 text-sm font-semibold ${group.linked ? "bg-primary-soft text-primary" : "bg-muted text-muted-foreground"}`}>
          {group.linked ? `ใช้กลุ่ม …${group.groupHint ?? ""}` : "ยังไม่ได้ผูกกลุ่ม"}
        </span>
      </header>

      {detected ? (
        <div className="flex flex-col gap-3 rounded-control border border-border p-3.5">
          <p>พบกลุ่ม …{detected.hint} ที่มีบอทอยู่ ถ้าเป็นกลุ่ม Lab ของคุณ กดใช้ แล้วส่งข้อความทดสอบเพื่อยืนยัน</p>
          <Button className="self-start" disabled={busy} onClick={() => onUseDetected(detected.hint)}>ใช้กลุ่มนี้</Button>
        </div>
      ) : (
        !group.linked && (
          <ol className="list-decimal space-y-1 pl-5">
            <li>ใน LINE Developers ของบอท ใส่ Webhook URL: <span className="break-all font-semibold">{typeof window === "undefined" ? WEBHOOK_PATH : window.location.origin + WEBHOOK_PATH}</span> แล้วเปิด Use webhook</li>
            <li>พิมพ์อะไรก็ได้ในกลุ่ม Lab ที่มีบอทอยู่</li>
            <li>กด “ตรวจหากลุ่ม”</li>
          </ol>
        )
      )}
      <Button variant="secondary" className="self-start" disabled={busy} loading={checking} loadingText="กำลังตรวจ…" onClick={onRefresh}>ตรวจหากลุ่ม</Button>

      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" className="size-5 accent-primary" checked={enabled} disabled={!group.linked} onChange={(e) => setEnabled(e.target.checked)} />
        <span className="font-semibold">เปิดการแจ้งเตือนเข้ากลุ่ม</span>
      </label>

      <fieldset className="flex flex-col gap-3" disabled={!group.linked}>
        <legend className="sr-only">เรื่องที่แจ้ง</legend>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 accent-primary" checked={notifyExpiry} onChange={(e) => setNotifyExpiry(e.target.checked)} />
          <span>น้ำยาใกล้หมดอายุ</span>
        </label>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 accent-primary" checked={notifyLow} onChange={(e) => setNotifyLow(e.target.checked)} />
          <span>ปริมาณเหลือต่ำกว่า 30%</span>
        </label>
        <p className="text-sm text-muted-foreground">ส่งจันทร์ พุธ ศุกร์ เวลา 08:00 น. บอกน้ำยาคงเหลือของทุกหอและงานที่ต้องทำ (รวมนัดบำรุงรักษา) · ข้อความไม่มีชื่อผู้บันทึกหรือหมายเหตุ</p>
      </fieldset>

      {error && <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3.5 py-2.5 text-danger-text">{error}</p>}

      {confirmUnlink && (
        <div className="flex flex-col gap-3 rounded-control border border-danger bg-danger-soft p-3.5 text-danger-text">
          <p>ยกเลิกแล้วกลุ่มนี้จะไม่ได้รับแจ้งเตือนของทุกหอ</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={busy} onClick={() => { setConfirmUnlink(false); onUnlink(); }}>ยืนยันยกเลิกการผูก</Button>
            <Button variant="secondary" onClick={() => setConfirmUnlink(false)}>ไม่ยกเลิก</Button>
          </div>
        </div>
      )}

      {confirmSummary && (
        <div className="flex flex-col gap-3 rounded-control border border-border p-3.5">
          <p>ส่งน้ำยาคงเหลือและงานที่ต้องทำของทุกหอเข้ากลุ่มเดี๋ยวนี้</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => { setConfirmSummary(false); onSendSummary(); }}>ยืนยันส่งสรุป</Button>
            <Button variant="secondary" onClick={() => setConfirmSummary(false)}>ไม่ส่ง</Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onSave({ enabled, notifyExpiry, notifyLow })} disabled={busy}>บันทึกการตั้งค่า</Button>
        {group.linked && <Button variant="secondary" onClick={onTest} disabled={busy}>ส่งข้อความทดสอบ</Button>}
        {group.linked && !confirmSummary && <Button variant="secondary" onClick={() => setConfirmSummary(true)} disabled={busy}>ส่งสรุปวันนี้เข้ากลุ่ม</Button>}
        {group.linked && !confirmUnlink && <Button variant="danger" onClick={() => setConfirmUnlink(true)} disabled={busy}>ยกเลิกการผูกกลุ่ม</Button>}
      </div>
    </section>
  );
}
