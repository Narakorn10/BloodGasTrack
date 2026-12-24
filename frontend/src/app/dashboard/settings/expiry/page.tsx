"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Toast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import { isWarnDay, WARN_DAYS_MAX, WARN_DAYS_MIN, type ExpiryWarnDays } from "@/lib/expiryWarn";
import { formatDateTime } from "@/lib/format";
import { thaiError } from "@/lib/messages";
import { isAdmin } from "@/lib/roles";
import { useSession } from "@/lib/sessionContext";
import { useRequestId } from "@/lib/useRequestId";

const FIELDS = [
  { key: "reagent", label: "Reagent" },
  { key: "wash", label: "Wash" },
  { key: "qc", label: "QC" },
] as const;

export default function ExpiryWarnPage() {
  const { user } = useSession();
  if (!isAdmin(user.role)) {
    return (
      <>
        <h1 className="text-2xl">เตือนวันหมดอายุน้ำยา</h1>
        <p role="alert" className="rounded-card border border-border bg-card p-5">เฉพาะผู้ดูแลระบบ</p>
        <Link href="/dashboard/settings" className="inline-flex min-h-11 items-center font-semibold text-primary">กลับไปเมนูตั้งค่า</Link>
      </>
    );
  }
  return <ExpiryWarnAdmin />;
}

interface Loaded {
  days: ExpiryWarnDays;
  updatedBy: string;
  updatedAt: string;
}

function ExpiryWarnAdmin() {
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    void api.post("getExpiryWarnDays").then((res) => {
      if (stale) return;
      if (!res.success || !res.days) return setLoadError(thaiError(res.message));
      setLoadError("");
      setData({ days: res.days as ExpiryWarnDays, updatedBy: String(res.updatedBy ?? ""), updatedAt: String(res.updatedAt ?? "") });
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
        <h1 className="text-2xl">เตือนวันหมดอายุน้ำยา</h1>
        <p className="text-muted-foreground">การ์ดจะขึ้น “ต้องเปลี่ยน” เมื่อเหลือไม่เกินจำนวนวันที่ตั้ง ใช้เหมือนกันทุกหอ</p>
      </div>

      {loadError && (
        <div className="flex flex-col gap-3 rounded-card border border-danger bg-danger-soft p-4 text-danger-text">
          <p role="alert">{loadError}</p>
          <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)} className="self-start">ลองอีกครั้ง</Button>
        </div>
      )}
      {!data && !loadError && <p className="text-muted-foreground" role="status">กำลังโหลด…</p>}
      {data && (
        <WarnForm
          key={data.updatedAt}
          data={data}
          onSaved={() => {
            setToast("บันทึกแล้ว");
            setAttempt((n) => n + 1);
          }}
        />
      )}
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </>
  );
}

function WarnForm({ data, onSaved }: { data: Loaded; onSaved: () => void }) {
  const [values, setValues] = useState({ reagent: String(data.days.reagent), wash: String(data.days.wash), qc: String(data.days.qc) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRequestId();

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const days = { reagent: Number(values.reagent), wash: Number(values.wash), qc: Number(values.qc) };
    if (!isWarnDay(days.reagent) || !isWarnDay(days.wash) || !isWarnDay(days.qc)) return setError(thaiError("Invalid warn days"));
    setBusy(true);
    setError("");
    const res = await api.post("adminSetExpiryWarnDays", { days, requestId: requestId.get(JSON.stringify(days)) });
    setBusy(false);
    if (!res.success) return setError(thaiError(res.message));
    requestId.renew();
    onSaved();
  }

  return (
    <form onSubmit={(e) => void save(e)} noValidate className="flex flex-col gap-3 rounded-card border border-border bg-card p-4">
      <p className="font-semibold">เตือนก่อนหมดอายุ (วัน)</p>
      {FIELDS.map(({ key, label }) => (
        <label key={key} className="flex items-center justify-between gap-3">
          <span className="font-semibold">{label}</span>
          <input
            type="number"
            inputMode="numeric"
            min={WARN_DAYS_MIN}
            max={WARN_DAYS_MAX}
            value={values[key]}
            disabled={busy}
            onChange={(e) => setValues({ ...values, [key]: e.target.value })}
            className="min-h-11 w-24 rounded-control border border-border bg-card px-3 text-right tabular-nums"
          />
        </label>
      ))}
      {error && <p role="alert" className="text-danger-text">{error}</p>}
      <Button type="submit" disabled={busy} className="self-start">{busy ? "กำลังบันทึก…" : "บันทึก"}</Button>
      {data.updatedAt && <p className="text-sm text-muted-foreground">แก้ล่าสุด: {data.updatedBy} {formatDateTime(data.updatedAt)}</p>}
    </form>
  );
}
