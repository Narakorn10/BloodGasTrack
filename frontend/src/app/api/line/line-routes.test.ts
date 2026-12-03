import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as cron } from "../cron/line-notify/route";

afterEach(() => vi.unstubAllEnvs());

describe("GET /api/cron/line-notify", () => {
  const call = (auth?: string) => cron(new Request("http://x/api/cron/line-notify", { headers: auth ? { authorization: auth } : {} }));
  it("ไม่ตั้ง CRON_SECRET → 503 (ไม่เปิดให้ใครก็เรียกได้)", async () => {
    expect((await call("Bearer ")).status).toBe(503);
  });
  it("ไม่มี/ผิด Bearer → 401", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret-test");
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
    expect((await call("cron-secret-test")).status).toBe(401);
  });
  it("Bearer ถูกแต่ยังไม่ตั้ง token ไลน์ → ข้ามโดยไม่ error", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret-test");
    vi.stubEnv("LINE_CHANNEL_ACCESS_TOKEN", "");
    const res = await call("Bearer cron-secret-test");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ skipped: "line not configured" });
  });
});
