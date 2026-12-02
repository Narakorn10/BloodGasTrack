// ข้อมูลทั้งหมดเป็นค่าสมมติ รันบน PGlite ไม่ต่อ Neon
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import bcrypt from "bcryptjs";
import type { Db } from "./db";
import { createSession, getSessionUser, sha256Hex, type SessionUser } from "./auth";
import { dispatch } from "./rpc";
import { login, MAX_FAILED_ATTEMPTS } from "./actions/login";
import { changePasswordForUser } from "./actions/change-password";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./admin/policy";
import { newServerDb } from "@/test/pglite-db";
import { prehashed, seedUser, sha256 } from "@/test/seed";

let pg: PGlite;
let db: Db;
const opts = { bcryptCost: 4 }; // เทสต์ใช้ cost ต่ำเพื่อให้เร็ว (ใช้งานจริง 12)
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
}, 60_000);
afterEach(async () => {
  vi.restoreAllMocks();
  await pg.close();
});

const CURRENT = "รหัสเดิม-สมมติ-1";
const NEXT = "รหัสใหม่-สมมติ-2";
let n = 0;
const rid = () => `10000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

type Who = { userId: number; user: SessionUser; token: string };
async function who(username: string, o: Partial<Parameters<typeof seedUser>[1]> = {}): Promise<Who> {
  const userId = await seedUser(db, { username, password: CURRENT, role: "ward", ...o });
  const token = await createSession(db, userId);
  const user = (await getSessionUser(db, token)) as SessionUser;
  return { userId, user, token };
}
const change = (w: Who, body: Record<string, unknown>) =>
  changePasswordForUser(db, w.user, { currentPassword: CURRENT, newPassword: NEXT, requestId: rid(), sessionToken: w.token, ...body }, opts);
const userRow = async (id: number): Promise<Record<string, unknown>> =>
  (await pg.query("SELECT password_state, password_hash, legacy_sha256, password_must_change AS must, password_temp_expires_at AS exp, password_prehash AS prehash FROM users WHERE id = $1", [id])).rows[0] as Record<string, unknown>;

describe("changePassword: สำเร็จ", () => {
  it("ตั้งรหัสใหม่เป็น bcrypt, ล้างสถานะชั่วคราว, ล็อกอินด้วยรหัสใหม่ได้ และรหัสเดิมใช้ไม่ได้", async () => {
    const w = await who("nurse1");
    expect(await change(w, {})).toEqual({ success: true });
    const r = await userRow(w.userId);
    expect(r).toMatchObject({ password_state: "bcrypt", must: false, exp: null });
    // รหัสใหม่เก็บแบบ pre-hash (0004): bcrypt ของ base64(sha256(รหัส)) ไม่ใช่รหัสตรง ๆ
    expect(r.prehash).toBe(true);
    expect(await bcrypt.compare(prehashed(NEXT), String(r.password_hash))).toBe(true);
    expect(await bcrypt.compare(NEXT, String(r.password_hash))).toBe(false);
    expect(await login(db, "nurse1", NEXT, opts)).toMatchObject({ success: true });
    expect(await login(db, "nurse1", CURRENT, opts)).toEqual({ success: false, message: "Invalid credentials" });
  });

  it("รหัสชั่วคราว: เปลี่ยนแล้วหมดสถานะบังคับเปลี่ยน และ session ปัจจุบันเรียก API อื่นได้", async () => {
    const w = await who("nurse1", { tempMinutes: 60 });
    expect(w.user.mustChangePassword).toBe(true);
    await change(w, {});
    expect((await getSessionUser(db, w.token))?.mustChangePassword).toBe(false);
    expect(await dispatch(db, { action: "getWards", sessionToken: w.token })).toMatchObject({ success: true });
    expect(await userRow(w.userId)).toMatchObject({ must: false, exp: null });
  });

  it("revoke session อื่นของผู้ใช้นั้น เก็บ session ปัจจุบันไว้ และไม่แตะผู้ใช้อื่น", async () => {
    const w = await who("nurse1");
    const other = await createSession(db, w.userId);
    const stranger = await who("nurse2");
    await change(w, {});
    expect(await getSessionUser(db, w.token)).not.toBeNull();
    expect(await getSessionUser(db, other)).toBeNull();
    expect(await getSessionUser(db, stranger.token)).not.toBeNull();
  });

  it("ผู้ใช้ legacy_sha256 เปลี่ยนรหัสเองได้ (รหัสปัจจุบันเทียบแบบ SHA-256) และกลายเป็น bcrypt", async () => {
    const w = await who("old1", { state: "legacy_sha256" });
    expect((await userRow(w.userId)).legacy_sha256).toBe(sha256(CURRENT));
    expect(await change(w, {})).toEqual({ success: true });
    expect(await userRow(w.userId)).toMatchObject({ password_state: "bcrypt", legacy_sha256: null });
    expect(await login(db, "old1", NEXT, opts)).toMatchObject({ success: true });
  });

  it("ทุก role เปลี่ยนรหัสตัวเองได้", async () => {
    for (const role of ["admin", "technician", "ward"] as const) {
      const w = await who(`u-${role}`, { role });
      expect(await change(w, {}), role).toEqual({ success: true });
    }
  });

  it("เขียน admin_audit แถวเดียว action self_change_password โดย id = requestId และ changes ไม่มีรหัส/แฮช", async () => {
    const w = await who("nurse1");
    const id = rid();
    await change(w, { requestId: id });
    const rows = (await pg.query("SELECT id, actor_user_id, action, target_user_id, changes FROM admin_audit")).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, actor_user_id: w.userId, action: "self_change_password", target_user_id: w.userId });
    const text = JSON.stringify(rows[0]);
    for (const secret of [CURRENT, NEXT, String((await userRow(w.userId)).password_hash), sha256(CURRENT)]) expect(text).not.toContain(secret);
  });

  it("requestId ซ้ำ: ตอบ success โดยไม่เขียนซ้ำ ไม่เปลี่ยนรหัสอีก และมี audit แถวเดียว", async () => {
    const w = await who("nurse1");
    const id = rid();
    await change(w, { requestId: id });
    const hashAfterFirst = (await userRow(w.userId)).password_hash;
    expect(await change(w, { requestId: id, currentPassword: NEXT, newPassword: "อีกรหัส-3" })).toEqual({ success: true });
    expect((await userRow(w.userId)).password_hash).toBe(hashAfterFirst);
    expect((await pg.query("SELECT 1 FROM admin_audit")).rows).toHaveLength(1);
  });
});

describe("changePassword: ปฏิเสธ", () => {
  it("รหัสปัจจุบันผิด → Invalid credentials, ไม่เปลี่ยนอะไร, ไม่มี audit, และนับใน login_attempts", async () => {
    const w = await who("nurse1");
    const before = await userRow(w.userId);
    await expect(change(w, { currentPassword: "ผิด" })).rejects.toThrow("Invalid credentials");
    expect(await userRow(w.userId)).toEqual(before);
    expect((await pg.query("SELECT 1 FROM admin_audit")).rows).toHaveLength(0);
    const att = await pg.query("SELECT success FROM login_attempts WHERE username_key = 'nurse1'");
    expect(att.rows).toEqual([{ success: false }]);
  });

  it("เดารหัสปัจจุบันผิดครบ 5 ครั้งแล้วถูกล็อก แม้ครั้งที่ 6 ใส่รหัสถูก (ไม่ลดข้ามการจำกัดของ login)", async () => {
    const w = await who("nurse1");
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) await expect(change(w, { currentPassword: `ผิด${i}` })).rejects.toThrow("Invalid credentials");
    await expect(change(w, {})).rejects.toThrow("Too many login attempts, please try again later");
    expect(await login(db, "nurse1", CURRENT, opts)).toEqual({ success: false, message: "Too many login attempts, please try again later" });
  });

  it("รหัสปัจจุบันถูกล้างตัวนับความผิดพลาดเหมือนล็อกอินสำเร็จ", async () => {
    const w = await who("nurse1");
    for (let i = 0; i < MAX_FAILED_ATTEMPTS - 1; i++) await expect(change(w, { currentPassword: `ผิด${i}` })).rejects.toThrow();
    await change(w, {});
    await expect(change(w, { currentPassword: "ผิดอีก", newPassword: "รหัสอื่น-9" })).rejects.toThrow("Invalid credentials");
  });

  const reasons: Array<[string, string, string]> = [
    ["สั้นกว่าขั้นต่ำ", "a".repeat(PASSWORD_MIN_LENGTH - 1), `Password must be at least ${PASSWORD_MIN_LENGTH} characters`],
    ["ยาวกว่าสูงสุด", "a".repeat(PASSWORD_MAX_LENGTH + 1), `Password must be at most ${PASSWORD_MAX_LENGTH} characters`],
    ["ช่องว่างล้วน", " ".repeat(PASSWORD_MIN_LENGTH + 2), "Password must not be blank"],
    ["เหมือนชื่อผู้ใช้", "nurse1", "Password must not be the same as the username"],
    ["เหมือนชื่อผู้ใช้ (ตัวพิมพ์ต่าง)", "NuRsE1", "Password must not be the same as the username"],
    ["เหมือนรหัสเดิม", CURRENT, "New password must be different from the current password"],
  ];
  it.each(reasons)("รหัสใหม่%s → ข้อความเฉพาะกรณี และไม่เปลี่ยนอะไร", async (_name, newPassword, message) => {
    const w = await who("nurse1");
    const before = await userRow(w.userId);
    await expect(change(w, { newPassword })).rejects.toThrow(message);
    expect(await userRow(w.userId)).toEqual(before);
  });

  it("รหัสใหม่ยาวพอดีขั้นต่ำและสูงสุดผ่าน", async () => {
    const w = await who("nurse1");
    await change(w, { newPassword: "a".repeat(PASSWORD_MIN_LENGTH) });
    await expect(change(w, { currentPassword: "a".repeat(PASSWORD_MIN_LENGTH), newPassword: "b".repeat(PASSWORD_MAX_LENGTH) })).resolves.toEqual({ success: true });
  });

  it("ชนิดข้อมูลผิด/ไม่มี requestId ที่ถูกรูป → ปฏิเสธ", async () => {
    const w = await who("nurse1");
    for (const bad of [undefined, null, 12345, {}, ["x"]]) {
      await expect(change(w, { newPassword: bad })).rejects.toThrow();
      await expect(change(w, { currentPassword: bad })).rejects.toThrow("Invalid credentials");
    }
    await expect(change(w, { requestId: "not-a-uuid" })).rejects.toThrow("Invalid requestId");
    await expect(change(w, { requestId: undefined })).rejects.toThrow("Invalid requestId");
  });

  it("รหัสชั่วคราวที่หมดอายุแล้ว (session เปิดไว้ก่อนหมดเวลา) → Temporary password expired", async () => {
    const w = await who("nurse1", { tempMinutes: 5 });
    await pg.query("UPDATE users SET password_temp_expires_at = now() - interval '1 minute' WHERE id = $1", [w.userId]);
    await expect(change(w, {})).rejects.toThrow("Temporary password expired");
    expect((await userRow(w.userId)).must).toBe(true);
  });
});

describe("รหัสยาว: pre-hash ทำให้ทุกตัวอักษรถูกใช้ตรวจจริง (ไม่ถูก bcrypt ตัดที่ 72 ไบต์)", () => {
  const THAI_30 = "กขคงจฉชซฌญ".repeat(3).slice(0, 30); // ไทย 30 ตัว = 90 ไบต์
  const ASCII_100 = "pw-" + "x".repeat(96) + "-end"; // 103 ไบต์
  const cases: Array<[string, string]> = [
    ["ไทย 30 ตัว (90 ไบต์)", THAI_30],
    ["ASCII 103 ไบต์", ASCII_100],
    ["ASCII 73 ไบต์ (เกิน 72 ไป 1)", "y".repeat(72) + "Z"],
    ["ไทย 25 ตัว (75 ไบต์)", "ก".repeat(25)],
    ["ยาวสูงสุด 128 ตัวอักษร", "q".repeat(PASSWORD_MAX_LENGTH)],
  ];
  it.each(cases)("ตั้ง%s ได้ ล็อกอินด้วยรหัสเต็มได้ และรหัสที่ต่างกันที่ท้ายสุดต้องไม่ผ่าน", async (_n, pw) => {
    const w = await who("nurse1");
    expect(await change(w, { newPassword: pw })).toEqual({ success: true });
    expect(await login(db, "nurse1", pw, opts)).toMatchObject({ success: true });
    const lastCharChanged = pw.slice(0, -1) + (pw.endsWith("Z") ? "Y" : "Z");
    expect(await login(db, "nurse1", lastCharChanged, opts)).toEqual({ success: false, message: "Invalid credentials" });
    expect(await login(db, "nurse1", pw.slice(0, Math.floor(pw.length / 2)), opts)).toEqual({ success: false, message: "Invalid credentials" });
  });

  it("ผู้ใช้ที่ตั้งรหัสยาวแล้วเปลี่ยนต่อได้: รหัสปัจจุบันต้องตรงทั้งสตริง; รหัสใหม่ที่ต่างแค่ท้าย ไม่ถือว่าซ้ำรหัสเดิม", async () => {
    const w = await who("nurse1");
    const long = "z".repeat(80) + "1";
    await change(w, { newPassword: long });
    await expect(change(w, { currentPassword: "z".repeat(80) + "2", newPassword: NEXT })).rejects.toThrow("Invalid credentials");
    await expect(change(w, { currentPassword: long, newPassword: long })).rejects.toThrow("New password must be different from the current password");
    await expect(change(w, { currentPassword: long, newPassword: "z".repeat(80) + "2" })).resolves.toEqual({ success: true });
  });

  it("เกิน 128 ตัวอักษรยังถูกปฏิเสธด้วยข้อความเฉพาะ (กฎเดิมคงอยู่)", async () => {
    const w = await who("nurse1");
    await expect(change(w, { newPassword: "a".repeat(PASSWORD_MAX_LENGTH + 1) })).rejects.toThrow(`Password must be at most ${PASSWORD_MAX_LENGTH} characters`);
  });
});

describe("ผู้ใช้เดิม (bcrypt ตรง ๆ / legacy_sha256) ล็อกอินและเปลี่ยนรหัสได้ต่อ", () => {
  it("bcrypt ตรง ๆ (password_prehash = false): ล็อกอินได้ และเปลี่ยนรหัสแล้วกลายเป็น pre-hash", async () => {
    const w = await who("old1");
    expect((await userRow(w.userId)).prehash).toBe(false);
    expect(await login(db, "old1", CURRENT, opts)).toMatchObject({ success: true });
    await change(w, {});
    expect((await userRow(w.userId)).prehash).toBe(true);
  });

  it("bcrypt ตรง ๆ ที่รหัสยาวเกิน 72 ไบต์: ล็อกอินแบบเดิมได้ (พฤติกรรมเดิมไม่เปลี่ยน)", async () => {
    const longOld = "o".repeat(80);
    await seedUser(db, { username: "old2", password: longOld });
    expect(await login(db, "old2", longOld, opts)).toMatchObject({ success: true });
  });

  it("เปลี่ยนรหัสของผู้ใช้ pre-hash ที่มีอยู่แล้วได้ (ตรวจรหัสปัจจุบันแบบ pre-hash)", async () => {
    const w = await who("pre1", { prehash: true });
    expect(await login(db, "pre1", CURRENT, opts)).toMatchObject({ success: true });
    await expect(change(w, { currentPassword: "ผิด" })).rejects.toThrow("Invalid credentials");
    await expect(change(w, {})).resolves.toEqual({ success: true });
  });

  it("legacy_sha256 เปลี่ยนรหัสเองแล้วเป็น bcrypt + pre-hash", async () => {
    const w = await who("leg1", { state: "legacy_sha256" });
    await change(w, {});
    expect(await userRow(w.userId)).toMatchObject({ password_state: "bcrypt", prehash: true });
  });
});

describe("requestId ต้องผูกกับผู้กระทำ + action", () => {
  const seedAudit = async (id: string, actor: number, action: string) =>
    pg.query("INSERT INTO admin_audit(id, actor_user_id, action) VALUES ($1, $2, $3)", [id, actor, action]);

  it("requestId ที่เป็นของ action อื่นของผู้ใช้เดิม หรือของผู้ใช้อื่น → Invalid requestId, ไม่เปลี่ยนรหัส, ไม่นับครั้งผิด", async () => {
    const w = await who("nurse1");
    const other = await who("nurse2");
    const before = await userRow(w.userId);
    const mine = rid();
    const theirs = rid();
    await seedAudit(mine, w.userId, "user_update");
    await seedAudit(theirs, other.userId, "self_change_password");
    for (const requestId of [mine, theirs]) await expect(change(w, { requestId })).rejects.toThrow("Invalid requestId");
    expect(await userRow(w.userId)).toEqual(before);
    expect(await login(db, "nurse1", CURRENT, opts)).toMatchObject({ success: true });
    expect((await pg.query("SELECT 1 FROM login_attempts WHERE success = false")).rows).toHaveLength(0);
  });

  it("requestId ของ self_change_password ของตัวเองยังคืน success (ส่งซ้ำ) ได้", async () => {
    const w = await who("nurse1");
    const id = rid();
    await change(w, { requestId: id });
    expect(await change(w, { requestId: id })).toEqual({ success: true });
  });
});

describe("rpc: session ที่ต้องเปลี่ยนรหัสใช้ได้แค่ changePassword กับ logout", () => {
  it("action อื่นทั้งหมดได้ Password change required (ไม่ใช่ Unauthorized)", async () => {
    const w = await who("nurse1", { tempMinutes: 60 });
    for (const action of ["getWards", "getLastRecord", "getWardDataBatch", "getLogs", "saveRecord", "saveServiceReport"]) {
      expect(await dispatch(db, { action, sessionToken: w.token }), action).toEqual({ success: false, message: "Password change required" });
    }
  });

  it("changePassword ผ่าน dispatch ได้ แล้วเรียก getWards ต่อได้", async () => {
    const w = await who("nurse1", { tempMinutes: 60 });
    // ค่า bcrypt cost ใช้งานจริง (12) ผ่าน dispatch จึงมีรหัสชั่วคราวที่ตรงกับ hash cost 4 ของ seed — bcrypt เทียบได้ทุก cost
    const res = await dispatch(db, { action: "changePassword", sessionToken: w.token, currentPassword: CURRENT, newPassword: NEXT, requestId: rid() });
    expect(res).toEqual({ success: true });
    expect(await dispatch(db, { action: "getWards", sessionToken: w.token })).toMatchObject({ success: true });
  }, 30_000);

  it("logout ผ่านได้ขณะต้องเปลี่ยนรหัส", async () => {
    const w = await who("nurse1", { tempMinutes: 60 });
    expect(await dispatch(db, { action: "logout", sessionToken: w.token })).toEqual({ success: true });
  });

  it("changePassword ต้องมี session (ไม่มี token → Unauthorized)", async () => {
    expect(await dispatch(db, { action: "changePassword", currentPassword: "x", newPassword: "yyyy", requestId: rid() })).toEqual({ success: false, message: "Unauthorized" });
  });

  it("ผู้ใช้ปกติ (ไม่ต้องเปลี่ยนรหัส) เรียก action อื่นได้ตามเดิม", async () => {
    const w = await who("nurse1");
    expect(await dispatch(db, { action: "getWards", sessionToken: w.token })).toMatchObject({ success: true });
  });
});

describe("ไม่พิมพ์รหัสลง log", () => {
  it("console.error/log/warn/info ตลอด changePassword (สำเร็จ ผิด เข้า dispatch) ไม่มีรหัสที่ใช้ในเทสต์", async () => {
    const spies = (["error", "log", "warn", "info", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const w = await who("nurse1");
    await expect(change(w, { currentPassword: "ผิด-ลับ-77" })).rejects.toThrow();
    await expect(change(w, { newPassword: "ลับ" })).rejects.toThrow();
    await change(w, {});
    await dispatch(db, { action: "changePassword", sessionToken: w.token, currentPassword: "ผิด-ลับ-88", newPassword: "ใหม่-ลับ-99", requestId: rid() });
    const printed = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    for (const secret of [CURRENT, NEXT, "ผิด-ลับ-77", "ผิด-ลับ-88", "ใหม่-ลับ-99", sha256(CURRENT), sha256Hex(NEXT)]) expect(printed).not.toContain(secret);
  });
});

describe("changePassword: ไม่มีคำขอขัดกันกลางทาง", () => {
  it("ถ้าเขียนล้มกลางทาง ย้อนทั้งหมด (รหัสเดิมยังใช้ได้ session อื่นไม่ถูก revoke)", async () => {
    const w = await who("nurse1");
    const other = await createSession(db, w.userId);
    const broken: Db = { ...db, transaction: (fn) => db.transaction(async (tx) => fn({ query: (sql, p) => (/INSERT INTO admin_audit/.test(sql) ? Promise.reject(new Error("boom")) : tx.query(sql, p)) })) };
    await expect(changePasswordForUser(broken, w.user, { currentPassword: CURRENT, newPassword: NEXT, requestId: rid(), sessionToken: w.token }, opts)).rejects.toThrow("boom");
    expect(await login(db, "nurse1", CURRENT, opts)).toMatchObject({ success: true });
    expect(await getSessionUser(db, other)).not.toBeNull();
  });
});
