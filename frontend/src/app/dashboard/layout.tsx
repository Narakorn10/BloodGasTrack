"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { NavTabs } from "@/components/NavTabs";
import { signOut } from "@/lib/auth";
import { expireSession } from "@/lib/session";
import { SessionContext, useStoredSession } from "@/lib/sessionContext";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const session = useStoredSession();
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (session === null) {
      // เข้าลิงก์ตรงโดยยังไม่ล็อกอิน: จำหน้าไว้ ล็อกอินแล้วกลับมาที่นี่
      expireSession(`${window.location.pathname}${window.location.search}`);
      router.replace("/login");
    }
  }, [session, router]);

  async function onLogout() {
    setLoggingOut(true);
    await signOut();
    router.replace("/login");
  }

  if (!session) return null;

  return (
    <SessionContext.Provider value={session}>
      <Header user={session.user} onLogout={onLogout} loggingOut={loggingOut} />
      <NavTabs role={session.user.role} />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-4 py-5">{children}</main>
    </SessionContext.Provider>
  );
}
