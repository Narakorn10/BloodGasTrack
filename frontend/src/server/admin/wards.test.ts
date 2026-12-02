// ข้อมูลทั้งหมดเป็นค่าสมมติ รันบน PGlite ไม่ต่อ Neon
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "../db";
import { createSession, getSessionUser, type SessionUser } from "../auth";
import { dispatch } from "../rpc";
import { newServerDb } from "@/test/pglite-db";
import { seedLog, seedStatus, seedUser, seedUserWards, seedWard } from "@/test/seed";
import { adminCreateWard, adminListWards, adminRenameWard, adminSetWardActive } from "./wards";

let pg: PGlite;
let db: Db;
let icu: number;
let wardB: number;
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
  icu = await seedWard(db, "ICU");
  wardB = await seedWard(db, "WardB");
}, 60_000);
afterEach(async () => {
  vi.restoreAllMocks();
  await pg.close();
});

let n = 0;
const rid = () => `30000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
type Actor = { id: number; user: SessionUser; token: string };
async function actor(username: string, role: "admin" | "technician" | "ward" = "admin", extra: Partial<Parameters<typeof seedUser>[1]> = {}): Promise<Actor> {
  const id = await seedUser(db, { username, role, ...extra });
  const token = await createSession(db, id);
  return { id, token, user: (await getSessionUser(db, token)) as SessionUser };
}
const create = (a: Actor, name: unknown, requestId = rid()) => adminCreateWard(db, a.user, { name, requestId });
const rename = (a: Actor, wardId: number, name: unknown, requestId = rid()) => adminRenameWard(db, a.user, { wardId, name, requestId });
const setActive = (a: Actor, wardId: number, active: boolean, requestId = rid()) => adminSetWardActive(db, a.user, { wardId, active, requestId });
const wardRow = async (id: number) => (await pg.query("SELECT name, in_wards_sheet, deleted_at FROM wards WHERE id = $1", [id])).rows[0] as { name: string; in_wards_sheet: boolean; deleted_at: unknown };
const audits = async () => (await pg.query("SELECT id, action, actor_user_id, target_ward_id, target_user_id, changes FROM admin_audit ORDER BY occurred_at, id")).rows as Record<string, unknown>[];
const call = (token: string, action: string, body: Record<string, unknown> = {}) => dispatch(db, { action, sessionToken: token, ...body });

describe("สิทธิ์: ต้องเป็นแอดมินทุก action", () => {
  it.each(["ward", "technician"] as const)("role %s ได้ Forbidden ทุกตัว และไม่เขียนอะไร", async (role) => {
    const a = await actor("x1", role);
    const calls: Array<[string, Record<string, unknown>]> = [
      ["adminListWards", {}],
      ["adminCreateWard", { name: "NewWard", requestId: rid() }],
      ["adminRenameWard", { wardId: icu, name: "Other", requestId: rid() }],
      ["adminSetWardActive", { wardId: icu, active: false, requestId: rid() }],
    ];
    for (const [action, body] of calls) expect(await call(a.token, action, body), action).toEqual({ success: false, message: "Forbidden" });
    expect((await pg.query("SELECT 1 FROM admin_audit")).rows).toHaveLength(0);
    expect((await wardRow(icu)).name).toBe("ICU");
    expect((await pg.query("SELECT 1 FROM wards")).rows).toHaveLength(2);
  });

  it("ไม่มี session → Unauthorized", async () => {
    for (const action of ["adminListWards", "adminCreateWard", "adminRenameWard", "adminSetWardActive"]) {
      expect(await dispatch(db, { action }), action).toEqual({ success: false, message: "Unauthorized" });
    }
  });
});

describe("อักขระควบคุมในชื่อหอ (เช่น NUL) ถูกปฏิเสธ ไม่ใช่ Internal error", () => {
  it.each(["a\u0000b", "\u0000", "หอ\nใหม่", "หอ\tใหม่", "x\u007fy"])("ชื่อหอ %j → Ward name contains invalid characters", async (bad) => {
    const a = await actor("admin1");
    await expect(create(a, bad)).rejects.toThrow("Ward name contains invalid characters");
    await expect(rename(a, icu, bad)).rejects.toThrow("Ward name contains invalid characters");
    expect((await wardRow(icu)).name).toBe("ICU");
  });
  it("ผ่าน dispatch ได้ข้อความตรวจสอบ", async () => {
    const a = await actor("admin1");
    expect(await call(a.token, "adminCreateWard", { name: "a\u0000b", requestId: rid() })).toEqual({ success: false, message: "Ward name contains invalid characters" });
  });
});

describe("requestId ผูกกับผู้กระทำ + action", () => {
  it("แอดมินคนอื่นหรือ action อื่นใช้ requestId เดิม → Invalid requestId และไม่เขียน", async () => {
    const a = await actor("admin1");
    const b = await actor("admin2");
    const id = rid();
    const r = await create(a, "NewWard", id);
    await expect(create(b, "Other", id)).rejects.toThrow("Invalid requestId");
    await expect(rename(a, r.wardId, "Renamed", id)).rejects.toThrow("Invalid requestId");
    await expect(setActive(a, r.wardId, false, id)).rejects.toThrow("Invalid requestId");
    expect((await wardRow(r.wardId)).name).toBe("NewWard");
    expect(await audits()).toHaveLength(1);
  });
});

describe("adminListWards", () => {
  it("คืนจำนวนผู้ใช้หอ/ช่าง (นับเฉพาะที่ใช้งานอยู่) วันที่บันทึกล่าสุด และสถานะเปิด/ปิด", async () => {
    const a = await actor("admin1");
    await seedUser(db, { username: "ward1", role: "ward", ward: icu });
    await seedUser(db, { username: "ward2", role: "ward", ward: icu });
    await seedUser(db, { username: "ward3", role: "ward", ward: icu, active: false });
    const t1 = await seedUser(db, { username: "tech1", role: "technician" });
    const t2 = await seedUser(db, { username: "tech2", role: "technician", active: false });
    await seedUserWards(db, t1, [icu, wardB]);
    await seedUserWards(db, t2, [icu]);
    await seedStatus(db, icu, { updated_at: "2026-11-20T01:02:03.000Z" });
    const closed = await seedWard(db, "OldWard");
    await pg.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [closed]);
    await seedWard(db, "ImportOnly", false);

    const res = await adminListWards(db, a.user);
    expect(res).toEqual({
      success: true,
      wards: [
        { id: icu, name: "ICU", active: true, wardUserCount: 2, technicianCount: 1, lastRecordAt: "2026-11-20T01:02:03.000Z" },
        { id: wardB, name: "WardB", active: true, wardUserCount: 0, technicianCount: 1, lastRecordAt: null },
        { id: closed, name: "OldWard", active: false, wardUserCount: 0, technicianCount: 0, lastRecordAt: null },
      ],
    });
  });
});

describe("adminCreateWard", () => {
  it.each([
    ["ว่าง", ""],
    ["ช่องว่างล้วน", "   "],
    ["ไม่ใช่ข้อความ", 5],
    ["ไม่ส่ง", undefined],
  ])("ชื่อ%s → Ward name is required", async (_n, name) => {
    const a = await actor("admin1");
    await expect(create(a, name)).rejects.toThrow("Ward name is required");
  });

  it("ยาวเกิน 60 ตัวอักษร → Ward name is too long (60 พอดีผ่าน)", async () => {
    const a = await actor("admin1");
    await expect(create(a, "ก".repeat(61))).rejects.toThrow("Ward name is too long");
    await create(a, "ก".repeat(60));
  });

  it("ชนหอที่เปิดอยู่ (ไม่สนตัวพิมพ์/ช่องว่างหัวท้าย): ' ICU ' กับ 'icu' → Ward name already exists", async () => {
    const a = await actor("admin1");
    await expect(create(a, " icu ")).rejects.toThrow("Ward name already exists");
    await expect(create(a, "ICU")).rejects.toThrow("Ward name already exists");
    const r = await create(a, " NewWard ");
    await expect(create(a, "newward")).rejects.toThrow("Ward name already exists");
    expect((await wardRow(r.wardId)).name).toBe("NewWard");
  });

  it("ชื่อเดียวกับหอที่ปิดแล้วสร้างใหม่ได้", async () => {
    const a = await actor("admin1");
    await pg.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [wardB]);
    await expect(create(a, "wardb")).resolves.toMatchObject({ success: true });
  });

  it("หอใหม่ตั้ง in_wards_sheet = true และปรากฏใน getWards ของแอดมินทันที (ผู้ใช้อื่นไม่เห็น)", async () => {
    const a = await actor("admin1");
    const w = await actor("ward1", "ward", { ward: icu });
    const r = await create(a, "NewWard");
    expect(await wardRow(r.wardId)).toMatchObject({ name: "NewWard", in_wards_sheet: true, deleted_at: null });
    expect(await call(a.token, "getWards")).toEqual({ success: true, wards: ["ICU", "WardB", "NewWard"] });
    expect(await call(w.token, "getWards")).toEqual({ success: true, wards: ["ICU"] });
  });

  it("เขียน admin_audit 1 แถว (id = requestId, ผู้กระทำ, หอเป้าหมาย, ชื่อก่อน/หลัง)", async () => {
    const a = await actor("admin1");
    const id = rid();
    const r = await create(a, "NewWard", id);
    expect(await audits()).toEqual([{ id, action: "ward_create", actor_user_id: a.id, target_ward_id: r.wardId, target_user_id: null, changes: [{ field: "name", before: null, after: "NewWard" }] }]);
  });

  it("requestId ซ้ำ: ได้หอเดียว ตอบ wardId เดิม + alreadyDone; requestId ผิดรูป → Invalid requestId", async () => {
    const a = await actor("admin1");
    const id = rid();
    const first = await create(a, "NewWard", id);
    expect(await create(a, "NewWard", id)).toEqual({ success: true, wardId: first.wardId, alreadyDone: true });
    expect((await pg.query("SELECT 1 FROM wards WHERE name = 'NewWard'")).rows).toHaveLength(1);
    for (const bad of [undefined, "", "x"]) await expect(adminCreateWard(db, a.user, { name: "Other", requestId: bad })).rejects.toThrow("Invalid requestId");
  });
});

describe("adminRenameWard", () => {
  it("เปลี่ยนชื่อแล้ว: ผู้ใช้หอเห็นหอชื่อใหม่ ได้ประวัติเดิมครบ ชื่อเก่าได้ Forbidden ward", async () => {
    const a = await actor("admin1");
    const w = await actor("ward1", "ward", { ward: icu });
    await seedStatus(db, icu, { reagent_pct: 55 });
    const logId = await seedLog(db, icu);
    expect(await call(w.token, "getWardDataBatch", { ward: "ICU" })).toMatchObject({ success: true, record: { reagent: 55 } });

    await rename(a, icu, "ICU-ใหม่");
    const after = (await call(w.token, "getWardDataBatch", { ward: "ICU-ใหม่" })) as { success: boolean; record: { reagent: number }; logs: Array<{ id?: string }>; wards: string[] };
    expect(after.success).toBe(true);
    expect(after.record.reagent).toBe(55);
    expect(after.logs).toHaveLength(1);
    expect(after.wards).toEqual(["ICU-ใหม่"]);
    expect(await call(w.token, "getWardDataBatch", { ward: "ICU" })).toEqual({ success: false, message: "Forbidden ward" });
    expect(await call(w.token, "getLogs", { ward: "ICU" })).toEqual({ success: false, message: "Forbidden ward" });
    expect((await pg.query("SELECT ward_id FROM audit_log WHERE id = $1", [logId])).rows[0]).toEqual({ ward_id: icu });
  });

  it("ช่างที่ผูกหอนั้นเห็นชื่อใหม่", async () => {
    const a = await actor("admin1");
    const t = await actor("tech1", "technician");
    await seedUserWards(db, t.id, [icu]);
    await rename(a, icu, "ICU2");
    expect((await call(t.token, "getWards")) as { wards: string[] }).toEqual({ success: true, wards: ["ICU2"] });
  });

  it("ชื่อว่าง/ยาวเกิน/ชนหอที่เปิดอยู่ → ปฏิเสธ; ชนหอที่ปิดแล้ว หรือเปลี่ยนตัวพิมพ์ของชื่อตัวเอง → ผ่าน", async () => {
    const a = await actor("admin1");
    await expect(rename(a, icu, "  ")).rejects.toThrow("Ward name is required");
    await expect(rename(a, icu, "ก".repeat(61))).rejects.toThrow("Ward name is too long");
    await expect(rename(a, icu, " wardb ")).rejects.toThrow("Ward name already exists");
    await rename(a, icu, "icu");
    expect((await wardRow(icu)).name).toBe("icu");
    const old = await seedWard(db, "Retired");
    await pg.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [old]);
    await rename(a, wardB, "retired");
    expect((await wardRow(wardB)).name).toBe("retired");
  });

  it("ชื่อเดิมเป๊ะ = สำเร็จโดยไม่เขียน audit; เขียน audit ก่อน/หลังเมื่อเปลี่ยนจริง", async () => {
    const a = await actor("admin1");
    expect(await rename(a, icu, " ICU ")).toEqual({ success: true });
    expect(await audits()).toHaveLength(0);
    const id = rid();
    await rename(a, icu, "ICU-2", id);
    expect(await audits()).toEqual([{ id, action: "ward_rename", actor_user_id: a.id, target_ward_id: icu, target_user_id: null, changes: [{ field: "name", before: "ICU", after: "ICU-2" }] }]);
  });

  it("ไม่พบหอ / wardId ผิดรูป / หอที่ปิดแล้ว → ปฏิเสธ", async () => {
    const a = await actor("admin1");
    await expect(rename(a, 99999, "X")).rejects.toThrow("Ward not found");
    for (const bad of [undefined, "1", 1.5, 0, -2, null]) await expect(rename(a, bad as number, "X")).rejects.toThrow("Invalid wardId");
    await pg.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [wardB]);
    await expect(rename(a, wardB, "X")).rejects.toThrow("Ward is closed");
  });

  it("requestId ซ้ำไม่ทำซ้ำ", async () => {
    const a = await actor("admin1");
    const id = rid();
    await rename(a, icu, "ICU-2", id);
    await pg.query("UPDATE wards SET name = 'แก้นอกระบบ' WHERE id = $1", [icu]);
    expect(await rename(a, icu, "ICU-2", id)).toEqual({ success: true, alreadyDone: true });
    expect((await wardRow(icu)).name).toBe("แก้นอกระบบ");
    expect(await audits()).toHaveLength(1);
  });
});

describe("adminSetWardActive", () => {
  it("ปิดหอที่มีผู้ใช้หอ (role ward) ที่ใช้งานอยู่ → Ward has active users และไม่เปลี่ยนอะไร", async () => {
    const a = await actor("admin1");
    await seedUser(db, { username: "ward1", role: "ward", ward: icu });
    await expect(setActive(a, icu, false)).rejects.toThrow("Ward has active users");
    expect((await wardRow(icu)).deleted_at).toBeNull();
    expect(await audits()).toHaveLength(0);
  });

  it("ผู้ใช้หอที่ถูกปิดใช้งานแล้วไม่บล็อก; ปิดได้ แล้วช่างที่ผูกไว้ไม่เห็นหอนั้นและส่งรายงานหอนั้นไม่ได้ (Forbidden ward)", async () => {
    const a = await actor("admin1");
    await seedUser(db, { username: "ward1", role: "ward", ward: icu, active: false });
    const t = await actor("tech1", "technician", { company: "บริษัทสมมติ" });
    await seedUserWards(db, t.id, [icu, wardB]);
    expect(await call(t.token, "saveServiceReport", { data: { ward: "ICU", serviceWork: "ตรวจเช็ก" } })).toMatchObject({ success: true });

    expect(await setActive(a, icu, false)).toEqual({ success: true });
    expect((await wardRow(icu)).deleted_at).not.toBeNull();
    expect(await call(t.token, "getWards")).toEqual({ success: true, wards: ["WardB"] });
    expect(await call(t.token, "saveServiceReport", { data: { ward: "ICU", serviceWork: "ตรวจเช็ก" } })).toEqual({ success: false, message: "Forbidden ward" });
    expect(await call(t.token, "saveServiceReport", { data: { ward: "WardB", serviceWork: "ตรวจเช็ก" } })).toMatchObject({ success: true });
    // ข้อมูลเดิมไม่ถูกลบ
    expect((await pg.query("SELECT 1 FROM audit_log WHERE ward_id = $1", [icu])).rows).toHaveLength(1);
    expect((await pg.query("SELECT 1 FROM user_wards WHERE ward_id = $1", [icu])).rows).toHaveLength(1);
  });

  it("แอดมินไม่เห็นหอที่ปิดแล้วใน getWards", async () => {
    const a = await actor("admin1");
    await setActive(a, wardB, false);
    expect(await call(a.token, "getWards")).toEqual({ success: true, wards: ["ICU"] });
  });

  it("เปิดกลับได้ถ้าชื่อไม่ชน; ชนหอที่เปิดอยู่ → Ward name already exists", async () => {
    const a = await actor("admin1");
    await setActive(a, wardB, false);
    await create(a, "wardb"); // ใช้ชื่อเดิมของหอที่ปิดไป
    await expect(setActive(a, wardB, true)).rejects.toThrow("Ward name already exists");
    expect((await wardRow(wardB)).deleted_at).not.toBeNull();
    await setActive(a, icu, false);
    await setActive(a, icu, true);
    expect((await wardRow(icu)).deleted_at).toBeNull();
    expect(await call(a.token, "getWards")).toEqual({ success: true, wards: expect.arrayContaining(["ICU"]) });
  });

  it("สถานะเดิมอยู่แล้ว = สำเร็จโดยไม่เขียน audit; เขียน ward_close / ward_reopen พร้อมก่อน/หลัง", async () => {
    const a = await actor("admin1");
    await setActive(a, icu, true);
    expect(await audits()).toHaveLength(0);
    await setActive(a, icu, false);
    await setActive(a, icu, false);
    await setActive(a, icu, true);
    const rows = await audits();
    expect(rows.map((r) => r.action)).toEqual(["ward_close", "ward_reopen"]);
    expect(rows[0]).toMatchObject({ actor_user_id: a.id, target_ward_id: icu, changes: [{ field: "active", before: true, after: false }] });
    expect(rows[1].changes).toEqual([{ field: "active", before: false, after: true }]);
  });

  it("active ต้องเป็น boolean จริง; ไม่พบหอ → Ward not found", async () => {
    const a = await actor("admin1");
    for (const bad of [undefined, "false", 0, null]) await expect(adminSetWardActive(db, a.user, { wardId: icu, active: bad, requestId: rid() })).rejects.toThrow("Invalid active value");
    await expect(setActive(a, 99999, false)).rejects.toThrow("Ward not found");
  });

  it("requestId ซ้ำไม่ทำซ้ำ", async () => {
    const a = await actor("admin1");
    const id = rid();
    await setActive(a, icu, false, id);
    await pg.query("UPDATE wards SET deleted_at = NULL WHERE id = $1", [icu]);
    expect(await setActive(a, icu, false, id)).toEqual({ success: true, alreadyDone: true });
    expect((await wardRow(icu)).deleted_at).toBeNull();
  });
});

describe("ทุกการเขียนมี admin_audit และไม่มีข้อมูลลับ", () => {
  it("สร้าง → เปลี่ยนชื่อ → ปิด → เปิด = audit 4 แถวตามลำดับ และ rollback ทั้งก้อนเมื่อเขียน audit ล้ม", async () => {
    const a = await actor("admin1");
    const r = await create(a, "NewWard");
    await rename(a, r.wardId, "NewWard2");
    await setActive(a, r.wardId, false);
    await setActive(a, r.wardId, true);
    expect((await audits()).map((x) => x.action)).toEqual(["ward_create", "ward_rename", "ward_close", "ward_reopen"]);

    const broken: Db = { ...db, transaction: (fn) => db.transaction((tx) => fn({ query: (sql, p) => (/INSERT INTO admin_audit/.test(sql) ? Promise.reject(new Error("boom")) : tx.query(sql, p)) })) };
    await expect(adminCreateWard(broken, a.user, { name: "Ghost", requestId: rid() })).rejects.toThrow("boom");
    await expect(adminRenameWard(broken, a.user, { wardId: icu, name: "Ghost", requestId: rid() })).rejects.toThrow("boom");
    await expect(adminSetWardActive(broken, a.user, { wardId: icu, active: false, requestId: rid() })).rejects.toThrow("boom");
    expect((await pg.query("SELECT 1 FROM wards WHERE name = 'Ghost'")).rows).toHaveLength(0);
    expect((await wardRow(icu)).name).toBe("ICU");
    expect((await wardRow(icu)).deleted_at).toBeNull();
  });

  it("console.* ตลอดการทำงาน (รวมกรณีล้มเหลว) ไม่พิมพ์อะไรที่เป็นความลับ และ error ภายในไม่รั่วรายละเอียด", async () => {
    const spies = (["error", "log", "warn", "info", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const a = await actor("admin1");
    const broken: Db = { query: async () => { throw new Error("connect postgres://secret-host/db failed"); }, transaction: async () => { throw new Error("x"); } };
    const res = (await dispatch(broken, { action: "adminListWards", sessionToken: a.token })) as { message: string };
    expect(res.message).not.toMatch(/secret|postgres/);
    await create(a, "NewWard");
    expect(JSON.stringify(spies.flatMap((s) => s.mock.calls))).not.toMatch(/secret|postgres/);
  });
});
