// รับ event จาก LINE เพื่อ "อ่านรหัสกลุ่ม" อย่างเดียว · ไม่เก็บข้อความ ชื่อ หรือรหัสผู้ใช้ และไม่ตอบกลับ
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Db } from "../db";

const GROUP_ID = /^C[0-9a-f]{32}$/;
const MAX_BODY = 100_000;

export function validSignature(body: string, signature: string | null, secret: string): boolean {
  const expected = Buffer.from(createHmac("sha256", secret).update(body).digest("base64"));
  const given = Buffer.from(signature ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** กลุ่มล่าสุดในชุด event (ข้าม leave = บอทถูกเอาออกแล้ว) */
function lastGroupId(body: string): string | null {
  let events: unknown;
  try {
    events = (JSON.parse(body) as { events?: unknown } | null)?.events;
  } catch {
    return null;
  }
  if (!Array.isArray(events)) return null;
  let found: string | null = null;
  for (const e of events as Array<{ type?: unknown; source?: { type?: unknown; groupId?: unknown } } | null>) {
    const id = e?.source?.groupId;
    if (e?.type !== "leave" && e?.source?.type === "group" && typeof id === "string" && GROUP_ID.test(id)) found = id;
  }
  return found;
}

/** ชนิด event สำหรับ log เท่านั้น เช่น message:group · ไม่มีข้อความ ชื่อ หรือรหัส */
function eventKinds(body: string): string {
  const word = (v: unknown) => (typeof v === "string" && /^[a-zA-Z]{1,20}$/.test(v) ? v : "?");
  try {
    const { events } = JSON.parse(body) as { events: Array<{ type?: unknown; source?: { type?: unknown } | null } | null> };
    return events.slice(0, 10).map((e) => `${word(e?.type)}:${word(e?.source?.type)}`).join(",") || "none";
  } catch {
    return "unreadable";
  }
}

export async function handleLineWebhook(request: Request, getDb: () => Db, secret = process.env.LINE_CHANNEL_SECRET): Promise<Response> {
  if (!secret) return new Response(null, { status: 503 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return new Response(null, { status: 413 });
  const body = await request.text();
  if (body.length > MAX_BODY) return new Response(null, { status: 413 });
  if (!validSignature(body, request.headers.get("x-line-signature"), secret)) {
    console.log("[line] webhook status=401");
    return new Response(null, { status: 401 });
  }
  const groupId = lastGroupId(body);
  if (groupId) {
    try {
      await getDb().query(
        `INSERT INTO line_lab_group (id, detected_group_id, detected_at) VALUES (1, $1, now())
         ON CONFLICT (id) DO UPDATE SET detected_group_id = EXCLUDED.detected_group_id, detected_at = now()`,
        [groupId],
      );
    } catch {
      console.error("[line] webhook save failed");
      return new Response(null, { status: 500 });
    }
  }
  console.log(`[line] webhook status=200 events=${eventKinds(body)}`);
  return new Response(null, { status: 200 });
}
