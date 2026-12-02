// ข้อมูลทั้งหมดเป็นค่าสมมติ รันบน PGlite ไม่ต่อ Neon
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "../db";
import { createSession, getSessionUser, type SessionUser } from "../auth";
import { dispatch } from "../rpc";
import { login } from "../actions/login";
import { newServerDb } from "@/test/pglite-db";
import { seedUser, seedUserWards, seedWard, sha256 } from "@/test/seed";
import { TEMP_PASSWORD_ALPHABET, TEMP_PASSWORD_LENGTH, TEMP_PASSWORD_TTL_HOURS } from "./policy";
import { adminCreateUser, adminListUsers, adminResetPassword, adminSetUserActive, adminUpdateUser } from "./users";

let pg: PGlite;
let db: Db;
let icu: number;
let wardB: number;
const opts = { bcryptCost: 4 }; // เทสต์ใช้ cost ต่ำเพื่อให้เร็ว (ใช้งานจริง 12)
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
const rid = () => `20000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
type Actor = { id: number; user: SessionUser; token: string };
async function actor(username: string, role: "admin" | "technician" | "ward" = "admin", extra: Partial<Parameters<typeof seedUser>[1]> = {}): Promise<Actor> {
  const id = await seedUser(db, { username, role, password: "รหัสสมมติ-1", ...extra });
  const token = await createSession(db, id);
  return { id, token, user: (await getSessionUser(db, token)) as SessionUser };
}
const create = (a: Actor, body: Record<string, unknown>) =>
  adminCreateUser(db, a.user, { username: "newbie", fullName: "ผู้ใช้ใหม่", role: "ward", ward: "ICU", requestId: rid(), ...body }, opts);
const update = (a: Actor, userId: number, body: Record<string, unknown> = {}) => adminUpdateUser(db, a.user, { userId, requestId: rid(), ...body });
const setActive = (a: Actor, userId: number, active: boolean, requestId = rid()) => adminSetUserActive(db, a.user, { userId, active, requestId });
const reset = (a: Actor, userId: number, requestId = rid(), o = opts) => adminResetPassword(db, a.user, { userId, requestId }, o);
const row = async (id: number) =>
  (await pg.query("SELECT username, role, role_raw, active, ward_id, full_name, company, password_state, password_prehash AS prehash, password_must_change AS must, password_temp_expires_at AS exp, password_hash FROM users WHERE id = $1", [id])).rows[0] as Record<string, unknown>;
const audits = async () => (await pg.query("SELECT id, action, actor_user_id, target_user_id, changes FROM admin_audit ORDER BY occurred_at, id")).rows as Record<string, unknown>[];
const userWards = async (id: number) => (await pg.query<{ ward_id: number }>("SELECT ward_id FROM user_wards WHERE user_id = $1 ORDER BY ward_id", [id])).rows.map((r) => Number(r.ward_id));
const sessionsOf = async (id: number) => (await pg.query("SELECT 1 FROM sessions WHERE user_id = $1 AND revoked_at IS NULL", [id])).rows.length;
const temp = (r: { temporaryPassword: string | null }) => r.temporaryPassword as string;

describe("สิทธิ์: ทุก action ต้องเป็นแอดมิน (ตัดสินที่เซิร์ฟเวอร์)", () => {
  it.each(["ward", "technician"] as const)("role %s เรียกได้ Forbidden ทุกตัว (ทั้งเรียกตรงและผ่าน dispatch) และไม่เขียนอะไร", async (role) => {
    const a = await actor("x1", role);
    const target = await seedUser(db, { username: "t1" });
    const calls: Array<[string, Record<string, unknown>]> = [
      ["adminListUsers", {}],
      ["adminCreateUser", { username: "newbie", fullName: "ใหม่", role: "ward", ward: "ICU", requestId: rid() }],
      ["adminUpdateUser", { userId: target, fullName: "แก้", requestId: rid() }],
      ["adminSetUserActive", { userId: target, active: false, requestId: rid() }],
      ["adminResetPassword", { userId: target, requestId: rid() }],
    ];
    for (const [action, body] of calls) {
      expect(await dispatch(db, { action, sessionToken: a.token, ...body }), action).toEqual({ success: false, message: "Forbidden" });
    }
    expect((await pg.query("SELECT 1 FROM admin_audit")).rows).toHaveLength(0);
    expect((await row(target)).active).toBe(true);
  });

  it("ไม่มี session → Unauthorized และต้องไม่ใช่ทางผ่าน", async () => {
    for (const action of ["adminListUsers", "adminCreateUser", "adminUpdateUser", "adminSetUserActive", "adminResetPassword"]) {
      expect(await dispatch(db, { action }), action).toEqual({ success: false, message: "Unauthorized" });
    }
  });

  it("แอดมินที่ถูกลดสิทธิ์แล้วเรียกไม่ได้ทันที (role อ่านจากฐานทุกคำขอ)", async () => {
    const a = await actor("admin1");
    await actor("admin2");
    await pg.query("UPDATE users SET role = 'ward' WHERE id = $1", [a.id]);
    expect(await dispatch(db, { action: "adminListUsers", sessionToken: a.token })).toEqual({ success: false, message: "Forbidden" });
  });
});

describe("adminListUsers", () => {
  it("คืนรายการตามรูปแบบที่กำหนด ไม่มีแฮช/สถานะรหัสดิบ และสถานะรหัส ok/temporary/needs_reset", async () => {
    const a = await actor("admin1");
    await seedUser(db, { username: "ward1", role: "ward", ward: icu, company: "ร.พ.สมมติ", fullName: "พยาบาล ก" });
    const t = await seedUser(db, { username: "tech1", role: "technician", fullName: "ช่าง ข", company: "บริษัทสมมติ" });
    await seedUserWards(db, t, [wardB, icu]);
    await seedUser(db, { username: "temp1", role: "ward", ward: wardB, tempMinutes: 30 });
    await seedUser(db, { username: "imp1", role: "ward", state: "must_reset", active: false });
    await seedUser(db, { username: "old1", role: "ward", state: "legacy_sha256", ward: icu });
    await pg.query("INSERT INTO sessions(token_sha256, user_id, expires_at, created_at) VALUES ($1, (SELECT id FROM users WHERE username='ward1'), now() + interval '1 hour', '2026-11-20T01:02:03.000Z')", [sha256("s1")]);
    const res = await adminListUsers(db, a.user);
    expect(res.success).toBe(true);
    const by = Object.fromEntries(res.users.map((u) => [u.username, u]));
    expect(Object.keys(by).sort()).toEqual(["admin1", "imp1", "old1", "tech1", "temp1", "ward1"]);
    expect(by.ward1).toEqual({ id: expect.any(Number), username: "ward1", fullName: "พยาบาล ก", role: "ward", ward: "ICU", wards: ["ICU"], company: "ร.พ.สมมติ", active: true, passwordStatus: "ok", lastLoginAt: "2026-11-20T01:02:03.000Z" });
    expect(by.tech1).toMatchObject({ role: "technician", ward: "", wards: ["ICU", "WardB"], passwordStatus: "ok", lastLoginAt: null });
    expect(by.admin1).toMatchObject({ role: "admin", ward: "", wards: [] });
    expect(by.temp1.passwordStatus).toBe("temporary");
    expect(by.imp1).toMatchObject({ passwordStatus: "needs_reset", active: false });
    expect(by.old1.passwordStatus).toBe("ok");
    expect(JSON.stringify(res)).not.toMatch(/hash|password_state|\$2[aby]\$|[0-9a-f]{64}/i);
  });

  it("ไม่แสดงผู้ใช้ที่ถูกลบ (deleted_at) และหอที่ปิดแล้วไม่ปรากฏในชื่อหอของช่าง", async () => {
    const a = await actor("admin1");
    const gone = await seedUser(db, { username: "gone1" });
    await pg.query("UPDATE users SET deleted_at = now() WHERE id = $1", [gone]);
    const t = await seedUser(db, { username: "tech1", role: "technician" });
    await seedUserWards(db, t, [icu, wardB]);
    await pg.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [wardB]);
    const res = await adminListUsers(db, a.user);
    expect(res.users.map((u) => u.username)).not.toContain("gone1");
    expect(res.users.find((u) => u.username === "tech1")?.wards).toEqual(["ICU"]);
  });
});

describe("adminCreateUser: ตรวจข้อมูลเข้า", () => {
  it.each([
    ["สั้นไป", "ab"],
    ["ยาวไป (33)", "a".repeat(33)],
    ["ตัวพิมพ์ใหญ่", "Admin"],
    ["มีช่องว่าง", "a b"],
    ["ภาษาไทย", "ครูสมมติ"],
    ["สัญลักษณ์ต้องห้าม", "a@b.c"],
    ["ว่าง", ""],
    ["ช่องว่างหัวท้าย", " nurse1 "],
  ])("ชื่อผู้ใช้%s → ปฏิเสธ", async (_n, username) => {
    const a = await actor("admin1");
    await expect(create(a, { username })).rejects.toThrow(/^Username must be/);
  });

  it("ชื่อผู้ใช้ไม่ใช่ข้อความ → ปฏิเสธ", async () => {
    const a = await actor("admin1");
    for (const bad of [undefined, null, 5, {}, ["x"]]) await expect(create(a, { username: bad })).rejects.toThrow(/^Username must be/);
  });

  it("ยาว 3 และ 32 ตัวและใช้ . _ - ได้", async () => {
    const a = await actor("admin1");
    await create(a, { username: "a.b" });
    await create(a, { username: "x-".repeat(16) });
    await create(a, { username: "u_9" });
  });

  it("ซ้ำ (ไม่สนตัวพิมพ์): 'Admin' ที่นำเข้ามาแล้ว กับ 'admin' ใหม่ → Username already exists", async () => {
    const a = await actor("boss1");
    await seedUser(db, { username: "Admin", role: "ward" });
    await expect(create(a, { username: "admin" })).rejects.toThrow("Username already exists");
    await create(a, { username: "nurse1" });
    await expect(create(a, { username: "nurse1" })).rejects.toThrow("Username already exists");
  });

  it("role ไม่รู้จัก / ชื่อ-นามสกุลว่างหรือยาวเกิน / company ยาวเกิน → ปฏิเสธ", async () => {
    const a = await actor("admin1");
    for (const role of [undefined, "", "root", "ADMIN", 3]) await expect(create(a, { role })).rejects.toThrow("Invalid role");
    for (const fullName of [undefined, "", "   "]) await expect(create(a, { fullName })).rejects.toThrow("Full name is required");
    await expect(create(a, { fullName: "ก".repeat(101) })).rejects.toThrow("Full name is too long");
    await expect(create(a, { company: "ก".repeat(101) })).rejects.toThrow("Company is too long");
  });

  it("role ward ต้องมี ward 1 หอที่เปิดอยู่ (ไม่ใส่/ไม่มีจริง/ปิดแล้ว/ใส่ wards ด้วย → ปฏิเสธ)", async () => {
    const a = await actor("admin1");
    await expect(create(a, { ward: undefined })).rejects.toThrow("Ward is required");
    await expect(create(a, { ward: "ไม่มีหอนี้" })).rejects.toThrow("Ward not found");
    await pg.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [wardB]);
    await expect(create(a, { ward: "WardB" })).rejects.toThrow("Ward not found");
    await expect(create(a, { wards: ["ICU"] })).rejects.toThrow("Ward users have exactly one ward");
    expect((await pg.query("SELECT 1 FROM users WHERE username = 'newbie'")).rows).toHaveLength(0);
  });

  it("role technician ต้องมี wards ≥ 1 หอที่เปิดอยู่ (ไม่ใส่/ว่าง/ไม่มีจริง/ปิดแล้ว/ใส่ ward ด้วย → ปฏิเสธ)", async () => {
    const a = await actor("admin1");
    const base = { role: "technician", ward: undefined };
    await expect(create(a, { ...base, wards: undefined })).rejects.toThrow("Technicians need at least one ward");
    await expect(create(a, { ...base, wards: [] })).rejects.toThrow("Technicians need at least one ward");
    await expect(create(a, { ...base, wards: ["ICU", "ไม่มีหอ"] })).rejects.toThrow("Ward not found");
    await expect(create(a, { ...base, wards: "ICU" })).rejects.toThrow("Technicians need at least one ward");
    await pg.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [wardB]);
    await expect(create(a, { ...base, wards: ["WardB"] })).rejects.toThrow("Ward not found");
    await expect(create(a, { role: "technician", ward: "ICU", wards: ["ICU"] })).rejects.toThrow("Technicians use wards, not ward");
  });

  it("role admin ไม่ผูกหอ (ใส่ ward/wards → ปฏิเสธ)", async () => {
    const a = await actor("admin1");
    await expect(create(a, { role: "admin", ward: "ICU" })).rejects.toThrow("Admins are not assigned to wards");
    await expect(create(a, { role: "admin", ward: undefined, wards: ["ICU"] })).rejects.toThrow("Admins are not assigned to wards");
  });
});

describe("อักขระควบคุมในช่องข้อความ (เช่น NUL) ถูกปฏิเสธด้วยข้อความชัดเจน ไม่ใช่ Internal error", () => {
  const BAD = ["a\u0000b", "\u0000", "ชื่อ\nขึ้นบรรทัดใหม่", "แท็บ\tนี้", "x\u007fy", "x\u0085y"];
  it.each(BAD)("fullName %j → Full name contains invalid characters", async (bad) => {
    const a = await actor("admin1");
    await expect(create(a, { fullName: bad })).rejects.toThrow("Full name contains invalid characters");
    const u = await seedUser(db, { username: "ward1", role: "ward", ward: icu });
    await expect(update(a, u, { fullName: bad })).rejects.toThrow("Full name contains invalid characters");
  });
  it.each(BAD)("company %j → Company contains invalid characters", async (bad) => {
    const a = await actor("admin1");
    await expect(create(a, { company: bad })).rejects.toThrow("Company contains invalid characters");
    const u = await seedUser(db, { username: "ward1", role: "ward", ward: icu });
    await expect(update(a, u, { company: bad })).rejects.toThrow("Company contains invalid characters");
  });
  it("ผ่าน dispatch ได้ข้อความตรวจสอบ (ไม่ใช่ Internal error) และไม่มีผู้ใช้ถูกสร้าง", async () => {
    const a = await actor("admin1");
    const res = await dispatch(db, { action: "adminCreateUser", sessionToken: a.token, username: "newbie", fullName: "a\u0000b", role: "ward", ward: "ICU", requestId: rid() });
    expect(res).toEqual({ success: false, message: "Full name contains invalid characters" });
    expect((await pg.query("SELECT 1 FROM users WHERE username = 'newbie'")).rows).toHaveLength(0);
  });
  it("ภาษาไทย (สระ/วรรณยุกต์) และช่องว่างธรรมดาในชื่อยังผ่าน", async () => {
    const a = await actor("admin1");
    await expect(create(a, { fullName: "สมชาย ใจดี", company: "บริษัท ตัวอย่าง จำกัด" })).resolves.toMatchObject({ success: true });
  });
});

describe("requestId ผูกกับผู้กระทำ + action", () => {
  it("แอดมินคนอื่นหรือ action อื่นใช้ requestId ที่เคยสำเร็จแล้ว → Invalid requestId (ไม่ตอบ alreadyDone, ไม่เขียน)", async () => {
    const a = await actor("admin1");
    const b = await actor("admin2");
    const id = rid();
    const made = await create(a, { requestId: id });
    await expect(create(b, { requestId: id, username: "another" })).rejects.toThrow("Invalid requestId");
    await expect(adminResetPassword(db, a.user, { userId: made.userId, requestId: id }, opts)).rejects.toThrow("Invalid requestId");
    await expect(setActive(a, made.userId, false, id)).rejects.toThrow("Invalid requestId");
    expect((await row(made.userId)).active).toBe(true);
    expect((await pg.query("SELECT 1 FROM users WHERE username = 'another'")).rows).toHaveLength(0);
    expect(await audits()).toHaveLength(1);
  });
  it("setActive: requestId ของ deactivate ใช้กับ activate ซ้ำได้ (กลุ่ม action เดียวกัน) แต่ผู้กระทำอื่นไม่ได้", async () => {
    const a = await actor("admin1");
    const b = await actor("admin2");
    const u = await seedUser(db, { username: "ward1", role: "ward", ward: icu });
    const id = rid();
    await setActive(a, u, false, id);
    expect(await setActive(a, u, false, id)).toEqual({ success: true, alreadyDone: true });
    await expect(setActive(b, u, false, id)).rejects.toThrow("Invalid requestId");
  });
});

describe("adminCreateUser: สำเร็จ", () => {
  it("ward: ผูกหอเดียว, ไม่มี user_wards, ได้รหัสชั่วคราวตามกฎและล็อกอินได้จริงพร้อมถูกบังคับเปลี่ยนรหัส", async () => {
    const a = await actor("admin1");
    const r = await create(a, { username: "nurse.1", fullName: "  พยาบาล ใหม่ ", company: " ร.พ.สมมติ " });
    const pw = temp(r);
    expect(r).toEqual({ success: true, userId: expect.any(Number), temporaryPassword: pw });
    expect(pw).toHaveLength(TEMP_PASSWORD_LENGTH);
    for (const ch of pw) expect(TEMP_PASSWORD_ALPHABET).toContain(ch);
    expect(await row(r.userId)).toMatchObject({ username: "nurse.1", role: "ward", role_raw: "ward", active: true, ward_id: icu, full_name: "พยาบาล ใหม่", company: "ร.พ.สมมติ", password_state: "bcrypt", prehash: true, must: true });
    expect(await userWards(r.userId)).toEqual([]);
    const ttlHours = Number((await pg.query<{ h: number }>("SELECT extract(epoch from (password_temp_expires_at - now()))/3600 AS h FROM users WHERE id = $1", [r.userId])).rows[0].h);
    expect(Math.round(ttlHours)).toBe(TEMP_PASSWORD_TTL_HOURS);
    expect(await login(db, "nurse.1", pw, opts)).toMatchObject({ success: true, user: { username: "nurse.1", role: "ward", ward: "ICU", mustChangePassword: true } });
  });

  it("technician: เขียน user_wards ครบ ไม่ตั้ง ward_id และเห็นหอที่ผูกเมื่อล็อกอิน", async () => {
    const a = await actor("admin1");
    const r = await create(a, { username: "tech.1", role: "technician", ward: undefined, wards: ["ICU", " wardb ", "ICU"], company: "บริษัทสมมติ" });
    expect(await userWards(r.userId)).toEqual([icu, wardB]);
    expect((await row(r.userId)).ward_id).toBeNull();
    const s = (await login(db, "tech.1", temp(r), opts)) as { sessionToken: string };
    expect((await getSessionUser(db, s.sessionToken))?.wards).toEqual(["ICU", "WardB"]);
  });

  it("admin: ไม่ผูกหอ ไม่มี user_wards", async () => {
    const a = await actor("admin1");
    const r = await create(a, { username: "admin.2", role: "admin", ward: undefined });
    expect(await row(r.userId)).toMatchObject({ role: "admin", ward_id: null });
    expect(await userWards(r.userId)).toEqual([]);
  });

  it("เขียน admin_audit 1 แถว (id = requestId, ผู้กระทำ, เป้าหมาย) เก็บค่าหลังโดยไม่มีรหัสหรือแฮช", async () => {
    const a = await actor("admin1");
    const id = rid();
    const r = await create(a, { requestId: id });
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, action: "user_create", actor_user_id: a.id, target_user_id: r.userId });
    expect(rows[0].changes).toEqual(expect.arrayContaining([{ field: "username", before: null, after: "newbie" }, { field: "role", before: null, after: "ward" }, { field: "ward", before: null, after: "ICU" }]));
    const text = JSON.stringify(rows[0]);
    for (const secret of [temp(r), String((await row(r.userId)).password_hash)]) expect(text).not.toContain(secret);
  });

  it("requestId ซ้ำ: ได้ผู้ใช้คนเดียว ครั้งที่สองได้ temporaryPassword null + alreadyDone และ userId เดิม", async () => {
    const a = await actor("admin1");
    const id = rid();
    const first = await create(a, { requestId: id });
    const second = await create(a, { requestId: id });
    expect(second).toEqual({ success: true, userId: first.userId, temporaryPassword: null, alreadyDone: true });
    expect((await pg.query("SELECT 1 FROM users WHERE username = 'newbie'")).rows).toHaveLength(1);
    expect(await audits()).toHaveLength(1);
    expect(await login(db, "newbie", temp(first), opts)).toMatchObject({ success: true }); // รหัสแรกยังใช้ได้ ไม่ถูกสร้างใหม่
  });

  it("requestId ไม่ใช่ UUID หรือไม่ส่ง → Invalid requestId และไม่สร้างผู้ใช้", async () => {
    const a = await actor("admin1");
    for (const requestId of [undefined, "", "abc", 7]) await expect(create(a, { requestId })).rejects.toThrow("Invalid requestId");
    expect((await pg.query("SELECT 1 FROM users WHERE username = 'newbie'")).rows).toHaveLength(0);
  });

  it("ล้มกลางทาง (เขียน audit ไม่ได้) → ย้อนทั้งหมด ไม่มีผู้ใช้ค้าง", async () => {
    const a = await actor("admin1");
    const broken: Db = { ...db, transaction: (fn) => db.transaction((tx) => fn({ query: (sql, p) => (/INSERT INTO admin_audit/.test(sql) ? Promise.reject(new Error("boom")) : tx.query(sql, p)) })) };
    await expect(adminCreateUser(broken, a.user, { username: "newbie", fullName: "ใหม่", role: "technician", wards: ["ICU"], requestId: rid() }, opts)).rejects.toThrow("boom");
    expect((await pg.query("SELECT 1 FROM users WHERE username = 'newbie'")).rows).toHaveLength(0);
    expect((await pg.query("SELECT 1 FROM user_wards")).rows).toHaveLength(0);
  });
});

describe("adminUpdateUser", () => {
  it("แก้ชื่อ/บริษัท/หอของ ward ได้ และ audit เก็บค่าก่อน/หลังเฉพาะที่เปลี่ยน", async () => {
    const a = await actor("admin1");
    const u = await seedUser(db, { username: "ward1", role: "ward", ward: icu, fullName: "ก่อน", company: "เดิม" });
    await update(a, u, { fullName: " หลัง ", company: "ใหม่", ward: "WardB" });
    expect(await row(u)).toMatchObject({ full_name: "หลัง", company: "ใหม่", ward_id: wardB });
    const [audit] = await audits();
    expect(audit).toMatchObject({ action: "user_update", actor_user_id: a.id, target_user_id: u });
    expect(audit.changes).toEqual(expect.arrayContaining([{ field: "fullName", before: "ก่อน", after: "หลัง" }, { field: "company", before: "เดิม", after: "ใหม่" }, { field: "ward", before: "ICU", after: "WardB" }]));
    expect(audit.changes).toHaveLength(3);
  });

  it("ไม่ส่งฟิลด์ไหน = ไม่เปลี่ยนฟิลด์นั้น; ไม่มีอะไรเปลี่ยน = สำเร็จโดยไม่เขียน audit", async () => {
    const a = await actor("admin1");
    const u = await seedUser(db, { username: "ward1", role: "ward", ward: icu, fullName: "คงเดิม", company: "บริษัท" });
    expect(await update(a, u, { fullName: "คงเดิม", ward: "ICU" })).toEqual({ success: true });
    expect(await row(u)).toMatchObject({ full_name: "คงเดิม", company: "บริษัท", ward_id: icu });
    expect(await audits()).toHaveLength(0);
  });

  it("technician → ward: ลบ user_wards ของคนนั้นและตั้ง ward_id (ต้องระบุ ward)", async () => {
    const a = await actor("admin1");
    const t = await seedUser(db, { username: "tech1", role: "technician" });
    await seedUserWards(db, t, [icu, wardB]);
    await expect(update(a, t, { role: "ward" })).rejects.toThrow("Ward is required");
    expect(await userWards(t)).toEqual([icu, wardB]);
    await update(a, t, { role: "ward", ward: "WardB" });
    expect(await row(t)).toMatchObject({ role: "ward", role_raw: "ward", ward_id: wardB });
    expect(await userWards(t)).toEqual([]);
  });

  it("ward → technician: ล้าง ward_id และเขียน user_wards (ต้องระบุ wards ≥ 1)", async () => {
    const a = await actor("admin1");
    const w = await seedUser(db, { username: "ward1", role: "ward", ward: icu });
    await expect(update(a, w, { role: "technician" })).rejects.toThrow("Technicians need at least one ward");
    await update(a, w, { role: "technician", wards: ["ICU", "WardB"] });
    expect(await row(w)).toMatchObject({ role: "technician", ward_id: null });
    expect(await userWards(w)).toEqual([icu, wardB]);
  });

  it("ward/technician → admin และ admin → ward ล้างการผูกหอเดิมให้ถูก", async () => {
    const a = await actor("admin1");
    const w = await seedUser(db, { username: "ward1", role: "ward", ward: icu });
    await update(a, w, { role: "admin" });
    expect(await row(w)).toMatchObject({ role: "admin", ward_id: null });
    await update(a, w, { role: "ward", ward: "ICU" });
    expect(await row(w)).toMatchObject({ role: "ward", ward_id: icu });
  });

  it("technician: แก้รายการหอ = แทนที่ทั้งชุด (เพิ่ม/ลบ) และห้ามเหลือ 0 หอ", async () => {
    const a = await actor("admin1");
    const t = await seedUser(db, { username: "tech1", role: "technician" });
    await seedUserWards(db, t, [icu]);
    await update(a, t, { wards: ["WardB"] });
    expect(await userWards(t)).toEqual([wardB]);
    await expect(update(a, t, { wards: [] })).rejects.toThrow("Technicians need at least one ward");
    await expect(update(a, t, { ward: "ICU" })).rejects.toThrow("Technicians use wards, not ward");
    expect(await userWards(t)).toEqual([wardB]);
  });

  it("ส่งฟิลด์หอที่ไม่ตรง role ปลายทาง → ปฏิเสธ; หอที่ไม่มี/ปิดแล้ว → Ward not found", async () => {
    const a = await actor("admin1");
    const w = await seedUser(db, { username: "ward1", role: "ward", ward: icu });
    await expect(update(a, w, { wards: ["ICU"] })).rejects.toThrow("Ward users have exactly one ward");
    await expect(update(a, w, { ward: "ไม่มี" })).rejects.toThrow("Ward not found");
    await pg.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [wardB]);
    await expect(update(a, w, { ward: "WardB" })).rejects.toThrow("Ward not found");
    const adm = await seedUser(db, { username: "admin2", role: "admin" });
    await expect(update(a, adm, { ward: "ICU" })).rejects.toThrow("Admins are not assigned to wards");
  });

  it("ลด role แอดมินที่ปิดอยู่ หรือแอดมินที่ยังมีแอดมินอื่นใช้งานอยู่ → ผ่าน", async () => {
    const a = await actor("admin1");
    const off = await seedUser(db, { username: "admin2", role: "admin", active: false });
    await expect(update(a, off, { role: "ward", ward: "ICU" })).resolves.toEqual({ success: true });
    const on = await seedUser(db, { username: "admin3", role: "admin" });
    await expect(update(a, on, { role: "ward", ward: "ICU" })).resolves.toEqual({ success: true });
  });

  it("แอดมินเปลี่ยน role ตัวเอง → Cannot change your own role or status (แก้ชื่อตัวเองได้)", async () => {
    const a = await actor("admin1");
    await actor("admin2");
    await expect(update(a, a.id, { role: "ward", ward: "ICU" })).rejects.toThrow("Cannot change your own role or status");
    await expect(update(a, a.id, { role: "technician", wards: ["ICU"] })).rejects.toThrow("Cannot change your own role or status");
    await expect(update(a, a.id, { fullName: "ชื่อใหม่ของฉัน" })).resolves.toEqual({ success: true });
    expect(await row(a.id)).toMatchObject({ role: "admin", full_name: "ชื่อใหม่ของฉัน" });
  });

  it("แอดมินคนสุดท้ายถูกลดโดยแอดมินอีกคนที่ข้อมูลใน session เก่าแล้ว (กรณีแข่งกัน) → Cannot remove the last admin", async () => {
    const a = await actor("admin1");
    const b = await actor("admin2");
    await update(a, b.id, { role: "ward", ward: "ICU" }); // a ลด b สำเร็จ เหลือ a คนเดียว
    await expect(update(b, a.id, { role: "ward", ward: "ICU" })).rejects.toThrow("Cannot remove the last admin"); // b ยังถือ session เก่า
    expect((await row(a.id)).role).toBe("admin");
  });

  it("ไม่พบผู้ใช้ / userId ไม่ถูกต้อง / ผู้ใช้ที่ถูกลบ → ปฏิเสธ", async () => {
    const a = await actor("admin1");
    await expect(update(a, 99999, { fullName: "x" })).rejects.toThrow("User not found");
    for (const bad of [undefined, "5", 1.5, -1, 0, null]) await expect(update(a, bad as number, { fullName: "x" })).rejects.toThrow("Invalid userId");
    const gone = await seedUser(db, { username: "gone1" });
    await pg.query("UPDATE users SET deleted_at = now() WHERE id = $1", [gone]);
    await expect(update(a, gone, { fullName: "x" })).rejects.toThrow("User not found");
  });

  it("requestId ซ้ำ ไม่ทำซ้ำ และมี audit แถวเดียว", async () => {
    const a = await actor("admin1");
    const u = await seedUser(db, { username: "ward1", role: "ward", ward: icu, fullName: "ก" });
    const id = rid();
    await adminUpdateUser(db, a.user, { userId: u, fullName: "ข", requestId: id });
    await pg.query("UPDATE users SET full_name = 'แก้นอกระบบ' WHERE id = $1", [u]);
    expect(await adminUpdateUser(db, a.user, { userId: u, fullName: "ข", requestId: id })).toEqual({ success: true, alreadyDone: true });
    expect((await row(u)).full_name).toBe("แก้นอกระบบ");
    expect(await audits()).toHaveLength(1);
  });
});

describe("adminSetUserActive", () => {
  it("ปิด: active=false + session ทั้งหมดของคนนั้นถูก revoke และเรียก API ได้ Unauthorized ทันที; คนอื่นไม่กระทบ", async () => {
    const a = await actor("admin1");
    const u = await actor("ward1", "ward", { ward: icu });
    const u2 = await createSession(db, u.id);
    const other = await actor("ward2", "ward", { ward: icu });
    expect(await dispatch(db, { action: "getWards", sessionToken: u.token })).toMatchObject({ success: true });
    expect(await setActive(a, u.id, false)).toEqual({ success: true });
    expect((await row(u.id)).active).toBe(false);
    expect(await sessionsOf(u.id)).toBe(0);
    for (const t of [u.token, u2]) expect(await dispatch(db, { action: "getWards", sessionToken: t })).toEqual({ success: false, message: "Unauthorized" });
    expect(await dispatch(db, { action: "getWards", sessionToken: other.token })).toMatchObject({ success: true });
    expect(await login(db, "ward1", "รหัสสมมติ-1", opts)).toEqual({ success: false, message: "User account is inactive" });
  });

  it("เปิดกลับ: token เก่ายังใช้ไม่ได้ แต่ล็อกอินใหม่ได้", async () => {
    const a = await actor("admin1");
    const u = await actor("ward1", "ward", { ward: icu });
    await setActive(a, u.id, false);
    await setActive(a, u.id, true);
    expect((await row(u.id)).active).toBe(true);
    expect(await dispatch(db, { action: "getWards", sessionToken: u.token })).toEqual({ success: false, message: "Unauthorized" });
    expect(await login(db, "ward1", "รหัสสมมติ-1", opts)).toMatchObject({ success: true });
  });

  it("เขียน audit user_deactivate / user_activate พร้อมค่าก่อน/หลัง; สถานะเดิมอยู่แล้ว = สำเร็จโดยไม่เขียน", async () => {
    const a = await actor("admin1");
    const u = await seedUser(db, { username: "ward1", role: "ward", ward: icu });
    await setActive(a, u, false);
    await setActive(a, u, false);
    await setActive(a, u, true);
    const rows = await audits();
    expect(rows.map((r) => r.action)).toEqual(["user_deactivate", "user_activate"]);
    expect(rows[0].changes).toEqual([{ field: "active", before: true, after: false }]);
    expect(rows[1]).toMatchObject({ actor_user_id: a.id, target_user_id: u });
  });

  it("ปิดแอดมินคนสุดท้าย → Cannot remove the last admin และไม่ revoke session", async () => {
    const a = await actor("admin1");
    const b = await actor("admin2");
    await setActive(a, b.id, false); // เหลือ a คนเดียว
    await expect(setActive(b, a.id, false)).rejects.toThrow("Cannot remove the last admin");
    expect((await row(a.id)).active).toBe(true);
    expect(await sessionsOf(a.id)).toBe(1);
  });

  it("แอดมินปิดตัวเอง → Cannot change your own role or status (แม้มีแอดมินอื่น)", async () => {
    const a = await actor("admin1");
    await actor("admin2");
    await expect(setActive(a, a.id, false)).rejects.toThrow("Cannot change your own role or status");
    expect((await row(a.id)).active).toBe(true);
  });

  it("ล้มกลางทาง → ย้อนทั้งหมด (ยังเปิดอยู่และ session ไม่ถูก revoke)", async () => {
    const a = await actor("admin1");
    const u = await actor("ward1", "ward", { ward: icu });
    const broken: Db = { ...db, transaction: (fn) => db.transaction((tx) => fn({ query: (sql, p) => (/INSERT INTO admin_audit/.test(sql) ? Promise.reject(new Error("boom")) : tx.query(sql, p)) })) };
    await expect(adminSetUserActive(broken, a.user, { userId: u.id, active: false, requestId: rid() })).rejects.toThrow("boom");
    expect((await row(u.id)).active).toBe(true);
    expect(await sessionsOf(u.id)).toBe(1);
  });

  it("active ต้องเป็น boolean จริง", async () => {
    const a = await actor("admin1");
    const u = await seedUser(db, { username: "ward1", role: "ward", ward: icu });
    for (const bad of [undefined, "false", 0, null]) await expect(adminSetUserActive(db, a.user, { userId: u, active: bad, requestId: rid() })).rejects.toThrow("Invalid active value");
  });
});

describe("adminResetPassword", () => {
  it("ได้รหัสชั่วคราวใหม่ที่ล็อกอินได้ (ต้องเปลี่ยนรหัส) รหัสเดิมใช้ไม่ได้ และ session เดิมถูก revoke ทั้งหมด", async () => {
    const a = await actor("admin1");
    const u = await actor("ward1", "ward", { ward: icu });
    const r = await reset(a, u.id);
    expect(r).toEqual({ success: true, temporaryPassword: expect.any(String) });
    expect(temp(r)).toHaveLength(TEMP_PASSWORD_LENGTH);
    expect(await sessionsOf(u.id)).toBe(0);
    expect(await dispatch(db, { action: "getWards", sessionToken: u.token })).toEqual({ success: false, message: "Unauthorized" });
    expect(await login(db, "ward1", "รหัสสมมติ-1", opts)).toEqual({ success: false, message: "Invalid credentials" });
    expect(await login(db, "ward1", temp(r), opts)).toMatchObject({ success: true, user: { mustChangePassword: true } });
    const ttl = Number((await pg.query<{ h: number }>("SELECT extract(epoch from (password_temp_expires_at - now()))/3600 AS h FROM users WHERE id = $1", [u.id])).rows[0].h);
    expect(Math.round(ttl)).toBe(TEMP_PASSWORD_TTL_HOURS);
  });

  it("ผู้ใช้ must_reset ที่นำเข้ามา → กลายเป็นรหัสชั่วคราวและล็อกอินได้; ผู้ใช้ legacy_sha256 → กลายเป็น bcrypt ชั่วคราว", async () => {
    const a = await actor("admin1");
    const imp = await seedUser(db, { username: "imp1", role: "ward", ward: icu, state: "must_reset" });
    const old = await seedUser(db, { username: "old1", role: "ward", ward: icu, state: "legacy_sha256", password: "เดิม-ลับ" });
    const r1 = await reset(a, imp);
    const r2 = await reset(a, old);
    expect(await row(imp)).toMatchObject({ password_state: "bcrypt", prehash: true, must: true });
    expect(await row(old)).toMatchObject({ password_state: "bcrypt", prehash: true, must: true });
    expect((await pg.query<{ legacy_sha256: string | null }>("SELECT legacy_sha256 FROM users WHERE id = $1", [old])).rows[0].legacy_sha256).toBeNull();
    expect(await login(db, "imp1", temp(r1), opts)).toMatchObject({ success: true });
    expect(await login(db, "old1", "เดิม-ลับ", opts)).toEqual({ success: false, message: "Invalid credentials" });
    expect(await login(db, "old1", temp(r2), opts)).toMatchObject({ success: true });
  });

  it("รีเซ็ตซ้ำด้วย requestId เดิม → temporaryPassword null + alreadyDone, ไม่สร้างรหัสใหม่ และรหัสแรกยังใช้ได้", async () => {
    const a = await actor("admin1");
    const u = await seedUser(db, { username: "ward1", role: "ward", ward: icu });
    const id = rid();
    const first = await reset(a, u, id);
    const hash = (await row(u)).password_hash;
    expect(await reset(a, u, id)).toEqual({ success: true, temporaryPassword: null, alreadyDone: true });
    expect((await row(u)).password_hash).toBe(hash);
    expect(await login(db, "ward1", temp(first), opts)).toMatchObject({ success: true });
    expect(await audits()).toHaveLength(1);
  });

  it("เขียน audit user_reset_password โดยไม่มีรหัส/แฮช; ผู้ใช้ที่ไม่มี/ถูกลบ → User not found", async () => {
    const a = await actor("admin1");
    const u = await seedUser(db, { username: "ward1", role: "ward", ward: icu });
    const r = await reset(a, u);
    const [audit] = await audits();
    expect(audit).toMatchObject({ action: "user_reset_password", actor_user_id: a.id, target_user_id: u });
    for (const secret of [temp(r), String((await row(u)).password_hash)]) expect(JSON.stringify(audit)).not.toContain(secret);
    await expect(reset(a, 99999)).rejects.toThrow("User not found");
  });
});

describe("แอดมิน 2 คนลดสิทธิ์กันพร้อมกัน", () => {
  // PGlite ต่อได้ทีละ connection จึงสั่งพร้อมกันแล้วถูกจัดคิวเรียงกัน — ตรวจ "ผลลัพธ์" ที่ lock ต้องรับประกัน (ผ่านแค่ 1 คำขอ เหลือแอดมิน 1 คน)
  // การแข่งกันจริงข้าม connection ตรวจบน Neon branch preview ในงาน C1
  it("ต่างฝ่ายต่างลดอีกฝ่าย → ผ่านแค่ 1 คำขอ และเหลือแอดมินที่ใช้งาน 1 คนเสมอ", async () => {
    const a = await actor("admin1");
    const b = await actor("admin2");
    const results = await Promise.allSettled([
      adminUpdateUser(db, a.user, { userId: b.id, role: "ward", ward: "ICU", requestId: rid() }),
      adminUpdateUser(db, b.user, { userId: a.id, role: "ward", ward: "ICU", requestId: rid() }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(String(failed?.reason)).toContain("Cannot remove the last admin");
    const admins = await pg.query("SELECT 1 FROM users WHERE role = 'admin' AND active");
    expect(admins.rows).toHaveLength(1);
  });

  it("ต่างฝ่ายต่างปิดอีกฝ่าย → ผ่านแค่ 1 คำขอ", async () => {
    const a = await actor("admin1");
    const b = await actor("admin2");
    const results = await Promise.allSettled([setActive(a, b.id, false), setActive(b, a.id, false)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await pg.query("SELECT 1 FROM users WHERE role = 'admin' AND active")).rows).toHaveLength(1);
  });
});

describe("ไม่พิมพ์รหัสลง log และ error ไม่รั่วรหัส", () => {
  it("console.* ตลอดการสร้าง/รีเซ็ต/ล้มเหลว ไม่มีรหัสชั่วคราว; ข้อความ error ไม่มีรหัส", async () => {
    const spies = (["error", "log", "warn", "info", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const a = await actor("admin1");
    const r = await create(a, {});
    const r2 = await reset(a, r.userId);
    await dispatch(db, { action: "adminCreateUser", sessionToken: a.token, username: "newbie", fullName: "ซ้ำ", role: "ward", ward: "ICU", requestId: rid() }); // ซ้ำ → error ของโดเมน
    const printed = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    for (const secret of [temp(r), temp(r2), String((await row(r.userId)).password_hash)]) expect(printed).not.toContain(secret);
  });

  it("ผลลัพธ์ของ adminListUsers/adminUpdateUser/adminSetUserActive ไม่มีรหัสชั่วคราวหรือแฮช", async () => {
    const a = await actor("admin1");
    const r = await create(a, {});
    const outs = [await adminListUsers(db, a.user), await update(a, r.userId, { fullName: "ใหม่" }), await setActive(a, r.userId, false)];
    for (const o of outs) expect(JSON.stringify(o)).not.toContain(temp(r));
  });
});
