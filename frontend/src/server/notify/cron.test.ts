import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as daily } from "@/app/api/cron/notify-daily/route";
import { GET as maintenance } from "@/app/api/cron/notify-maintenance/route";

afterEach(() => vi.unstubAllEnvs());

describe.each([["daily", daily], ["maintenance", maintenance]])("cron %s", (name, GET) => {
  const call = (auth?: string) => GET(new Request(`http://x/api/cron/notify-${name}`, { headers: auth ? { authorization: auth } : {} }));
  it("ไม่ตั้ง CRON_SECRET → 503 · Bearer ผิด → 401", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(503);
    vi.stubEnv("CRON_SECRET", "cron-secret-test");
    expect((await call("Bearer wrong")).status).toBe(401);
    expect((await call()).status).toBe(401);
  });
  it("ยังไม่ตั้งช่องทางใด → ข้าม", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret-test");
    for (const k of ["LINE_CHANNEL_ACCESS_TOKEN", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"]) vi.stubEnv(k, "");
    expect(await (await call("Bearer cron-secret-test")).json()).toEqual({ skipped: "no channel configured" });
  });
});
