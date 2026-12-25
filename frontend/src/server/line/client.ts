// ส่งข้อความผ่าน LINE Messaging API ฝั่งเซิร์ฟเวอร์เท่านั้น
// ค่าลับอ่านจาก env (LINE_CHANNEL_ACCESS_TOKEN) ไม่เก็บในฐานข้อมูล ไม่ใส่ในข้อความ error และไม่พิมพ์ลง log
const API = "https://api.line.me/v2/bot/message";
const TIMEOUT_MS = 8_000;
const MAX_TEXT = 4_500; // LINE รับไม่เกิน 5,000 ตัวอักษรต่อข้อความ

// ไฟล์นี้ส่งออกอย่างเดียว (push) · การรับรหัสกลุ่มอยู่ที่ webhook.ts
/** การ์ด Flex · altText คือข้อความที่เห็นบนแถบแจ้งเตือน */
export type LineCard = { altText: string; contents: Record<string, unknown> };

export type LineSender = {
  push(to: string, message: string | LineCard): Promise<void>;
};

export class LineSendError extends Error {
  constructor(readonly status: number) {
    super(`LINE API error (HTTP ${status})`);
    this.name = "LineSendError";
  }
}

async function post(token: string, body: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${API}/push`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new LineSendError(res.status);
}

const clip = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text);

// ไม่มี token = null (ฟีเจอร์ยังไม่เปิดใช้: ไม่ส่งและไม่ถือว่าผิดพลาด)
export function getLineSender(token = process.env.LINE_CHANNEL_ACCESS_TOKEN): LineSender | null {
  if (!token) return null;
  return {
    push: (to, m) => post(token, { to, messages: [typeof m === "string" ? { type: "text", text: clip(m) } : { type: "flex", ...m }] }),
  };
}
