"use client";

import { CalendarCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { WEEKDAY_NAMES, type MaintenanceDay, type MaintenanceStatus } from "@/lib/maintenanceTypes";
import { cn } from "@/lib/utils";

const STATUS: Record<MaintenanceStatus, { label: string; className: string }> = {
  done: { label: "ทำแล้ว", className: "border-primary bg-primary-soft text-primary" },
  due: { label: "ต้องทำวันนี้", className: "border-danger bg-danger-soft text-danger-text" },
  missed: { label: "ไม่ได้ทำ", className: "border-danger text-danger-text" },
  upcoming: { label: "ยังไม่ถึงวัน", className: "border-border text-muted-foreground" },
};

function WardRows({ wards }: { wards: MaintenanceDay["wards"] }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {wards.map(({ ward, status }) => (
        <li key={ward} className="flex items-center justify-between gap-3">
          <span className="min-w-0 font-semibold">{ward}</span>
          <span className={cn("shrink-0 rounded-control border px-2 py-0.5 text-sm", STATUS[status].className)}>{STATUS[status].label}</span>
        </li>
      ))}
    </ul>
  );
}

/** ตารางบำรุงรักษาของสัปดาห์นี้ · ยังไม่ตั้งตาราง หรือโหลดไม่ได้ = ไม่แสดง (ไม่ให้บังข้อมูลน้ำยา) */
export function MaintenanceCard() {
  const [data, setData] = useState<{ today: string; days: MaintenanceDay[] } | null>(null);

  useEffect(() => {
    let stale = false;
    void api.post("getMaintenanceWeek").then((res) => {
      if (stale || !res.success || !Array.isArray(res.days)) return;
      setData({ today: String(res.today), days: res.days as MaintenanceDay[] });
    });
    return () => {
      stale = true;
    };
  }, []);

  if (!data || data.days.length === 0) return null;
  const today = data.days.find((d) => d.date === data.today);

  return (
    <section aria-label="ตารางบำรุงรักษา" className="flex flex-col gap-3 rounded-card border border-border bg-card p-4">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <CalendarCheck aria-hidden size={20} className="text-primary" />
        บำรุงรักษาวันนี้
      </h2>
      {today ? <WardRows wards={today.wards} /> : <p className="text-muted-foreground">วันนี้ไม่มีนัดบำรุงรักษา</p>}
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-primary">ดูทั้งสัปดาห์</summary>
        <ol className="flex flex-col gap-3 pt-1">
          {data.days.map((d) => (
            <li key={d.date} className="flex flex-col gap-1.5 border-t border-border pt-2">
              <h3 className="text-sm text-muted-foreground">
                วัน{WEEKDAY_NAMES[d.weekday - 1]} {Number(d.date.slice(8))}/{Number(d.date.slice(5, 7))}
              </h3>
              <WardRows wards={d.wards} />
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
