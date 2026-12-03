"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { csvFileName, downloadCsv, logsToCsv } from "@/lib/logExport";
import { thaiError } from "@/lib/messages";
import type { AuditLogEntry } from "@/lib/types";
import { Button } from "./ui/Button";
import { Modal } from "./ui/Modal";

const EXPORT_PAGE = 50; // ตรงกับ MAX_LIMIT ของเซิร์ฟเวอร์
export const EXPORT_MAX_ROWS = 2000;

interface Props {
  ward: string;
  /** พารามิเตอร์ตัวกรองเดียวกับที่หน้ารายการใช้อยู่ (ไม่รวม cursor/limit) */
  baseParams: Record<string, unknown>;
  filterSummary: string;
  onClose: () => void;
}

/** ป็อปอัปส่งออกประวัติเป็น CSV: ดึงทุกหน้าตามตัวกรองปัจจุบัน (สูงสุด 2,000 รายการ) แล้วดาวน์โหลดในเครื่อง ไม่ส่งไปที่อื่น */
export function LogExportDialog({ ward, baseParams, filterSummary, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ rows: number; truncated: boolean } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function run() {
    setBusy(true);
    setError("");
    setDone(null);
    setCount(0);
    const all: AuditLogEntry[] = [];
    let cursor: string | undefined;
    let truncated = false;
    for (;;) {
      const res = await api.post("getLogs", { ...baseParams, ward, limit: EXPORT_PAGE, ...(cursor && { cursor }) });
      if (!alive.current) return; // ปิดป็อปอัประหว่างดึง: ทิ้งผล ไม่ดาวน์โหลด
      if (!res.success) {
        setError(thaiError(res.message));
        setBusy(false);
        return;
      }
      all.push(...(res.logs as AuditLogEntry[]));
      setCount(all.length);
      const next = (res.nextCursor as string | null) ?? null;
      if (all.length >= EXPORT_MAX_ROWS) {
        truncated = next !== null || all.length > EXPORT_MAX_ROWS;
        all.length = Math.min(all.length, EXPORT_MAX_ROWS);
        break;
      }
      if (!next) break;
      cursor = next;
    }
    if (all.length > 0) downloadCsv(logsToCsv(all), csvFileName(ward));
    setDone({ rows: all.length, truncated });
    setBusy(false);
  }

  return (
    <Modal
      title="ส่งออกประวัติ (CSV)"
      onClose={onClose}
      locked={busy}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy} className="flex-1">
            {done ? "ปิด" : "ยกเลิก"}
          </Button>
          <Button onClick={() => void run()} loading={busy} loadingText={`กำลังดึง ${count} รายการ…`} className="flex-[2]">
            {error ? "ลองอีกครั้ง" : done ? "ส่งออกอีกครั้ง" : "ส่งออก"}
          </Button>
        </>
      }
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">หอ</dt>
        <dd className="font-semibold">{ward}</dd>
        <dt className="text-muted-foreground">ตัวกรอง</dt>
        <dd>{filterSummary}</dd>
        <dt className="text-muted-foreground">ไฟล์</dt>
        <dd>CSV (เปิดใน Excel ได้ ภาษาไทยไม่เพี้ยน)</dd>
      </dl>
      <p className="rounded-control bg-muted px-3 py-2 text-sm">ไฟล์มีชื่อผู้บันทึก เวลา และหมายเหตุ ดาวน์โหลดลงเครื่องนี้เท่านั้น กรุณาเก็บรักษาตามนโยบายของหน่วยงาน สูงสุด {EXPORT_MAX_ROWS.toLocaleString("th-TH")} รายการต่อครั้ง</p>
      {error && (
        <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3.5 py-2.5 text-danger-text">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="rounded-control border border-ok px-3.5 py-2.5 font-semibold text-ok-text">
          {done.rows === 0
            ? "ไม่มีรายการตามตัวกรองนี้ จึงไม่ได้สร้างไฟล์"
            : `ส่งออกแล้ว ${done.rows.toLocaleString("th-TH")} รายการ${done.truncated ? ` (ถึงขีดสูงสุด ${EXPORT_MAX_ROWS.toLocaleString("th-TH")} — ให้แคบตัวกรองแล้วส่งออกส่วนที่เหลือ)` : ""}`}
        </p>
      )}
    </Modal>
  );
}
