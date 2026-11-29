import { getDb } from "@/server/db";
import { dispatch } from "@/server/rpc";

// pg ใช้ได้เฉพาะ Node runtime และห้ามแคชผลของ API
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// รับ/ตอบรูปแบบเดียวกับ Apps Script: ตอบ HTTP 200 เสมอ ความผิดพลาดอยู่ใน { success:false, message }
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return Response.json({ success: false, message: "Invalid request" });
  }

  let db;
  try {
    db = getDb();
  } catch {
    console.error("[rpc] database is not configured");
    return Response.json({ success: false, message: "Server is not configured" });
  }
  return Response.json(await dispatch(db, body), { headers: { "Cache-Control": "no-store" } });
}
