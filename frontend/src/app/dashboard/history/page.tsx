"use client";

import { useState } from "react";
import { LogsList } from "@/components/LogsList";
import { WardSwitcher } from "@/components/WardSwitcher";
import { useSession } from "@/lib/sessionContext";

export default function HistoryPage() {
  const { user } = useSession();
  const [ward, setWard] = useState(user.wards[0] ?? "");
  if (!ward) return <p className="rounded-card border border-border bg-card p-5">บัญชีนี้ยังไม่ได้ผูกกับหอ กรุณาติดต่อผู้ดูแลระบบ</p>;
  return (
    <>
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl">ประวัติ</h1>
        {user.wards.length > 1 ? <WardSwitcher wards={user.wards} value={ward} onChange={setWard} /> : <p className="text-lg font-semibold">{ward}</p>}
      </div>
      <LogsList ward={ward} />
    </>
  );
}
