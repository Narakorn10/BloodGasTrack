"use client";

import { Check, Copy, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { TEMP_PASSWORD_TTL_HOURS } from "@/server/admin/policy";

interface Props {
  fullName: string;
  username: string;
  /** รหัสชั่วคราว (null = เซิร์ฟเวอร์เคยแสดงไปแล้ว ไม่สร้างซ้ำ) · อยู่ใน props เท่านั้น ห้ามเขียนลง storage/URL/log */
  password: string | null;
  /** "created" = สร้างผู้ใช้ใหม่ · "reset" = รีเซ็ตรหัส */
  kind: "created" | "reset";
  onClose: () => void;
}

/** แบ่งกลุ่ม 4-4-4 เพื่อให้อ่านและบอกต่อได้ง่าย (ตัวที่คัดลอกคือรหัสจริง ไม่มีช่องว่าง) */
export const groupPassword = (p: string) => p.match(/.{1,4}/g)?.join(" ") ?? p;

/** แสดงรหัสชั่วคราวครั้งเดียว: ปิดแล้วเรียกดูอีกไม่ได้ (ไม่มี Esc/คลิกพื้นหลังปิด กันปิดโดยไม่ได้จดรหัส) */
export function TempPasswordSheet({ fullName, username, password, kind, onClose }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  useEffect(() => heading.current?.focus(), []);

  async function copy() {
    if (!password) return;
    try {
      await navigator.clipboard.writeText(password);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/40 sm:items-center">
      <div role="dialog" aria-modal="true" aria-labelledby="temp-title" className="sheet-in flex max-h-[92dvh] w-full max-w-xl flex-col rounded-t-card bg-card sm:rounded-card">
        <div className="flex flex-col gap-4 overflow-y-auto p-5">
          <div>
            <h2 id="temp-title" ref={heading} tabIndex={-1} className="text-xl outline-none">
              {kind === "created" ? "สร้างผู้ใช้แล้ว" : "รีเซ็ตรหัสผ่านแล้ว"}
            </h2>
            <p className="text-muted-foreground">
              {fullName} ({username})
            </p>
          </div>

          {password ? (
            <>
              <div className="rounded-control border border-border bg-muted p-4 text-center">
                <p className="text-sm text-muted-foreground">รหัสชั่วคราว</p>
                <p aria-label="รหัสชั่วคราว" className="select-all font-mono text-3xl font-semibold tracking-wider [font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation_Mono',monospace] [overflow-wrap:anywhere]">
                  {groupPassword(password)}
                </p>
              </div>
              <Button variant="secondary" block onClick={copy}>
                {copied === "yes" ? <Check aria-hidden size={18} /> : <Copy aria-hidden size={18} />}
                {copied === "yes" ? "คัดลอกแล้ว" : "คัดลอก"}
              </Button>
              {copied === "no" && <p role="alert" className="text-danger-text">คัดลอกอัตโนมัติไม่ได้ กดค้างที่รหัสเพื่อเลือกแล้วคัดลอกเอง</p>}
              <p className="flex items-start gap-2 rounded-control border border-warn bg-warn-soft px-3.5 py-2.5 text-warn">
                <TriangleAlert aria-hidden size={20} className="mt-0.5 shrink-0" />
                <span className="font-semibold">แสดงครั้งเดียว ปิดหน้านี้แล้วจะดูอีกไม่ได้</span>
              </p>
              <ul className="list-disc pl-5 text-muted-foreground">
                <li>บอกรหัสนี้กับผู้ใช้โดยตรง ไม่ส่งทางแชตกลุ่ม</li>
                <li>ผู้ใช้ต้องตั้งรหัสผ่านใหม่ทันทีที่เข้าสู่ระบบครั้งแรก</li>
                <li>รหัสชั่วคราวใช้ได้ {TEMP_PASSWORD_TTL_HOURS} ชั่วโมง หมดอายุแล้วให้กด “รีเซ็ตรหัส” ใหม่</li>
              </ul>
            </>
          ) : (
            <p className="rounded-control border border-border bg-muted px-3.5 py-2.5">
              คำขอนี้ทำไปแล้ว และรหัสชั่วคราวถูกแสดงไปแล้ว ดูซ้ำไม่ได้ ถ้าไม่ได้จดไว้ให้กด “รีเซ็ตรหัส” ของผู้ใช้นี้ใหม่
            </p>
          )}
        </div>
        <div className="border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button block onClick={onClose}>
            {password ? "จดรหัสแล้ว ปิด" : "ปิด"}
          </Button>
        </div>
      </div>
    </div>
  );
}
