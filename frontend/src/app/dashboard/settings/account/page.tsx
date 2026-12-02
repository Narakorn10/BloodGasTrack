"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ChangePasswordForm } from "@/components/settings/ChangePasswordForm";
import { Toast } from "@/components/ui/Toast";
import { roleLabel } from "@/lib/roles";
import { useSession } from "@/lib/sessionContext";

export default function AccountPage() {
  const { user } = useSession();
  const [done, setDone] = useState(false);
  const rows: Array<[string, string]> = [
    ["ชื่อผู้ใช้", user.username],
    ["บทบาท", roleLabel(user.role)],
    ...(user.company ? ([["บริษัท", user.company]] as Array<[string, string]>) : []),
    ...(user.role.trim().toLowerCase() !== "admin" && user.wards.length > 0 ? ([["หอที่ใช้งาน", user.wards.join(", ")]] as Array<[string, string]>) : []),
  ];
  return (
    <>
      <div className="flex flex-col gap-1">
        <Link href="/dashboard/settings" className="inline-flex min-h-11 items-center gap-1 self-start font-semibold text-primary">
          <ChevronLeft aria-hidden size={20} />
          ตั้งค่า
        </Link>
        <h1 className="text-2xl">บัญชีของฉัน</h1>
      </div>

      <section aria-labelledby="profile-h" className="flex flex-col gap-3 rounded-card border border-border bg-card p-5">
        <h2 id="profile-h" className="text-xl">{user.fullName || user.username}</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="break-words font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="pw-h" className="flex flex-col gap-4 rounded-card border border-border bg-card p-5">
        <h2 id="pw-h" className="text-xl">เปลี่ยนรหัสผ่าน</h2>
        <p className="text-muted-foreground">เปลี่ยนแล้ว เครื่องอื่นที่ล็อกอินบัญชีนี้อยู่จะถูกออกจากระบบ (เครื่องนี้ยังใช้ต่อได้)</p>
        <ChangePasswordForm username={user.username} onChanged={() => setDone(true)} />
      </section>
      {done && <Toast message="เปลี่ยนรหัสผ่านแล้ว" onClose={() => setDone(false)} />}
    </>
  );
}
