import { handleCron } from "@/server/notify/cron";
import { runMaintenance } from "@/server/notify/run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (request: Request) => handleCron(request, runMaintenance);
