"use client";

import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import { parseSession, SESSION_KEY, type Session } from "./session";

/** session ของผู้ใช้ที่ล็อกอินอยู่ (ใส่โดย dashboard/layout เมื่อยืนยันแล้วว่ามี session) */
export const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession ใช้ได้ภายใน dashboard เท่านั้น");
  return s;
}

const subscribe = (cb: () => void) => {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
};
const readRaw = (): string | null => {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
};

/** session จาก localStorage: undefined = ยังไม่รู้ (ฝั่งเซิร์ฟเวอร์/ก่อน hydrate), null = ไม่ได้ล็อกอิน */
export function useStoredSession(): Session | null | undefined {
  const raw = useSyncExternalStore(subscribe, readRaw, () => undefined);
  return useMemo(() => (raw === undefined ? undefined : parseSession(raw)), [raw]);
}
