// ข้อมูลทั้งหมดเป็นค่าสมมติ รันบน PGlite · ตัวส่งไลน์เป็นของปลอม ไม่ต่อเครือข่าย
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "../db";
import { createSession, getSessionUser, type SessionUser } from "../auth";
import { dispatch } from "../rpc";
import { LineSendError, type LineSender } from "../line/client";
import { asApp, failure, applyMigration, newDbAt0003, readMigration } from "@/test/pglite";
import { newServerDb } from "@/test/pglite-db";
import { seedUser, seedWard } from "@/test/seed";
import { adminGetLineSettings, adminSendLineSummary, adminSendLineTest, adminUnlinkLineGroup, adminUpdateLineSettings, adminUseDetectedLineGroup } from "./line";

let pg: PGlite;
let db: Db;
let icu: number;
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
  icu = await seedWard(db, "ICU");
}, 60_000);
afterEach(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});

let n = 0;
const rid = () => `50000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
type Actor = { id: number; user: SessionUser; token: string };
async function actor(username: string, role: "admin" | "technician" | "ward" = "admin"): Promise<Actor> {
  const id = await seedUser(db, { username, role });
  const token = await createSession(db, id);
  return { id, token, user: (await getSessionUser(db, token)) as SessionUser };
}
// รูปแบบ group id จริงของ LINE: C + เลขฐาน 16 จำนวน 32 ตัว (ค่าสมมติ)
const gid = (n: number) => `C${String(n).padStart(32, "0")}`;
const SETTINGS = { enabled: false, notifyExpiry: true, notifyLow: true };
const update = (a: Actor, o: Record<string, unknown> = {}, requestId = rid()) => adminUpdateLineSettings(db, a.user, { ...SETTINGS, ...o, requestId });
const use = (a: Actor, hint: unknown) => adminUseDetectedLineGroup(db, a.user, { hint, requestId: rid() });
const unlink = (a: Actor) => adminUnlinkLineGroup(db, a.user, { requestId: rid() });
const detect = (group = gid(1)) =>
  pg.query("INSERT INTO line_lab_group (id, detected_group_id, detected_at) VALUES (1,$1,now()) ON CONFLICT (id) DO UPDATE SET detected_group_id = $1, detected_at = now()", [group]);
const linked = async (group = gid(1)) => {
  await detect(group);
  await pg.query("UPDATE line_lab_group SET group_id = $1, linked_at = now(), enabled = true", [group]);
};
const wardRow = (wardId: number, group: string) => pg.query("INSERT INTO ward_line_settings (ward_id, line_group_id) VALUES ($1,$2)", [wardId, group]);
const row = async () => (await pg.query("SELECT * FROM line_lab_group")).rows[0] as Record<string, unknown> | undefined;
const audits = async () => (await pg.query("SELECT action, target_ward_id, changes FROM admin_audit ORDER BY occurred_at, id")).rows as Array<{ action: string; changes: unknown }>;
function fake(fail = false) {
  const push = vi.fn<LineSender["push"]>(async () => {
    if (fail) throw new LineSendError(500);
  });
  return { sender: { push } as LineSender, push };
}

describe("สิทธิ์: เฉพาะแอดมินทุก action", () => {
  it.each(["technician", "ward"] as const)("%s ถูกปฏิเสธ", async (role) => {
    const a = await actor(`u-${role}`, role);
    const bodies: Record<string, Record<string, unknown>> = {
      adminGetLineSettings: {},
      adminUpdateLineSettings: { ...SETTINGS, requestId: rid() },
      adminUseDetectedLineGroup: { hint: "0001", requestId: rid() },
      adminUnlinkLineGroup: { requestId: rid() },
      adminSendLineTest: {},
      adminSendLineSummary: {},
    };
    for (const [action, body] of Object.entries(bodies)) expect(await dispatch(db, { action, sessionToken: a.token, ...body })).toEqual({ success: false, message: "Forbidden" });
    expect(await row()).toBeUndefined();
  });
  it("ไม่ล็อกอิน → Unauthorized", async () => {
    expect(await dispatch(db, { action: "adminGetLineSettings" })).toEqual({ success: false, message: "Unauthorized" });
  });
});

describe("adminGetLineSettings", () => {
  it("ยังไม่เคยตั้ง → ค่าเริ่มต้น", async () => {
    const a = await actor("admin1");
    const r = await adminGetLineSettings(db, a.user);
    expect(r.group).toEqual({ linked: false, groupHint: null, ...SETTINGS, detected: null });
  });
  it("ไม่ส่ง group id เต็มหรือค่าลับ · กลุ่มที่พบแต่ยังไม่ผูกแสดงแค่ท้าย 4 ตัว", async () => {
    const a = await actor("admin1");
    await linked(gid(0xabcd));
    await detect(gid(1234));
    vi.stubEnv("CRON_SECRET", "ค่าลับสมมติ");
    vi.stubEnv("LINE_CHANNEL_SECRET", "ค่าลับสมมติ2");
    const r = await adminGetLineSettings(db, a.user);
    expect(r.group).toMatchObject({ linked: true, groupHint: gid(0xabcd).slice(-4), enabled: true, detected: { hint: "1234" } });
    expect(r.configured).toEqual({ push: false, cron: true, webhook: true });
    expect(JSON.stringify(r)).not.toContain(gid(0xabcd));
    expect(JSON.stringify(r)).not.toContain(gid(1234));
    expect(JSON.stringify(r)).not.toContain("ค่าลับ");
  });
});

describe("adminUpdateLineSettings", () => {
  it("เปิดก่อนผูกกลุ่มไม่ได้", async () => {
    const a = await actor("admin1");
    await expect(update(a, { enabled: true })).rejects.toThrow("Line group not linked");
    expect(await row()).toBeUndefined();
  });
  it("บันทึกค่า แล้ว audit เก็บเฉพาะที่เปลี่ยน", async () => {
    const a = await actor("admin1");
    await linked();
    await update(a, { enabled: true, notifyLow: false });
    expect(await row()).toMatchObject({ enabled: true, notify_low: false, updated_by_user_id: a.id });
    expect((await audits())[0].changes).toEqual([{ field: "notifyLow", before: true, after: false }]);
  });
  it.each([[{ enabled: "yes" }], [{ notifyLow: 1 }], [{ notifyExpiry: null }]])("ค่าไม่ถูกต้อง %j", async (bad) => {
    const a = await actor("admin1");
    await expect(update(a, bad)).rejects.toThrow("Invalid setting value");
    expect(await row()).toBeUndefined();
  });
  it("requestId เดิม → alreadyDone · ผิดรูป → ปฏิเสธ", async () => {
    const a = await actor("admin1");
    const id = rid();
    await update(a, { notifyLow: false }, id);
    expect(await update(a, { notifyLow: false }, id)).toEqual({ success: true, alreadyDone: true });
    expect(await audits()).toHaveLength(1);
    await expect(update(a, {}, "not-uuid")).rejects.toThrow("Invalid requestId");
  });
});

describe("ผูก/เลิกผูกกลุ่ม", () => {
  it("ใช้กลุ่มที่พบ: ผูก ปิดไว้ก่อน audit ไม่มี id", async () => {
    const a = await actor("admin1");
    await detect(gid(7));
    await use(a, "0007");
    expect(await row()).toMatchObject({ group_id: gid(7), enabled: false });
    expect(await audits()).toEqual([{ action: "line_group_set", target_ward_id: null, changes: [{ field: "linked", before: false, after: true }] }]);
    await use(a, "0007"); // กลุ่มเดิม ไม่เขียน audit เพิ่ม
    expect(await audits()).toHaveLength(1);
  });
  it("ไม่มีกลุ่มที่พบ หรือกลุ่มเปลี่ยนไปแล้ว → ปฏิเสธ", async () => {
    const a = await actor("admin1");
    await expect(use(a, "0007")).rejects.toThrow("Line group changed");
    await detect(gid(8));
    await expect(use(a, "0007")).rejects.toThrow("Line group changed");
  });
  it("เลิกผูก: ล้าง group id และปิด · ยังไม่ผูกไม่เขียน audit", async () => {
    const a = await actor("admin1");
    await unlink(a);
    expect(await audits()).toHaveLength(0);
    await linked();
    await unlink(a);
    expect(await row()).toMatchObject({ group_id: null, linked_at: null, enabled: false });
    expect((await audits()).map((x) => x.action)).toEqual(["line_unlink"]);
  });
});

describe("adminSendLineTest", () => {
  it("ส่งไปกลุ่มที่ผูก", async () => {
    const a = await actor("admin1");
    await linked(gid(1));
    const { sender, push } = fake();
    expect(await adminSendLineTest(db, a.user, sender)).toEqual({ success: true });
    expect(push).toHaveBeenCalledWith(gid(1), expect.stringContaining("Lab"));
  });
  it("ยังไม่ผูก / ไม่มี token / ส่งไม่สำเร็จ", async () => {
    const a = await actor("admin1");
    await expect(adminSendLineTest(db, a.user, fake().sender)).rejects.toThrow("Line group not linked");
    await linked();
    await expect(adminSendLineTest(db, a.user, null)).rejects.toThrow("Line is not configured");
    await expect(adminSendLineTest(db, a.user, fake(true).sender)).rejects.toThrow("Line send failed");
  });
});

describe("ผ่าน dispatch และ role แอป", () => {
  it("get → ใช้กลุ่มที่พบ → เปิดใช้", async () => {
    const a = await actor("admin1");
    const call = (action: string, body: Record<string, unknown>) => dispatch(db, { action, sessionToken: a.token, ...body });
    await detect(gid(3));
    expect((await call("adminGetLineSettings", {})).success).toBe(true);
    expect(await call("adminUseDetectedLineGroup", { hint: "0003", requestId: rid() })).toEqual({ success: true });
    expect(await call("adminUpdateLineSettings", { ...SETTINGS, enabled: true, requestId: rid() })).toEqual({ success: true });
  });
  it("0009: role แอปเพิ่ม/แก้ได้ ลบไม่ได้ มีได้แถวเดียว", async () => {
    await asApp(pg, async () => {
      expect(await failure(pg, "INSERT INTO line_lab_group (id) VALUES (1)")).toBeNull();
      expect(await failure(pg, "UPDATE line_lab_group SET enabled = false")).toBeNull();
      expect(await failure(pg, "DELETE FROM line_lab_group")).toMatch(/permission denied/);
      expect(await failure(pg, "INSERT INTO line_lab_group (id) VALUES (2)")).toMatch(/check/i);
    });
  });
});

describe("migration 0005", () => {
  it("role แอป: ตั้งค่าเพิ่ม/แก้ได้ แต่ลบไม่ได้", async () => {
    const w = icu;
    await asApp(pg, async () => {
      expect(await failure(pg, "INSERT INTO ward_line_settings (ward_id) VALUES ($1)", [w])).toBeNull();
      expect(await failure(pg, "UPDATE ward_line_settings SET enabled = false WHERE ward_id = $1", [w])).toBeNull();
      expect(await failure(pg, "DELETE FROM ward_line_settings")).toMatch(/permission denied/);
    });
  });
  it("CHECK: group id ซ้ำหรือผิดรูปถูกปฏิเสธ", async () => {
    const w2 = await seedWard(db, "W2");
    await wardRow(icu, gid(9));
    expect(await failure(pg, "INSERT INTO ward_line_settings (ward_id, line_group_id) VALUES ($1, $2)", [w2, gid(9)])).toMatch(/unique|duplicate/i);
    expect(await failure(pg, "INSERT INTO ward_line_settings (ward_id, line_group_id) VALUES ($1, 'C-grp')", [w2])).toMatch(/check/i);
  });
  it("ย้อนกลับ: ลบตารางใหม่ รันซ้ำได้ ไม่ลบแถว admin_audit และ action ใหม่ไม่ผ่านอีก", async () => {
    const a = await actor("admin1");
    await update(a, { notifyLow: false });
    await applyMigration(pg, "0005_line_notify_rollback.sql");
    await applyMigration(pg, "0005_line_notify_rollback.sql");
    for (const t of ["ward_line_settings"]) expect((await pg.query<{ r: unknown }>("SELECT to_regclass($1) AS r", [t])).rows[0].r).toBeNull();
    expect((await audits()).map((x) => x.action)).toEqual(["line_settings_update"]);
    expect(await failure(pg, "INSERT INTO admin_audit (id, actor_user_id, action) VALUES ('50000000-0000-4000-8000-0000000000ff', $1, 'line_unlink')", [a.id])).toMatch(/check/i);
    await applyMigration(pg, "0005_line_notify.sql"); // ลงใหม่ได้
  });
  it("ใช้ต่อจาก 0003/0004 ได้และไฟล์ไม่มีความลับ", async () => {
    const d = await newDbAt0003();
    await applyMigration(d, "0004_prehash.sql");
    await applyMigration(d, "0005_line_notify.sql");
    await d.close();
    expect(readMigration("0005_line_notify.sql")).not.toMatch(/token\s*[:=]|secret\s*[:=]|postgres(ql)?:\/\//i);
  });
});

describe("adminSendLineSummary", () => {
  it("ส่งสรุปข้อมูลจริงเข้ากลุ่มที่ผูก กดซ้ำส่งได้ และไม่กันรอบ 08:00", async () => {
    const a = await actor("admin");
    await linked();
    const { sender, push } = fake();
    expect(await adminSendLineSummary(db, a.user, sender)).toEqual({ success: true });
    await adminSendLineSummary(db, a.user, sender);
    expect(push).toHaveBeenCalledTimes(2);
    expect(push.mock.calls[0][0]).toBe(gid(1));
    expect(JSON.stringify(push.mock.calls[0][1])).toContain('"text":"ICU"');
    expect((await pg.query("SELECT * FROM notify_sent")).rows).toHaveLength(0);
  });
  it("ยังไม่ผูก / ไม่มี token / ส่งไม่สำเร็จ", async () => {
    const a = await actor("admin");
    await expect(adminSendLineSummary(db, a.user, fake().sender)).rejects.toThrow("Line group not linked");
    await linked();
    await expect(adminSendLineSummary(db, a.user, null)).rejects.toThrow("Line is not configured");
    await expect(adminSendLineSummary(db, a.user, fake(true).sender)).rejects.toThrow("Line send failed");
  });
});
