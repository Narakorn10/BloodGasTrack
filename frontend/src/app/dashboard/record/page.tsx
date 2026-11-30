"use client";

import { Loader2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { RecordForm } from "@/components/RecordForm";
import { Button } from "@/components/ui/Button";
import { WardSwitcher } from "@/components/WardSwitcher";
import { api } from "@/lib/api";
import { loadDraftLocally, type RecordDraft } from "@/lib/draft";
import { thaiError } from "@/lib/messages";
import { useSession } from "@/lib/sessionContext";
import type { BloodGasRecord } from "@/lib/types";

type Loaded = { key: string; last: BloodGasRecord | null; draft: RecordDraft | null; error: string };

function RecordScreen() {
  const { user } = useSession();
  const router = useRouter();
  const requested = (useSearchParams().get("ward") ?? "").trim().toLowerCase();
  const isTechnician = user.role.trim().toLowerCase() === "technician";
  const [ward, setWard] = useState(() => user.wards.find((w) => w.toLowerCase() === requested) ?? user.wards[0] ?? "");
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const key = `${ward}#${attempt}`;

  useEffect(() => {
    if (isTechnician) router.replace("/dashboard/service");
  }, [isTechnician, router]);

  useEffect(() => {
    if (isTechnician || !ward) return;
    let stale = false;
    void api.post("getLastRecord", { ward }).then((res) => {
      if (stale) return;
      setLoaded(
        res.success
          ? { key, last: (res.record as BloodGasRecord | null) ?? null, draft: loadDraftLocally(ward), error: "" }
          : { key, last: null, draft: null, error: thaiError(res.message) },
      );
    });
    return () => {
      stale = true;
    };
  }, [isTechnician, ward, key]);

  if (isTechnician) return null;
  if (!ward) return <p className="rounded-card border border-border bg-card p-5">บัญชีนี้ยังไม่ได้ผูกกับหอ กรุณาติดต่อผู้ดูแลระบบ</p>;

  const ready = loaded?.key === key ? loaded : null;
  return (
    <>
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl">บันทึกสถานะน้ำยา</h1>
        {user.wards.length > 1 ? <WardSwitcher wards={user.wards} value={ward} onChange={setWard} /> : <p className="text-lg font-semibold">{ward}</p>}
      </div>
      {!ready && (
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <Loader2 aria-hidden size={18} className="animate-spin motion-reduce:animate-none" />
          กำลังโหลด…
        </p>
      )}
      {ready?.error && (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-card border border-danger bg-danger-soft p-4 text-danger-text">
          <p>{ready.error}</p>
          <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
            ลองอีกครั้ง
          </Button>
        </div>
      )}
      {ready && !ready.error && <RecordForm key={ward} ward={ward} last={ready.last} initialDraft={ready.draft} />}
    </>
  );
}

export default function RecordPage() {
  return (
    <Suspense fallback={null}>
      <RecordScreen />
    </Suspense>
  );
}
