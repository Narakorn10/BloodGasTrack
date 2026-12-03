"use client";

import { ArrowRight, Download, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { EVENT_LABEL, fieldLabel, formatChangeValue } from "@/lib/logLabels";
import { thaiError } from "@/lib/messages";
import type { AuditLogEntry } from "@/lib/types";
import { hasFilters, LogFilters, NO_FILTERS, type LogFilterValues } from "./LogFilters";
import { Button } from "./ui/Button";
import { LogDetailDialog } from "./LogDetailDialog";
import { LogExportDialog } from "./LogExportDialog";

const PAGE = 20;
const MAX_CHANGES = 3;

type Loaded = { key: string; logs: AuditLogEntry[]; nextCursor: string | null; error: string };

function params(ward: string, f: LogFilterValues, cursor?: string): Record<string, unknown> {
  return {
    ward,
    limit: PAGE,
    ...(f.dateFrom && { dateFrom: f.dateFrom }),
    ...(f.dateTo && { dateTo: f.dateTo }),
    ...(f.eventTypes.length > 0 && { eventTypes: f.eventTypes }),
    ...(f.onlyWithComment && { onlyWithComment: true }),
    ...(f.query.trim() && { query: f.query.trim() }),
    ...(cursor && { cursor }),
  };
}

function filterSummary(f: LogFilterValues): string {
  if (!hasFilters(f)) return "ทั้งหมด (ไม่กรอง)";
  const parts: string[] = [];
  if (f.dateFrom || f.dateTo) parts.push(`วันที่ ${f.dateFrom || "…"} ถึง ${f.dateTo || "…"}`);
  if (f.eventTypes.length > 0) parts.push(f.eventTypes.map((t) => EVENT_LABEL[t] ?? t).join(", "));
  if (f.onlyWithComment) parts.push("เฉพาะที่มีหมายเหตุ");
  if (f.query.trim()) parts.push(`ค้นหา “${f.query.trim()}”`);
  return parts.join(" · ");
}

function LogItem({ log, onOpen }: { log: AuditLogEntry; onOpen: () => void }) {
  const shown = log.changes.slice(0, MAX_CHANGES);
  return (
    <li className="flex flex-col gap-2 rounded-card border border-border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-semibold">{log.actor.name || log.worker}</span>
        <time dateTime={log.timestamp} className="text-sm text-muted-foreground">
          {formatDateTime(log.timestamp)}
        </time>
      </div>
      <div className="flex flex-wrap gap-2">
        {log.eventTypes.map((t) => (
          <span key={t} className="rounded-full bg-primary-soft px-3 py-0.5 text-sm font-semibold text-primary">
            {EVENT_LABEL[t] ?? t}
          </span>
        ))}
      </div>
      {shown.length > 0 && (
        <div className="flex flex-col gap-1">
          {shown.map((c, i) => (
            <p key={`${c.field}-${i}`} className="flex flex-wrap items-center gap-x-2">
              <span className="text-muted-foreground">{fieldLabel(c.field)}</span>
              <span className="text-muted-foreground line-through decoration-1">{formatChangeValue(c.before)}</span>
              <ArrowRight aria-hidden size={16} className="shrink-0 text-muted-foreground" />
              <span className="font-semibold">{formatChangeValue(c.after)}</span>
            </p>
          ))}
          {log.changes.length > MAX_CHANGES && <p className="text-sm text-muted-foreground">และอีก {log.changes.length - MAX_CHANGES} รายการ</p>}
        </div>
      )}
      {log.comment.trim() && <p className="rounded-control bg-muted px-3 py-2">{log.comment}</p>}
      <Button variant="ghost" className="self-start" onClick={onOpen} aria-label={`ดูรายละเอียด ${formatDateTime(log.timestamp)}`}>
        ดูรายละเอียด
      </Button>
    </li>
  );
}

export function LogsList({ ward }: { ward: string }) {
  const [filters, setFilters] = useState<LogFilterValues>(NO_FILTERS);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [detail, setDetail] = useState<AuditLogEntry | null>(null);
  const [exporting, setExporting] = useState(false);
  const key = `${ward}#${attempt}#${JSON.stringify(filters)}`;
  const keyRef = useRef(key);
  useEffect(() => {
    keyRef.current = key;
  }, [key]);

  useEffect(() => {
    let stale = false;
    void api.post("getLogs", params(ward, filters)).then((res) => {
      if (stale) return;
      setLoaded(
        res.success
          ? { key, logs: res.logs as AuditLogEntry[], nextCursor: (res.nextCursor as string | null) ?? null, error: "" }
          : { key, logs: [], nextCursor: null, error: thaiError(res.message) },
      );
    });
    return () => {
      stale = true;
    };
  }, [ward, filters, key]);

  const current = loaded?.key === key ? loaded : null;

  async function loadMore() {
    if (!current?.nextCursor || moreBusy) return;
    const startKey = key;
    setMoreBusy(true);
    const res = await api.post("getLogs", params(ward, filters, current.nextCursor));
    setMoreBusy(false);
    if (keyRef.current !== startKey) return; // เปลี่ยนหอ/ตัวกรองระหว่างโหลด
    if (res.success) {
      setLoaded((prev) =>
        prev && prev.key === startKey
          ? { ...prev, logs: [...prev.logs, ...(res.logs as AuditLogEntry[])], nextCursor: (res.nextCursor as string | null) ?? null, error: "" }
          : prev,
      );
    } else {
      setLoaded((prev) => (prev && prev.key === startKey ? { ...prev, error: thaiError(res.message) } : prev));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <LogFilters applied={filters} onApply={setFilters} />
      <Button variant="secondary" className="self-start" onClick={() => setExporting(true)}>
        <Download aria-hidden size={18} />
        ส่งออกประวัติ (CSV)
      </Button>
      {!current && (
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <Loader2 aria-hidden size={18} className="animate-spin motion-reduce:animate-none" />
          กำลังโหลด…
        </p>
      )}
      {current?.error && (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-card border border-danger bg-danger-soft p-4 text-danger-text">
          <p>{current.error}</p>
          <Button variant="secondary" onClick={() => (current.logs.length > 0 ? void loadMore() : setAttempt((n) => n + 1))}>
            ลองอีกครั้ง
          </Button>
        </div>
      )}
      {current && !current.error && current.logs.length === 0 && (
        <p className="rounded-card border border-border bg-card p-5">{hasFilters(filters) ? "ไม่พบรายการที่ตรงกับตัวกรอง" : "ยังไม่มีประวัติ"}</p>
      )}
      {current && current.logs.length > 0 && (
        <ul className="flex flex-col gap-3">
          {current.logs.map((l) => (
            <LogItem key={l.id} log={l} onOpen={() => setDetail(l)} />
          ))}
        </ul>
      )}
      {current?.nextCursor && (
        <Button variant="secondary" block loading={moreBusy} loadingText="กำลังโหลด…" onClick={() => void loadMore()}>
          โหลดเพิ่ม
        </Button>
      )}
      {detail && <LogDetailDialog log={detail} onClose={() => setDetail(null)} />}
      {exporting && <LogExportDialog ward={ward} baseParams={params(ward, filters)} filterSummary={filterSummary(filters)} onClose={() => setExporting(false)} />}
    </div>
  );
}
