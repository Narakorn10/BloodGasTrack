import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/server/db";
import { getLineSender } from "@/server/line/client";
import { getPushSender } from "@/server/push/client";
import type { RunResult, Senders } from "./run";
import type { Db } from "@/server/db";

function authorized(header: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Vercel Cron เรียกด้วย Authorization: Bearer $CRON_SECRET · ไม่ตั้ง CRON_SECRET = ปิด
export async function handleCron(request: Request, run: (db: Db, senders: Senders) => Promise<RunResult>): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  if (!authorized(request.headers.get("authorization"), secret)) return new Response(null, { status: 401 });
  const senders = { line: getLineSender(), push: getPushSender() };
  if (!senders.line && !senders.push) return Response.json({ skipped: "no channel configured" });
  try {
    return Response.json(await run(getDb(), senders), { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("[notify] cron failed");
    return new Response(null, { status: 500 });
  }
}
