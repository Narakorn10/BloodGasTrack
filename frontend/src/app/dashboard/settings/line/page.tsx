"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { LineGroupCard, type LineForm } from "@/components/settings/LineGroupCard";
import { Button } from "@/components/ui/Button";
import { Toast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import { thaiError } from "@/lib/messages";
import { isAdmin } from "@/lib/roles";
import { useSession } from "@/lib/sessionContext";
import type { LineConfigured, LineGroupSettings } from "@/lib/settingsTypes";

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
  ["webhook", "LINE_CHANNEL_SECRET"],
  ["cron", "CRON_SECRET"],
];

function LineAdmin() {
  const [group, setGroup] = useState<LineGroupSettings | null>(null);
  const [configured, setConfigured] = useState<LineConfigured | null>(null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [checking, setChecking] = useState(false);
  const load = () => setAttempt((n) => n + 1);

  useEffect(() => {
    let stale = false;
    void api.post("adminGetLineSettings").then((res) => {
      if (stale) return;
      if (!res.success || !res.group) return setLoadError(thaiError(res.message));
      setLoadError("");
      setGroup(res.group as LineGroupSettings);
      setConfigured((res.configured as LineConfigured | undefined) ?? null);
    });
    return () => {
      stale = true;
    };
  }, [attempt]);

  // คำขอเขียนใช้ requestId ใหม่ทุกครั้งที่กด (การกดซ้ำถูกกันด้วยปุ่มที่ล็อกระหว่างทำงาน)
  async function run(action: string, body: Record<string, unknown>, done: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    const res = await api.post(action, { ...body, requestId: crypto.randomUUID() });
    setBusy(false);
    if (!res.success) return setError(thaiError(res.message));
    setToast(done);
    load();
  }

  // ปุ่ม "ตรวจหากลุ่ม" ต้องตอบทุกครั้ง แม้ข้อมูลยังเหมือนเดิม
  async function check() {
    if (busy || checking) return;
    setChecking(true);
    setError("");
    setToast(null);
    const res = await api.post("adminGetLineSettings");
    setChecking(false);
    if (!res.success || !res.group) return setError(thaiError(res.message));
    const next = res.group as LineGroupSettings;
    setGroup(next);
    setConfigured((res.configured as LineConfigured | undefined) ?? null);
    setToast(next.detected ? "พบกลุ่มแล้ว" : "ยังไม่พบกลุ่ม — พิมพ์ในกลุ่มอีกครั้ง แล้วกดตรวจใหม่");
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
        <p className="text-muted-foreground">กลุ่มไลน์ของเจ้าหน้าที่ Lab กลุ่มเดียว รับแจ้งเตือนของทุกหอ</p>
      </div>

      {missing.length > 0 && (
        <p role="alert" className="rounded-card border border-warn bg-card p-4 text-warn">
          เซิร์ฟเวอร์ยังตั้งค่าไม่ครบ: {missing.join(", ")} (ตั้งใน Vercel › Environment Variables)
        </p>
      )}
      {loadError && (
        <div className="flex flex-col gap-3 rounded-card border border-danger bg-danger-soft p-4 text-danger-text">
          <p role="alert">{loadError}</p>
          <Button variant="secondary" onClick={load} className="self-start">ลองอีกครั้ง</Button>
        </div>
      )}
      {!group && !loadError && <p className="text-muted-foreground" role="status">กำลังโหลด…</p>}

      {group && (
        <LineGroupCard
          key={`${group.groupHint}:${group.enabled}:${group.notifyExpiry}:${group.notifyLow}`}
          group={group}
          busy={busy}
          error={error}
          checking={checking}
          onRefresh={() => void check()}
          onUseDetected={(hint) => void run("adminUseDetectedLineGroup", { hint }, "ผูกกลุ่มแล้ว — กดส่งข้อความทดสอบ แล้วจึงเปิดการแจ้งเตือน")}
          onSave={(f: LineForm) => void run("adminUpdateLineSettings", { ...f }, "บันทึกการตั้งค่าแล้ว")}
          onUnlink={() => void run("adminUnlinkLineGroup", {}, "ยกเลิกการผูกกลุ่มแล้ว")}
          onTest={() => void run("adminSendLineTest", {}, "ส่งข้อความทดสอบแล้ว")}
          onSendSummary={() => void run("adminSendLineSummary", {}, "ส่งสรุปเข้ากลุ่มแล้ว")}
        />
      )}
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </>
  );
}
