"use client";

import { ArrowRight } from "lucide-react";
import { formatDay, formatDateTime } from "@/lib/format";
import { EVENT_LABEL, fieldLabel, formatChangeValue } from "@/lib/logLabels";
import type { AuditLogEntry } from "@/lib/types";
import { Modal } from "./ui/Modal";
import { Button } from "./ui/Button";

const ROWS = [
  { name: "Reagent", pct: "reagent", expiry: "reagentExpiry", lot: "reagentLot" },
  { name: "Wash", pct: "wash", expiry: "washExpiry", lot: "washLot" },
  { name: "QC", pct: "qc", expiry: "qcExpiry", lot: "qcLot" },
] as const;

/** ป็อปอัปดูรายละเอียดบันทึกประวัติหนึ่งรายการ: ค่าทั้งหมด การเปลี่ยนแปลงทุกรายการ และหมายเหตุ (อ่านอย่างเดียว) */
export function LogDetailDialog({ log, onClose }: { log: AuditLogEntry; onClose: () => void }) {
  return (
    <Modal
      title="รายละเอียดประวัติ"
      onClose={onClose}
      footer={
        <Button variant="secondary" block onClick={onClose}>
          ปิด
        </Button>
      }
    >
      <div>
        <p className="font-semibold">{log.actor.name || log.worker}</p>
        <p className="text-sm text-muted-foreground">
          {formatDateTime(log.timestamp)} · {log.ward}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {log.eventTypes.map((t) => (
            <span key={t} className="rounded-full bg-primary-soft px-3 py-0.5 text-sm font-semibold text-primary">
              {EVENT_LABEL[t] ?? t}
            </span>
          ))}
        </div>
      </div>

      <section aria-label="ค่าตอนบันทึก" className="flex flex-col gap-2">
        <h3 className="text-base">ค่าตอนบันทึก</h3>
        <ul className="flex flex-col gap-2">
          {ROWS.map((r) => (
            <li key={r.name} className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-control border border-border p-3">
              <span className="font-semibold">{r.name}</span>
              <span className="text-lg font-semibold tabular-nums">{log[r.pct] === null ? "—" : `${log[r.pct]}%`}</span>
              <span className="basis-full text-sm text-muted-foreground">
                หมดอายุ {formatDay(log[r.expiry])} · Lot {log[r.lot] || "—"}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="สิ่งที่เปลี่ยน" className="flex flex-col gap-2">
        <h3 className="text-base">สิ่งที่เปลี่ยน ({log.changes.length})</h3>
        {log.changes.length === 0 ? (
          <p className="text-muted-foreground">ไม่มีรายการเปลี่ยนแปลง</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {log.changes.map((c, i) => (
              <li key={`${c.field}-${i}`} className="flex flex-wrap items-center gap-x-2">
                <span className="text-muted-foreground">{fieldLabel(c.field)}</span>
                <span className="text-muted-foreground line-through decoration-1">{formatChangeValue(c.before)}</span>
                <ArrowRight aria-hidden size={16} className="shrink-0 text-muted-foreground" />
                <span className="font-semibold">{formatChangeValue(c.after)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {log.comment.trim() && (
        <section aria-label="หมายเหตุ" className="flex flex-col gap-2">
          <h3 className="text-base">หมายเหตุ</h3>
          <p className="rounded-control bg-muted px-3 py-2">{log.comment}</p>
        </section>
      )}
    </Modal>
  );
}
