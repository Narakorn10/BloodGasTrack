import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/server/db";
import { getLineSender } from "@/server/line/client";
import { runDailyChecks } from "@/server/line/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(header: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Vercel Cron เรียกด้วย Authorization: Bearer $CRON_SECRET · ไม่ตั้ง CRON_SECRET = ปิด (ไม่ปล่อยให้ใครก็เรียกได้)
export async function GET(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  if (!authorized(request.headers.get("authorization"), secret)) return new Response(null, { status: 401 });
  const sender = getLineSender();
  if (!sender) return Response.json({ skipped: "line not configured" });
  try {
    return Response.json(await runDailyChecks(getDb(), sender), { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("[line] daily check failed");
    return new Response(null, { status: 500 });
  }
}
