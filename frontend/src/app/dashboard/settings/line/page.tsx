"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { LineWardCard, type LineForm } from "@/components/settings/LineWardCard";
import { Button } from "@/components/ui/Button";
import { Toast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import { thaiError } from "@/lib/messages";
import { isAdmin } from "@/lib/roles";
import { useSession } from "@/lib/sessionContext";
import type { LineConfigured, LineWardSettings } from "@/lib/settingsTypes";

export default function LineSettingsPage() {
  const { user } = useSession();
  if (!isAdmin(user.role)) {
    return (
      <>
        <h1 className="text-2xl">แจ้งเตือนผ่านไลน์</h1>
        <p role="alert" className="rounded-card border border-border bg-card p-5">เฉพาะผู้ดูแลระบบ</p>
        <Link href="/dashboard/settings" className="inline-flex min-h-11 items-center font-semibold text-primary">กลับไปเมนูตั้งค่า</Link>
      </>
    );
  }
  return <LineAdmin />;
}

const MISSING: Array<[keyof LineConfigured, string]> = [
  ["push", "LINE_CHANNEL_ACCESS_TOKEN"],
  ["cron", "CRON_SECRET"],
];

function LineAdmin() {
  const [wards, setWards] = useState<LineWardSettings[] | null>(null);
  const [configured, setConfigured] = useState<LineConfigured | null>(null);
  const [loadError, setLoadError] = useState("");
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const load = () => setAttempt((n) => n + 1);

  useEffect(() => {
    let stale = false;
    void api.post("adminGetLineSettings").then((res) => {
      if (stale) return;
      if (!res.success || !Array.isArray(res.wards)) return setLoadError(thaiError(res.message));
      setLoadError("");
      setWards(res.wards as LineWardSettings[]);
      setConfigured((res.configured as LineConfigured | undefined) ?? null);
    });
    return () => {
      stale = true;
    };
  }, [attempt]);

  // คำขอเขียนใช้ requestId ใหม่ทุกครั้งที่กด (การกดซ้ำถูกกันด้วยปุ่มที่ล็อกระหว่างทำงาน)
  async function run(wardId: number, action: string, body: Record<string, unknown>, done: string) {
    if (busy) return;
    setBusy(true);
    setErrors((e) => ({ ...e, [wardId]: "" }));
    const res = await api.post(action, { wardId, ...body, requestId: crypto.randomUUID() });
    setBusy(false);
    if (!res.success) return setErrors((e) => ({ ...e, [wardId]: thaiError(res.message) }));
    setToast(done);
    load();
  }

  const missing = configured ? MISSING.filter(([k]) => !configured[k]).map(([, name]) => name) : [];

  return (
    <>
      <div className="flex flex-col gap-1">
        <Link href="/dashboard/settings" className="inline-flex min-h-11 items-center gap-1 self-start font-semibold text-primary">
          <ChevronLeft aria-hidden size={20} />
          ตั้งค่า
        </Link>
        <h1 className="text-2xl">แจ้งเตือนผ่านไลน์</h1>
        <p className="text-muted-foreground">ใส่ Group ID ของกลุ่มไลน์ของแต่ละหอ แล้วเลือกเรื่องที่ให้บอทส่งแจ้งเตือน (บอทส่งออกอย่างเดียว ไม่รับข้อความ)</p>
      </div>

      {missing.length > 0 && (
        <p role="alert" className="rounded-card border border-warn bg-card p-4 text-warn">
          เซิร์ฟเวอร์ยังตั้งค่าไม่ครบ: {missing.join(", ")} (ตั้งใน Vercel › Environment Variables) จนกว่าจะครบ บอทจะยังไม่ส่งข้อความ
        </p>
      )}
      {loadError && (
        <div className="flex flex-col gap-3 rounded-card border border-danger bg-danger-soft p-4 text-danger-text">
          <p role="alert">{loadError}</p>
          <Button variant="secondary" onClick={load} className="self-start">ลองอีกครั้ง</Button>
        </div>
      )}
      {!wards && !loadError && <p className="text-muted-foreground" role="status">กำลังโหลด…</p>}

      {wards?.map((w) => (
        <LineWardCard
          key={`${w.wardId}:${w.linked}:${w.enabled}:${w.notifyExpiry}:${w.expiryDaysBefore}:${w.notifyLow}:${w.lowThresholdPct}:${w.notifyRecord}`}
          ward={w}
          busy={busy}
          error={errors[w.wardId] ?? ""}
          onSave={(f: LineForm) => void run(w.wardId, "adminUpdateLineSettings", { ...f }, "บันทึกการตั้งค่าแล้ว")}
          onSetGroup={(groupId) => void run(w.wardId, "adminSetLineGroup", { groupId }, "บันทึก Group ID แล้ว — กดส่งข้อความทดสอบ แล้วจึงเปิดการแจ้งเตือน")}
          onUnlink={() => void run(w.wardId, "adminUnlinkLineGroup", {}, "ยกเลิกการผูกกลุ่มแล้ว")}
          onTest={() => void run(w.wardId, "adminSendLineTest", {}, "ส่งข้อความทดสอบแล้ว")}
        />
      ))}
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </>
  );
}
