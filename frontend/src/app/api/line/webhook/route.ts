import { getDb } from "@/server/db";
import { handleLineWebhook } from "@/server/line/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (request: Request) => handleLineWebhook(request, getDb);
