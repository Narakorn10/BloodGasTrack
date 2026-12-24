import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "../db";
import { newServerDb } from "@/test/pglite-db";
import { asApp } from "@/test/pglite";
import { seedUser, seedWard } from "@/test/seed";
import type { SessionUser } from "../auth";
import type { PushSender } from "../push/client";
import { getPushState, removePushSubscription, savePushSubscription, sendPushTest } from "./subscriptions";

let pg: PGlite;
let db: Db;
let nurse: SessionUser;
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
  const ward = await seedWard(db, "ICU");
  await seedWard(db, "ER");
  const id = await seedUser(db, { username: "n1", role: "ward", ward });
  nurse = { id, role: "ward", wards: ["ICU"] } as unknown as SessionUser;
}, 60_000);
afterEach(async () => {
  await pg.close();
});

const sub = { endpoint: "https://web.push.apple.com/abc", p256dh: "pppppppp", auth: "aaaaaaaa", ward: "ICU" };

describe("ลงทะเบียนเครื่องรับแจ้งเตือน", () => {
  it("เปิด อ่านสถานะ ปิด เปิดใหม่ ด้วยสิทธิ์ของ role แอป", async () => {
    await asApp(pg, async () => {
      await savePushSubscription(db, nurse, sub);
      await savePushSubscription(db, nurse, sub);
      expect((await getPushState(db, nurse, sub)).wards).toEqual(["ICU"]);
      await removePushSubscription(db, nurse, sub);
      expect((await getPushState(db, nurse, sub)).wards).toEqual([]);
      await savePushSubscription(db, nurse, sub);
      expect((await getPushState(db, nurse, sub)).wards).toEqual(["ICU"]);
    });
    expect((await pg.query("SELECT 1 FROM push_subscriptions")).rows).toHaveLength(1);
  });

  it("หอที่ไม่มีสิทธิ์ ช่าง และปลายทางแปลกปลอม ถูกปฏิเสธ", async () => {
    await expect(savePushSubscription(db, nurse, { ...sub, ward: "ER" })).rejects.toThrow("Forbidden ward");
    await expect(savePushSubscription(db, { ...nurse, role: "technician" } as SessionUser, sub)).rejects.toThrow("Forbidden");
    for (const endpoint of ["http://fcm.googleapis.com/x", "https://localhost/x", "https://fcm.googleapis.com.evil.test/x", "https://169.254.169.254/", "https://fcm.googleapis.com:8443/x", "x"]) {
      await expect(savePushSubscription(db, nurse, { ...sub, endpoint }), endpoint).rejects.toThrow("Invalid subscription");
    }
    await expect(savePushSubscription(db, nurse, { ...sub, auth: "" })).rejects.toThrow("Invalid subscription");
  });

  it("ข้อความทดสอบ: ต้องเปิดก่อน และเซิร์ฟเวอร์ต้องตั้งกุญแจ", async () => {
    const push = vi.fn<PushSender["push"]>(async () => "sent");
    await expect(sendPushTest(db, nurse, sub, { push })).rejects.toThrow("Push not enabled");
    await savePushSubscription(db, nurse, sub);
    await expect(sendPushTest(db, nurse, sub, null)).rejects.toThrow("Push is not configured");
    await sendPushTest(db, nurse, sub, { push });
    expect(push).toHaveBeenCalledTimes(1);
  });
});
