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
import { adminGetLineSettings, adminSendLineTest, adminSetLineGroup, adminUnlinkLineGroup, adminUpdateLineSettings } from "./line";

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
const SETTINGS = { enabled: false, notifyExpiry: true, expiryDaysBefore: 14, notifyLow: true, lowThresholdPct: 20, notifyRecord: false };
const update = (a: Actor, wardId: number, o: Record<string, unknown> = {}, requestId = rid()) => adminUpdateLineSettings(db, a.user, { wardId, ...SETTINGS, ...o, requestId });
async function linked(wardId = icu, group = gid(1)) {
  await pg.query("INSERT INTO ward_line_settings (ward_id, line_group_id, linked_at, enabled) VALUES ($1,$2,now(),true) ON CONFLICT (ward_id) DO UPDATE SET line_group_id = $2", [wardId, group]);
}
const row = async (wardId = icu) => (await pg.query("SELECT * FROM ward_line_settings WHERE ward_id = $1", [wardId])).rows[0] as Record<string, unknown> | undefined;
const audits = async () => (await pg.query("SELECT action, target_ward_id, changes FROM admin_audit ORDER BY occurred_at, id")).rows as Array<{ action: string; target_ward_id: number; changes: unknown }>;
function fake(fail = false) {
  const push = vi.fn<LineSender["push"]>(async () => {
    if (fail) throw new LineSendError(500);
  });
  return { sender: { push, reply: vi.fn() } as unknown as LineSender, push };
}

describe("สิทธิ์: เฉพาะแอดมินทุก action", () => {
  it.each(["technician", "ward"] as const)("%s ถูกปฏิเสธ", async (role) => {
    const a = await actor(`u-${role}`, role);
    const bodies: Record<string, Record<string, unknown>> = {
      adminGetLineSettings: {},
      adminUpdateLineSettings: { wardId: icu, ...SETTINGS, requestId: rid() },
      adminSetLineGroup: { wardId: icu, groupId: gid(1), requestId: rid() },
      adminUnlinkLineGroup: { wardId: icu, requestId: rid() },
      adminSendLineTest: { wardId: icu },
    };
    for (const [action, body] of Object.entries(bodies)) expect(await dispatch(db, { action, sessionToken: a.token, ...body })).toEqual({ success: false, message: "Forbidden" });
    expect(await row()).toBeUndefined();
  });
  it("ไม่ล็อกอิน → Unauthorized", async () => {
    expect(await dispatch(db, { action: "adminGetLineSettings" })).toEqual({ success: false, message: "Unauthorized" });
  });
});

describe("adminGetLineSettings", () => {
  it("หอที่ยังไม่เคยตั้ง → ค่าเริ่มต้น · ไม่ส่ง group id ออกไป · ไม่รวมหอที่ปิด", async () => {
    const a = await actor("admin1");
    const closed = await seedWard(db, "เก่า");
    await pg.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [closed]);
    await linked(icu, gid(0xabcd));
    vi.stubEnv("CRON_SECRET", "ค่าลับสมมติ");
    const r = await adminGetLineSettings(db, a.user);
    expect(r.wards).toHaveLength(1);
    expect(r.wards[0]).toMatchObject({ wardId: icu, name: "ICU", linked: true, enabled: true, notifyExpiry: true, expiryDaysBefore: 14, notifyLow: true, lowThresholdPct: 20, notifyRecord: false });
    expect(r.configured).toEqual({ push: false, cron: true });
    expect(JSON.stringify(r)).not.toContain(gid(0xabcd));
    expect(r.wards[0].groupHint).toBe(gid(0xabcd).slice(-4)); // ท้าย 4 ตัวเท่านั้น
    expect(JSON.stringify(r)).not.toContain("ค่าลับสมมติ");
  });
});

describe("adminUpdateLineSettings", () => {
  it("เปิดการแจ้งเตือนก่อนผูกกลุ่มไม่ได้", async () => {
    const a = await actor("admin1");
    await expect(update(a, icu, { enabled: true })).rejects.toThrow("Line group not linked");
    expect(await row()).toBeUndefined();
  });

  it("บันทึกค่า (ยังไม่ผูก ปิดไว้) แล้วเปิดได้เมื่อผูกแล้ว · audit เก็บเฉพาะที่เปลี่ยน", async () => {
    const a = await actor("admin1");
    await update(a, icu, { expiryDaysBefore: 30, lowThresholdPct: 25 });
    expect(await row()).toMatchObject({ enabled: false, expiry_days_before: 30, low_threshold_pct: 25, line_group_id: null });
    await linked();
    await update(a, icu, { enabled: true, expiryDaysBefore: 30, lowThresholdPct: 25, notifyRecord: true });
    expect(await row()).toMatchObject({ enabled: true, notify_record: true, updated_by_user_id: a.id });
    const log = await audits();
    expect(log.map((x) => x.action)).toEqual(["line_settings_update", "line_settings_update"]);
    expect(log[0].changes).toEqual([{ field: "expiryDaysBefore", before: 14, after: 30 }, { field: "lowThresholdPct", before: 20, after: 25 }]);
    expect(log[1].changes).toEqual([{ field: "enabled", before: false, after: true }, { field: "notifyRecord", before: false, after: true }]);
  });

  it.each([
    [{ expiryDaysBefore: 0 }], [{ expiryDaysBefore: 91 }], [{ expiryDaysBefore: 1.5 }], [{ expiryDaysBefore: "14" }],
    [{ lowThresholdPct: 0 }], [{ lowThresholdPct: 100 }], [{ lowThresholdPct: null }], [{ enabled: "yes" }], [{ notifyLow: 1 }],
  ])("ค่าไม่ถูกต้อง %j → Invalid setting value", async (bad) => {
    const a = await actor("admin1");
    await expect(update(a, icu, bad)).rejects.toThrow("Invalid setting value");
    expect(await row()).toBeUndefined();
  });

  it("wardId ผิด/หอปิด/หอไม่มี → ปฏิเสธ", async () => {
    const a = await actor("admin1");
    await expect(update(a, 0)).rejects.toThrow("Invalid wardId");
    await expect(update(a, 9999)).rejects.toThrow("Ward not found");
    await pg.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [icu]);
    await expect(update(a, icu)).rejects.toThrow("Ward not found");
  });

  it("requestId เดิม → alreadyDone ไม่เขียนซ้ำ · requestId ผิดรูป → ปฏิเสธ", async () => {
    const a = await actor("admin1");
    const id = rid();
    await update(a, icu, { expiryDaysBefore: 7 }, id);
    expect(await update(a, icu, { expiryDaysBefore: 7 }, id)).toEqual({ success: true, alreadyDone: true });
    expect(await audits()).toHaveLength(1);
    await expect(update(a, icu, {}, "not-uuid")).rejects.toThrow("Invalid requestId");
  });
});

describe("adminSetLineGroup", () => {
  const set = (a: Actor, wardId: number, groupId: unknown, requestId = rid()) => adminSetLineGroup(db, a.user, { wardId, groupId, requestId });

  it("ใส่ Group ID: บันทึก, ปิดการแจ้งเตือนไว้ก่อน, ลง audit โดยไม่มี id ในบันทึก", async () => {
    const a = await actor("admin1");
    await set(a, icu, `  ${gid(7)} `);
    expect(await row()).toMatchObject({ line_group_id: gid(7), enabled: false, updated_by_user_id: a.id });
    const log = await audits();
    expect(log).toEqual([{ action: "line_group_set", target_ward_id: icu, changes: [{ field: "linked", before: false, after: true }] }]);
    expect(JSON.stringify(log)).not.toContain(gid(7));
  });

  it("เปลี่ยนกลุ่มของหอที่เปิดอยู่ → ปิดการแจ้งเตือนจนกว่าจะเปิดใหม่ · ใส่ id เดิมซ้ำไม่เขียน audit เพิ่ม", async () => {
    const a = await actor("admin1");
    await linked(icu, gid(1));
    await set(a, icu, gid(2));
    expect(await row()).toMatchObject({ line_group_id: gid(2), enabled: false });
    await set(a, icu, gid(2));
    expect(await audits()).toHaveLength(1);
  });

  it.each([[""], ["C-grp"], ["c" + "0".repeat(32)], ["C" + "0".repeat(31)], ["C" + "0".repeat(33)], ["C" + "G".repeat(32)], [123], [null], [undefined]])("รูปแบบผิด %j → Invalid line group id", async (bad) => {
    const a = await actor("admin1");
    await expect(set(a, icu, bad)).rejects.toThrow("Invalid line group id");
    expect(await row()).toBeUndefined();
  });

  it("กลุ่มที่หออื่นใช้อยู่ → ปฏิเสธ · หอปิด/ไม่มี → ปฏิเสธ", async () => {
    const a = await actor("admin1");
    const w2 = await seedWard(db, "W2");
    await linked(w2, gid(5));
    await expect(set(a, icu, gid(5))).rejects.toThrow("Line group already used");
    await expect(set(a, 9999, gid(6))).rejects.toThrow("Ward not found");
    await pg.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [icu]);
    await expect(set(a, icu, gid(6))).rejects.toThrow("Ward not found");
  });
});

describe("adminUnlinkLineGroup", () => {
  it("เลิกผูก: ล้าง group id ปิดการแจ้งเตือน และลง audit", async () => {
    const a = await actor("admin1");
    await linked();
    await adminUnlinkLineGroup(db, a.user, { wardId: icu, requestId: rid() });
    expect(await row()).toMatchObject({ line_group_id: null, linked_at: null, enabled: false });
    expect((await audits()).map((x) => x.action)).toEqual(["line_unlink"]);
  });
  it("ยังไม่ผูก → สำเร็จเฉยๆ ไม่เขียน audit", async () => {
    const a = await actor("admin1");
    expect(await adminUnlinkLineGroup(db, a.user, { wardId: icu, requestId: rid() })).toEqual({ success: true });
    expect(await audits()).toHaveLength(0);
  });
});

describe("adminSendLineTest", () => {
  it("ส่งข้อความทดสอบไปกลุ่มที่ผูก", async () => {
    const a = await actor("admin1");
    await linked(icu, gid(1));
    const { sender, push } = fake();
    expect(await adminSendLineTest(db, a.user, { wardId: icu }, sender)).toEqual({ success: true });
    expect(push).toHaveBeenCalledWith(gid(1), expect.stringContaining("ICU"));
  });
  it("ยังไม่ผูก / ไม่มี token / ส่งไม่สำเร็จ → ข้อผิดพลาดที่ไม่มีรายละเอียดภายใน", async () => {
    const a = await actor("admin1");
    await expect(adminSendLineTest(db, a.user, { wardId: icu }, fake().sender)).rejects.toThrow("Line group not linked");
    await linked();
    await expect(adminSendLineTest(db, a.user, { wardId: icu }, null)).rejects.toThrow("Line is not configured");
    await expect(adminSendLineTest(db, a.user, { wardId: icu }, fake(true).sender)).rejects.toThrow("Line send failed");
  });
});

describe("ผ่าน dispatch (rpc)", () => {
  it("get → update → ใส่ Group ID ผ่านเส้นทางจริง", async () => {
    const a = await actor("admin1");
    const call = (action: string, body: Record<string, unknown>) => dispatch(db, { action, sessionToken: a.token, ...body });
    expect((await call("adminGetLineSettings", {})).success).toBe(true);
    expect(await call("adminUpdateLineSettings", { wardId: icu, ...SETTINGS, requestId: rid() })).toEqual({ success: true });
    expect(await call("adminUpdateLineSettings", { wardId: icu, ...SETTINGS, enabled: true, requestId: rid() })).toEqual({ success: false, message: "Line group not linked" });
    expect(await call("adminSetLineGroup", { wardId: icu, groupId: "ไม่ใช่ id", requestId: rid() })).toEqual({ success: false, message: "Invalid line group id" });
    expect(await call("adminSetLineGroup", { wardId: icu, groupId: gid(3), requestId: rid() })).toEqual({ success: true });
    expect(await call("adminUpdateLineSettings", { wardId: icu, ...SETTINGS, enabled: true, requestId: rid() })).toEqual({ success: true });
  });
});

describe("migration 0005", () => {
  it("role แอป: ตั้งค่าแก้ได้, ตารางกันส่งซ้ำเพิ่ม/อ่านอย่างเดียว", async () => {
    const w = icu;
    await asApp(pg, async () => {
      expect(await failure(pg, "INSERT INTO ward_line_settings (ward_id) VALUES ($1)", [w])).toBeNull();
      expect(await failure(pg, "UPDATE ward_line_settings SET enabled = false WHERE ward_id = $1", [w])).toBeNull();
      expect(await failure(pg, "INSERT INTO line_notify_sent (ward_id, kind, ref, sent_on) VALUES ($1,'expiry','r','2026-12-10')", [w])).toBeNull();
      expect(await failure(pg, "UPDATE line_notify_sent SET ref = 'x'")).toMatch(/permission denied/);
      expect(await failure(pg, "DELETE FROM line_notify_sent")).toMatch(/permission denied/);
      expect(await failure(pg, "DELETE FROM ward_line_settings")).toMatch(/permission denied/);
    });
  });
  it("CHECK: เกณฑ์/วัน/ชนิดข้อความ/group id ซ้ำถูกปฏิเสธ", async () => {
    expect(await failure(pg, "INSERT INTO ward_line_settings (ward_id, expiry_days_before) VALUES ($1, 0)", [icu])).toMatch(/check/i);
    expect(await failure(pg, "INSERT INTO ward_line_settings (ward_id, low_threshold_pct) VALUES ($1, 100)", [icu])).toMatch(/check/i);
    expect(await failure(pg, "INSERT INTO line_notify_sent (ward_id, kind, ref, sent_on) VALUES ($1,'other','r','2026-12-10')", [icu])).toMatch(/check/i);
    const w2 = await seedWard(db, "W2");
    await linked(icu, gid(9));
    expect(await failure(pg, "INSERT INTO ward_line_settings (ward_id, line_group_id) VALUES ($1, $2)", [w2, gid(9)])).toMatch(/unique|duplicate/i);
    expect(await failure(pg, "INSERT INTO ward_line_settings (ward_id, line_group_id) VALUES ($1, 'C-grp')", [w2])).toMatch(/check/i);
  });
  it("ย้อนกลับ: ลบตารางใหม่ รันซ้ำได้ ไม่ลบแถว admin_audit และ action ใหม่ไม่ผ่านอีก", async () => {
    const a = await actor("admin1");
    await update(a, icu, { expiryDaysBefore: 9 });
    await applyMigration(pg, "0005_line_notify_rollback.sql");
    await applyMigration(pg, "0005_line_notify_rollback.sql");
    for (const t of ["ward_line_settings", "line_notify_sent"]) expect((await pg.query<{ r: unknown }>("SELECT to_regclass($1) AS r", [t])).rows[0].r).toBeNull();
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
