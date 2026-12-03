import { after } from "next/server";
import type { Db } from "../db";
import { getLineSender } from "./client";
import { notifyAfterSave } from "./notify";

// ตั้งงานแจ้งไลน์หลังบันทึกสำเร็จ · ไม่มี token = ไม่ทำอะไร · ล้มเหลวทุกกรณีไม่กระทบผู้ใช้ (กลืนและ log ข้อความกลาง ๆ)
export function scheduleLineNotify(db: Db, logId: unknown): void {
  if (typeof logId !== "string" || logId === "") return;
  const sender = getLineSender();
  if (!sender) return;
  const job = () => notifyAfterSave(db, sender, logId).catch(() => console.error("[line] notify failed"));
  try {
    after(job); // บน Vercel ต้องใช้ after เพื่อให้งานรันต่อหลังตอบ response
  } catch {
    void job(); // นอกขอบเขตคำขอ (เช่น เทสต์): รันตรง ๆ
  }
}
