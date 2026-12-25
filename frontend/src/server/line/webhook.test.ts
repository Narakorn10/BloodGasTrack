// รหัสกลุ่มและ secret เป็นค่าสมมติ รันบน PGlite
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "../db";
import { newServerDb } from "@/test/pglite-db";
import { handleLineWebhook } from "./webhook";

let pg: PGlite;
let db: Db;
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
}, 60_000);
afterEach(async () => {
  await pg.close();
});

const SECRET = "test-secret";
const GID = `C${"a".repeat(32)}`;
const event = (type: string, groupId: string) => ({ type, source: { type: "group", groupId, userId: "Uxxx" }, message: { text: "ความลับในกลุ่ม" } });
const call = (body: string, signature = createHmac("sha256", SECRET).update(body).digest("base64"), secret: string | undefined = SECRET) =>
  handleLineWebhook(new Request("https://x/api/line/webhook", { method: "POST", body, headers: { "x-line-signature": signature } }), () => db, secret);
const rows = async () => (await pg.query<Record<string, unknown>>("SELECT * FROM line_lab_group")).rows;

describe("LINE webhook", () => {
  it("ลายเซ็นถูก → เก็บแค่รหัสกลุ่ม ยังไม่ผูกและยังไม่เปิด", async () => {
    expect((await call(JSON.stringify({ events: [event("message", GID)] }))).status).toBe(200);
    const [r] = await rows();
    expect(r).toMatchObject({ detected_group_id: GID, group_id: null, enabled: false });
    expect(JSON.stringify(r)).not.toContain("ความลับในกลุ่ม");
    expect(JSON.stringify(r)).not.toContain("Uxxx");
  });
  it("ลายเซ็นผิดหรือไม่มี secret → ไม่เขียนอะไร", async () => {
    const body = JSON.stringify({ events: [event("message", GID)] });
    expect((await call(body, "wrong")).status).toBe(401);
    expect((await call(body, "", "")).status).toBe(503);
    expect(await rows()).toHaveLength(0);
  });
  it("events ว่าง (ปุ่ม Verify), leave, รหัสผิดรูป, ไม่ใช่ JSON → 200 ไม่เขียน", async () => {
    for (const body of ['{"events":[]}', JSON.stringify({ events: [event("leave", GID)] }), JSON.stringify({ events: [event("message", "bad")] }), "x"]) {
      expect((await call(body)).status).toBe(200);
    }
    expect(await rows()).toHaveLength(0);
  });
  it("จด log สถานะกับชนิด event เท่านั้น ไม่มีข้อความหรือรหัส", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const body = JSON.stringify({ events: [event("message", GID), { type: "join", source: { type: "room", roomId: "Rxxx" } }, { type: "<b>\n", source: null }] });
    await call(body);
    await call(body, "wrong");
    await call('{"events":[]}');
    expect(log.mock.calls.map((c) => c.join(" "))).toEqual([
      "[line] webhook status=200 events=message:group,join:room,?:?",
      "[line] webhook status=401",
      "[line] webhook status=200 events=none",
    ]);
    log.mockRestore();
  });
});
