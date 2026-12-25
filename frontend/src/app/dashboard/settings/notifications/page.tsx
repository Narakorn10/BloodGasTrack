"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Toast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import { thaiError } from "@/lib/messages";
import { useSession } from "@/lib/sessionContext";
import { currentSubscription, pushSupported, subscribe, type DeviceSubscription } from "@/lib/webPush";

interface State {
  publicKey: string;
  device: DeviceSubscription | null;
  wards: string[];
}

export default function NotificationsPage() {
  const { user } = useSession();
  const [supported] = useState(pushSupported);
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const technician = user.role.trim().toLowerCase() === "technician";

  useEffect(() => {
    if (!supported || technician) return;
    let stale = false;
    void (async () => {
      const device = await currentSubscription().catch(() => null);
      const res = await api.post("getPushState", { endpoint: device?.endpoint ?? "" });
      if (stale) return;
      if (!res.success) return setError(thaiError(res.message));
      setState({ publicKey: String(res.publicKey ?? ""), device, wards: (res.wards as string[]) ?? [] });
    })();
    return () => {
      stale = true;
    };
  }, [supported, technician]);

  async function enable(ward: string) {
    if (!state || busy) return;
    setBusy(ward);
    setError("");
    const device = await subscribe(state.publicKey).catch(() => undefined);
    if (!device) {
      setBusy("");
      return setError(device === null ? "ยังไม่ได้อนุญาตการแจ้งเตือน เปิดได้ที่การตั้งค่าของเครื่อง" : "เปิดรับแจ้งเตือนไม่สำเร็จ ลองอีกครั้ง");
    }
    const res = await api.post("savePushSubscription", { ...device, ward });
    setBusy("");
    if (!res.success) return setError(thaiError(res.message));
    setState({ ...state, device, wards: [...state.wards, ward] });
    setToast(`เครื่องนี้จะได้รับแจ้งเตือนของ ${ward}`);
  }

  async function run(ward: string, action: "removePushSubscription" | "sendPushTest") {
    if (!state?.device || busy) return;
    setBusy(ward);
    setError("");
    const res = await api.post(action, { ...state.device, ward });
    setBusy("");
    if (!res.success) return setError(thaiError(res.message));
    if (action === "removePushSubscription") setState({ ...state, wards: state.wards.filter((w) => w !== ward) });
    setToast(action === "removePushSubscription" ? "ปิดแล้ว" : "ส่งข้อความทดสอบแล้ว");
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <Link href="/dashboard/settings" className="inline-flex min-h-11 items-center gap-1 self-start font-semibold text-primary">
          <ChevronLeft aria-hidden size={20} />
          ตั้งค่า
        </Link>
        <h1 className="text-2xl">การแจ้งเตือนบนเครื่องนี้</h1>
        <p className="text-muted-foreground">
          แจ้งจันทร์ พุธ ศุกร์ 08:00 น. บอกน้ำยาคงเหลือและงานที่ต้องทำของหอ · ออกจากระบบแล้วเครื่องนี้ยังเตือนต่อจนกว่าจะกดปิด ใครหยิบเครื่องก็เห็นได้
        </p>
      </div>

      {technician && <p role="alert" className="rounded-card border border-border bg-card p-5">บัญชีช่างไม่มีข้อมูลน้ำยาให้แจ้งเตือน</p>}
      {!supported && (
        <p role="alert" className="rounded-card border border-warn bg-warn-soft p-4 text-warn">
          เบราว์เซอร์นี้รับแจ้งเตือนไม่ได้ · iPhone ต้องเป็น iOS 16.4 ขึ้นไป กด “เพิ่มไปยังหน้าจอโฮม” แล้วเปิดจากไอคอนแอป
        </p>
      )}
      {error && <p role="alert" className="rounded-card border border-danger bg-danger-soft p-4 text-danger-text">{error}</p>}
      {supported && !technician && !state && !error && <p role="status" className="text-muted-foreground">กำลังโหลด…</p>}
      {state && !state.publicKey && <p role="alert" className="rounded-card border border-border bg-card p-5">ระบบยังไม่ได้ตั้งค่าการแจ้งเตือน กรุณาติดต่อผู้ดูแล</p>}

      {state?.publicKey && (
        <ul className="flex flex-col gap-3">
          {user.wards.map((ward) => {
            const on = state.wards.includes(ward);
            return (
              <li key={ward} aria-label={ward} className="flex flex-col gap-3 rounded-card border border-border bg-card p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold">{ward}</span>
                  <span className="text-sm text-muted-foreground">{on ? "เปิดอยู่" : "ปิดอยู่"}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {on ? (
                    <>
                      <Button variant="secondary" disabled={!!busy} onClick={() => void run(ward, "sendPushTest")}>ส่งข้อความทดสอบ</Button>
                      <Button variant="secondary" disabled={!!busy} onClick={() => void run(ward, "removePushSubscription")}>ปิด</Button>
                    </>
                  ) : (
                    <Button disabled={!!busy} onClick={() => void enable(ward)}>เปิดรับแจ้งเตือน</Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </>
  );
}
