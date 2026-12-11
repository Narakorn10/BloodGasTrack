"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Toast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import { WEEKDAY_NAMES, WEEKDAY_SHORT, type WardSchedule } from "@/lib/maintenanceTypes";
import { thaiError } from "@/lib/messages";
import { isAdmin } from "@/lib/roles";
import { useSession } from "@/lib/sessionContext";
import { useRequestId } from "@/lib/useRequestId";
import { cn } from "@/lib/utils";

export default function MaintenanceSchedulePage() {
  const { user } = useSession();
  if (!isAdmin(user.role)) {
    return (
      <>
        <h1 className="text-2xl">ตารางบำรุงรักษา</h1>
        <p role="alert" className="rounded-card border border-border bg-card p-5">เฉพาะผู้ดูแลระบบ</p>
        <Link href="/dashboard/settings" className="inline-flex min-h-11 items-center font-semibold text-primary">กลับไปเมนูตั้งค่า</Link>
      </>
    );
  }
  return <ScheduleAdmin />;
}

function ScheduleAdmin() {
  const [wards, setWards] = useState<WardSchedule[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    void api.post("adminListMaintenanceSchedule").then((res) => {
      if (stale) return;
      if (!res.success || !Array.isArray(res.wards)) return setLoadError(thaiError(res.message));
      setLoadError("");
      setWards(res.wards as WardSchedule[]);
    });
    return () => {
      stale = true;
    };
  }, [attempt]);

  return (
    <>
      <div className="flex flex-col gap-1">
        <Link href="/dashboard/settings" className="inline-flex min-h-11 items-center gap-1 self-start font-semibold text-primary">
          <ChevronLeft aria-hidden size={20} />
          ตั้งค่า
        </Link>
        <h1 className="text-2xl">ตารางบำรุงรักษา</h1>
        <p className="text-muted-foreground">เลือกวันที่ต้องทำของแต่ละหอ ใช้ซ้ำทุกสัปดาห์</p>
      </div>

      {loadError && (
        <div className="flex flex-col gap-3 rounded-card border border-danger bg-danger-soft p-4 text-danger-text">
          <p role="alert">{loadError}</p>
          <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)} className="self-start">ลองอีกครั้ง</Button>
        </div>
      )}
      {!wards && !loadError && <p className="text-muted-foreground" role="status">กำลังโหลด…</p>}
      {wards?.length === 0 && <p className="rounded-card border border-border bg-card p-5">ยังไม่มีหอ</p>}
      <ul className="flex flex-col gap-3">
        {wards?.map((w) => (
          <li key={w.id}>
            <WardDays ward={w} onSaved={() => setToast(`บันทึกตารางของ ${w.name} แล้ว`)} />
          </li>
        ))}
      </ul>
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </>
  );
}

function WardDays({ ward, onSaved }: { ward: WardSchedule; onSaved: () => void }) {
  const [saved, setSaved] = useState(ward.weekdays);
  const [days, setDays] = useState(ward.weekdays);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRequestId();
  const changed = days.join() !== saved.join();

  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    const body = { wardId: ward.id, weekdays: days };
    const res = await api.post("adminSetMaintenanceSchedule", { ...body, requestId: requestId.get(JSON.stringify(body)) });
    setBusy(false);
    if (!res.success) return setError(thaiError(res.message));
    requestId.renew();
    setSaved(days);
    onSaved();
  }

  return (
    <fieldset className="flex flex-col gap-3 rounded-card border border-border bg-card p-4">
      <legend className="sr-only">{ward.name}</legend>
      <p aria-hidden className="font-semibold">{ward.name}</p>
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAY_SHORT.map((short, i) => {
          const day = i + 1;
          const on = days.includes(day);
          return (
            <button
              key={day}
              type="button"
              aria-label={`วัน${WEEKDAY_NAMES[i]}`}
              aria-pressed={on}
              disabled={busy}
              onClick={() => setDays(on ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b))}
              className={cn("min-h-11 rounded-control border font-semibold", on ? "border-primary bg-primary text-white" : "border-border bg-card text-muted-foreground")}
            >
              {short}
            </button>
          );
        })}
      </div>
      {error && <p role="alert" className="text-danger-text">{error}</p>}
      {changed && (
        <Button onClick={() => void save()} disabled={busy} className="self-start">
          {busy ? "กำลังบันทึก…" : "บันทึก"}
        </Button>
      )}
    </fieldset>
  );
}
