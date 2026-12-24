"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { MaintenanceCard } from "@/components/MaintenanceCard";
import { recordHref, StatusCard } from "@/components/StatusCard";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Toast } from "@/components/ui/Toast";
import { WardSwitcher } from "@/components/WardSwitcher";
import { api } from "@/lib/api";
import { takeFlash } from "@/lib/flash";
import { thaiError } from "@/lib/messages";
import { useSession } from "@/lib/sessionContext";
import type { BloodGasRecord } from "@/lib/types";
import type { ExpiryWarnDays } from "@/lib/expiryWarn";

const WARD_KEY = "bgt_ward";

function initialWard(wards: string[]): string {
  try {
    const saved = sessionStorage.getItem(WARD_KEY);
    if (saved && wards.includes(saved)) return saved;
  } catch {
    // ไม่มี storage: ใช้หอแรก
  }
  return wards[0] ?? "";
}

export default function DashboardPage() {
  const { user } = useSession();
  const router = useRouter();
  const isTechnician = user.role.trim().toLowerCase() === "technician";
  const [ward, setWard] = useState(() => initialWard(user.wards));
  const [flash, setFlash] = useState<string | null>(() => takeFlash());
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; record: BloodGasRecord | null; error: string; warnDays?: ExpiryWarnDays } | null>(null);
  const key = `${ward}#${attempt}`;

  useEffect(() => {
    if (isTechnician) router.replace("/dashboard/service");
  }, [isTechnician, router]);

  useEffect(() => {
    if (isTechnician || !ward) return;
    let stale = false; // เปลี่ยนหอเร็ว ๆ: ทิ้งคำตอบของคำขอเก่า
    void api.post("getWardDataBatch", { ward }).then((res) => {
      if (stale) return;
      setResult(
        res.success
          ? { key, record: (res.record as BloodGasRecord | null) ?? null, error: "", warnDays: res.warnDays as ExpiryWarnDays | undefined }
          : { key, record: null, error: thaiError(res.message) },
      );
    });
    return () => {
      stale = true;
    };
  }, [isTechnician, ward, key]);

  const state = result?.key !== key ? "loading" : result.error ? "error" : "ready";
  const record = result?.key === key ? result.record : null;
  const error = result?.key === key ? result.error : "";

  function onWardChange(w: string) {
    setWard(w);
    try {
      sessionStorage.setItem(WARD_KEY, w);
    } catch {
      // ไม่มี storage: ไม่จำหอที่เลือก
    }
  }

  if (isTechnician) return null;
  if (!ward) {
    return <p className="rounded-card border border-border bg-card p-5">บัญชีนี้ยังไม่ได้ผูกกับหอ กรุณาติดต่อผู้ดูแลระบบ</p>;
  }

  return (
    <>
      {flash && <Toast message={flash} onClose={() => setFlash(null)} />}
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl">ภาพรวมหอ</h1>
        {user.wards.length > 1 ? <WardSwitcher wards={user.wards} value={ward} onChange={onWardChange} /> : <p className="text-lg font-semibold">{ward}</p>}
      </div>

      <MaintenanceCard />

      {state === "loading" && (
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <Loader2 aria-hidden size={18} className="animate-spin motion-reduce:animate-none" />
          กำลังโหลด…
        </p>
      )}
      {state === "error" && (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-card border border-danger bg-danger-soft p-4 text-danger-text">
          <p>{error}</p>
          <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
            ลองอีกครั้ง
          </Button>
        </div>
      )}
      {state === "ready" && (
        <>
          <StatusCard record={record} ward={ward} warnDays={result?.warnDays} />
          {record && (
            <ButtonLink href={recordHref(ward)} block>
              บันทึกสถานะใหม่
            </ButtonLink>
          )}
        </>
      )}
    </>
  );
}
