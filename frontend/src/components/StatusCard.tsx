import { DEFAULT_WARN_DAYS, type ExpiryWarnDays } from "@/lib/expiryWarn";
import { formatDateTime, formatDay } from "@/lib/format";
import { reagentStatus } from "@/lib/status";
import type { BloodGasRecord } from "@/lib/types";
import { ButtonLink } from "./ui/Button";
import { BAR_COLOR, StatusBadge } from "./ui/StatusBadge";

const ROWS = [
  { name: "Reagent", pct: "reagent", expiry: "reagentExpiry", lot: "reagentLot" },
  { name: "Wash", pct: "wash", expiry: "washExpiry", lot: "washLot" },
  { name: "QC", pct: "qc", expiry: "qcExpiry", lot: "qcLot" },
] as const;

export const recordHref = (ward: string) => `/dashboard/record?ward=${encodeURIComponent(ward)}`;

interface StatusCardProps {
  record: BloodGasRecord | null;
  ward: string;
  /** ใช้ในเทสต์เพื่อกำหนดเวลาปัจจุบัน */
  now?: Date;
  /** จำนวนวันเตือนก่อนหมดอายุที่ผู้ดูแลตั้ง */
  warnDays?: ExpiryWarnDays;
}

export function StatusCard({ record, ward, now, warnDays = DEFAULT_WARN_DAYS }: StatusCardProps) {
  if (!record) {
    return (
      <section className="flex flex-col items-start gap-4 rounded-card border border-border bg-card p-5">
        <p className="text-lg font-semibold">ยังไม่มีการบันทึก</p>
        <p className="text-muted-foreground">หอนี้ยังไม่เคยบันทึกสถานะน้ำยา</p>
        <ButtonLink href={recordHref(ward)}>บันทึกครั้งแรก</ButtonLink>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        บันทึกล่าสุด {formatDateTime(record.timestamp)} โดย {record.worker || "—"}
      </p>
      <div className="flex flex-col gap-3">
        {ROWS.map((r) => {
          const pct = record[r.pct];
          const status = reagentStatus(pct, record[r.expiry], now, warnDays[r.pct]);
          return (
            <div key={r.name} role="group" aria-label={r.name} className="flex flex-col gap-3 rounded-card border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-lg">{r.name}</h3>
                <StatusBadge level={status.level} label={status.label} />
              </div>
              <div className="flex items-baseline gap-3">
                <span className="text-3xl font-semibold tabular-nums">{pct === null ? "—" : `${pct}%`}</span>
                {status.reason && <span className="text-sm text-muted-foreground">{status.reason}</span>}
              </div>
              {pct !== null && (
                <div
                  role="progressbar"
                  aria-label={`${r.name} เหลือ`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  className="h-2.5 overflow-hidden rounded-full bg-muted"
                >
                  <div className={`h-full rounded-full ${BAR_COLOR[status.level]}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
                </div>
              )}
              <p className="flex flex-wrap gap-x-4 text-sm text-muted-foreground">
                <span>หมดอายุ {formatDay(record[r.expiry])}</span>
                <span>Lot {record[r.lot] || "—"}</span>
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
