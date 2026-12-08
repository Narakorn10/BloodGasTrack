// ข้อมูลทั้งหมดเป็นค่าสมมติ · fetch เป็นของปลอม ไม่ต่อเครือข่ายจริง
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "../db";
import { createSession } from "../auth";
import { dispatch } from "../rpc";
import { newServerDb } from "@/test/pglite-db";
import { seedUser, seedWard } from "@/test/seed";
import { scheduleLineNotify } from "./schedule";

let pg: PGlite;
let db: Db;
let icu: number;
const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}", { status: 200 }));
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
  icu = await seedWard(db, "ICU");
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
}, 60_000);
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await pg.close();
});

const flush = () => vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
const sentTexts = () => fetchMock.mock.calls.map((c) => JSON.parse(String(c[1]?.body)).messages[0].text as string);
async function enable() {
  await pg.query("INSERT INTO ward_line_settings (ward_id, line_group_id, linked_at, enabled, low_threshold_pct) VALUES ($1,'C00000000000000000000000000000001',now(),true,20)", [icu]);
}
const save = async (token: string, reagent: number) => {
  const u = await seedUser(db, { username: `n${reagent}`, role: "ward", ward: icu });
  const t = u && (await createSession(db, u));
  return dispatch(db, { action: "saveRecord", sessionToken: t ?? token, data: { ward: "ICU", reagent, wash: 80, qc: 80, requestId: `60000000-0000-4000-8000-${String(reagent).padStart(12, "0")}` } });
};

describe("scheduleLineNotify", () => {
  it("ไม่มี token → ไม่ทำอะไร", async () => {
    vi.stubEnv("LINE_CHANNEL_ACCESS_TOKEN", "");
    await enable();
    scheduleLineNotify(db, "x");
    await new Promise((r) => setTimeout(r, 30));
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("logId ไม่ถูกรูป → ไม่ทำอะไร", async () => {
    vi.stubEnv("LINE_CHANNEL_ACCESS_TOKEN", "tok");
    scheduleLineNotify(db, undefined);
    scheduleLineNotify(db, "");
    await new Promise((r) => setTimeout(r, 30));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("บันทึกจริงผ่าน rpc → แจ้งไลน์", () => {
  it("บันทึก Reagent ต่ำกว่าเกณฑ์ → ส่งข้อความไปกลุ่มที่ผูก และการบันทึกสำเร็จตามปกติ", async () => {
    vi.stubEnv("LINE_CHANNEL_ACCESS_TOKEN", "tok-สมมติ");
    await enable();
    const res = await save("", 12);
    expect(res).toMatchObject({ success: true });
    await flush();
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).to).toBe("C00000000000000000000000000000001");
    expect(sentTexts()).toEqual(["📉 Reagent เหลือ 12% (ต่ำกว่าเกณฑ์ 20%) — ICU"]);
  });
  it("ค่าปกติ → ไม่ส่ง · LINE ล่ม → บันทึกยังสำเร็จ", async () => {
    vi.stubEnv("LINE_CHANNEL_ACCESS_TOKEN", "tok-สมมติ");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await enable();
    expect(await save("", 90)).toMatchObject({ success: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(new Response("down", { status: 500 }));
    expect(await save("", 5)).toMatchObject({ success: true });
    await flush();
    expect((await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_log")).rows[0].n).toBe(2);
    expect((await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM line_notify_sent")).rows[0].n).toBe(0);
  });
});
