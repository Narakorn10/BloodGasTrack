"use client";

import { KeyRound, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ChangePasswordForm } from "@/components/settings/ChangePasswordForm";
import { Button } from "@/components/ui/Button";
import { refreshAfterPasswordChange, signOut } from "@/lib/auth";
import { setFlash } from "@/lib/flash";
import { passwordRuleText } from "@/lib/messages";
import { takeReturnTo } from "@/lib/session";
import { useStoredSession } from "@/lib/sessionContext";

/** หน้าบังคับเปลี่ยนรหัส (ล็อกอินด้วยรหัสชั่วคราว): อยู่นอก dashboard เพื่อไม่ให้ไปหน้าอื่นได้จนกว่าจะเปลี่ยนเสร็จ */
export default function ChangePasswordPage() {
  const router = useRouter();
  const session = useStoredSession();
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (session === null) router.replace("/login");
    // ไม่ได้ถูกบังคับ: เปลี่ยนรหัสจากเมนูตั้งค่าแทน
    else if (session && !session.user.mustChangePassword && !leaving) router.replace("/dashboard/settings/account");
  }, [session, leaving, router]);

  if (!session?.user.mustChangePassword && !leaving) return null;
  const user = session?.user;

  async function onChanged() {
    setLeaving(true);
    if (!(await refreshAfterPasswordChange())) {
      setError("เปลี่ยนรหัสผ่านแล้ว แต่โหลดข้อมูลหอไม่สำเร็จ กรุณาเข้าสู่ระบบอีกครั้งด้วยรหัสใหม่");
      await signOut();
      router.replace("/login");
      return;
    }
    setFlash("เปลี่ยนรหัสผ่านแล้ว");
    router.replace(takeReturnTo() ?? (user?.role.trim().toLowerCase() === "technician" ? "/dashboard/service" : "/dashboard"));
  }

  async function onLogout() {
    setLeaving(true);
    await signOut();
    router.replace("/login");
  }

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-4 py-10">
      <div className="flex items-center gap-3">
        <span className="grid size-12 place-items-center rounded-control bg-primary text-primary-foreground">
          <KeyRound aria-hidden size={26} />
        </span>
        <div>
          <h1 className="text-2xl">ตั้งรหัสผ่านใหม่</h1>
          <p className="text-muted-foreground">{user?.fullName || user?.username}</p>
        </div>
      </div>
      <ul className="flex list-disc flex-col gap-1.5 rounded-control border border-border bg-primary-soft py-2.5 pl-8 pr-3.5">
        <li>คุณเข้าสู่ระบบด้วยรหัสชั่วคราว ต้องตั้งรหัสผ่านของตัวเองก่อนใช้งาน</li>
        <li>ช่อง “รหัสผ่านปัจจุบัน” ให้ใส่รหัสชั่วคราวที่ได้รับ</li>
        <li>{passwordRuleText()}</li>
      </ul>
      <div className="rounded-card border border-border bg-card p-5">
        <ChangePasswordForm username={user?.username ?? ""} onChanged={onChanged} />
      </div>
      {error && <p role="alert" className="text-danger-text">{error}</p>}
      <Button variant="secondary" block onClick={onLogout} disabled={leaving}>
        <LogOut aria-hidden size={18} />
        ออกจากระบบ
      </Button>
    </main>
  );
}
