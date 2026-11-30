"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ServiceReportForm } from "@/components/ServiceReportForm";
import { Toast } from "@/components/ui/Toast";
import { takeFlash } from "@/lib/flash";
import { useSession } from "@/lib/sessionContext";

export default function ServicePage() {
  const { user } = useSession();
  const router = useRouter();
  const [sent, setSent] = useState(false);
  const [flash, setFlash] = useState<string | null>(() => takeFlash());
  const isTechnician = user.role.trim().toLowerCase() === "technician";

  useEffect(() => {
    if (!isTechnician) router.replace("/dashboard");
  }, [isTechnician, router]);

  if (!isTechnician) return null;
  if (user.wards.length === 0) return <p className="rounded-card border border-border bg-card p-5">บัญชีนี้ยังไม่ได้ผูกกับหอ กรุณาติดต่อผู้ดูแลระบบ</p>;
  return (
    <>
      {flash && !sent && <Toast message={flash} onClose={() => setFlash(null)} />}
      {sent && <Toast message="ส่งรายงานแล้ว" onClose={() => setSent(false)} />}
      <h1 className="text-2xl">รายงานงานช่าง</h1>
      <ServiceReportForm user={user} onSent={() => setSent(true)} />
    </>
  );
}
