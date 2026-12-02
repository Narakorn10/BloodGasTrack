import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import bcrypt from "bcryptjs";
import type { Db } from "./db";
import { login } from "./actions/login";
import { dispatch } from "./rpc";
import { createSession, getSessionUser, SESSION_TTL_SECONDS } from "./auth";
import { newServerDb } from "@/test/pglite-db";
import { prehashed, seedUser, seedUserWards, seedWard, sha256 } from "@/test/seed";

let pg: PGlite;
let db: Db;
const opts = { bcryptCost: 4 }; // เทสต์ใช้ cost ต่ำเพื่อให้เร็ว (ใช้งานจริง 12)
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
});
afterEach(() => pg.close());

const row = async (username: string) =>
  (await db.query("SELECT password_state, password_hash, legacy_sha256, password_prehash FROM users WHERE username = $1", [username])).rows[0];

describe("login: ใช้รหัสเดิม (SHA-256) ได้แล้วอัปเกรดเป็น bcrypt", () => {
  it("legacy_sha256 ล็อกอินด้วยรหัสจริงผ่าน และแถวกลายเป็น bcrypt + legacy_sha256 เป็น NULL", async () => {
    const wid = await seedWard(db, "WardA");
    await seedUser(db, { username: "nurse1", password: "ทดสอบ123", state: "legacy_sha256", ward: wid, role: "ward", fullName: "พยาบาลสมมติ", company: "" });
    const res = await login(db, "nurse1", "ทดสอบ123", opts);
    expect(res).toMatchObject({ success: true, user: { username: "nurse1", fullName: "พยาบาลสมมติ", role: "ward", ward: "WardA", company: "" } });
    expect((res as { sessionToken: string }).sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const r = await row("nurse1");
    expect(r.password_state).toBe("bcrypt");
    expect(r.legacy_sha256).toBeNull();
    // อัปเกรดจาก SHA-256 เก็บแบบ pre-hash (0004)
    expect(r.password_prehash).toBe(true);
    expect(await bcrypt.compare(prehashed("ทดสอบ123"), String(r.password_hash))).toBe(true);
    // ล็อกอินครั้งถัดไปใช้ bcrypt
    expect(await login(db, "nurse1", "ทดสอบ123", opts)).toMatchObject({ success: true });
  });
  it("ส่งตัวแฮช 64 ตัวมาเป็นรหัส -> ไม่ผ่าน และไม่อัปเกรดแถว (เทียบเทสต์ S2)", async () => {
    await seedUser(db, { username: "nurse1", password: "ทดสอบ123", state: "legacy_sha256" });
    expect(await login(db, "nurse1", sha256("ทดสอบ123"), opts)).toEqual({ success: false, message: "Invalid credentials" });
    expect((await row("nurse1")).password_state).toBe("legacy_sha256");
  });
  it("รหัสผิด -> Invalid credentials ไม่อัปเกรด", async () => {
    await seedUser(db, { username: "nurse1", password: "ถูก", state: "legacy_sha256" });
    expect(await login(db, "nurse1", "ผิด", opts)).toEqual({ success: false, message: "Invalid credentials" });
    expect((await row("nurse1")).password_state).toBe("legacy_sha256");
  });
});

describe("login: ข้อความและกฎตาม Code.js:405-416", () => {
  beforeEach(async () => {
    await seedUser(db, { username: "nurse1", password: "pw1" });
  });
  it("รหัสว่าง / ช่องว่างล้วน / ไม่ใช่ string / ชื่อว่าง -> Invalid credentials", async () => {
    for (const p of ["", "   ", 0, false, null, undefined, { a: 1 }]) {
      expect(await login(db, "nurse1", p, opts)).toEqual({ success: false, message: "Invalid credentials" });
    }
    expect(await login(db, "  ", "pw1", opts)).toEqual({ success: false, message: "Invalid credentials" });
    expect(await login(db, undefined, "pw1", opts)).toEqual({ success: false, message: "Invalid credentials" });
  });
  it("ไม่มีผู้ใช้นี้ -> Invalid credentials", async () => {
    expect(await login(db, "ghost", "pw1", opts)).toEqual({ success: false, message: "Invalid credentials" });
  });
  it("active=false -> User account is inactive", async () => {
    await seedUser(db, { username: "old1", password: "pw1", active: false });
    expect(await login(db, "old1", "pw1", opts)).toEqual({ success: false, message: "User account is inactive" });
  });
  it("must_reset -> Password reset required", async () => {
    await seedUser(db, { username: "new1", state: "must_reset" });
    expect(await login(db, "new1", "anything", opts)).toEqual({ success: false, message: "Password reset required" });
  });
  it("ชื่อผู้ใช้ไม่สนตัวพิมพ์และช่องว่างหัวท้าย; ชื่อที่ส่งกลับเป็นชื่อที่เก็บในฐาน", async () => {
    const res = await login(db, "  NURSE1 ", "pw1", opts);
    expect(res).toMatchObject({ success: true, user: { username: "nurse1" } });
  });
  it("รหัสไม่ถูกตัดช่องว่างก่อนเทียบ (ตัดเฉพาะตอนเช็กว่าว่าง)", async () => {
    expect(await login(db, "nurse1", " pw1", opts)).toMatchObject({ success: false });
  });
  it("ไม่มีรหัสหรือแฮชปรากฏในผลลัพธ์", async () => {
    // mustChangePassword เป็นธงจริง/เท็จ ไม่ใช่รหัส (ชื่อคีย์มีคำว่า password จึงตัดออกก่อนตรวจ)
    const res = JSON.stringify(await login(db, "nurse1", "pw1", opts)).replace('"mustChangePassword":false', "");
    expect(res).not.toMatch(/password|\$2[aby]\$|[0-9a-f]{64}/i);
  });
});

describe("login: จำกัดการเดารหัส (5 ครั้งผิดใน 15 นาที)", () => {
  beforeEach(async () => {
    await seedUser(db, { username: "nurse1", password: "pw1" });
  });
  it("ผิด 5 ครั้งแล้ว ครั้งที่ 6 ถูกปฏิเสธ แม้รหัสถูก", async () => {
    for (let i = 0; i < 5; i++) await login(db, "nurse1", "bad", opts);
    const res = await login(db, "nurse1", "pw1", opts);
    expect(res).toMatchObject({ success: false });
    expect((res as { message: string }).message).toMatch(/Too many/);
  });
  it("ผิดแค่ 4 ครั้ง ยังล็อกอินได้ และการล็อกอินสำเร็จล้างตัวนับ", async () => {
    for (let i = 0; i < 4; i++) await login(db, "nurse1", "bad", opts);
    expect(await login(db, "nurse1", "pw1", opts)).toMatchObject({ success: true });
    for (let i = 0; i < 4; i++) await login(db, "nurse1", "bad", opts);
    expect(await login(db, "nurse1", "pw1", opts)).toMatchObject({ success: true });
  });
  it("ครบ 15 นาทีแล้วลองได้อีก", async () => {
    for (let i = 0; i < 5; i++) await login(db, "nurse1", "bad", opts);
    await db.query("UPDATE login_attempts SET attempted_at = now() - interval '16 minutes'");
    expect(await login(db, "nurse1", "pw1", opts)).toMatchObject({ success: true });
  });
  it("นับแยกตามผู้ใช้ และนับชื่อที่ไม่มีอยู่จริงด้วย (ตัวพิมพ์/ช่องว่างไม่ช่วยเลี่ยง)", async () => {
    await seedUser(db, { username: "other1", password: "pw2" });
    for (const name of ["nurse1", " NURSE1", "Nurse1 ", "nurse1", "nurse1"]) await login(db, name, "bad", opts);
    expect(await login(db, "other1", "pw2", opts)).toMatchObject({ success: true });
    expect(await login(db, "nurse1", "pw1", opts)).toMatchObject({ success: false });
  });
});

describe("session: เก็บแค่ token_sha256 อายุ 8 ชั่วโมง", () => {
  it("SESSION_TTL_SECONDS = 8 ชั่วโมง (เท่า Code.js)", () => expect(SESSION_TTL_SECONDS).toBe(8 * 3600));

  it("token ที่ออกให้ใช้ได้ ในฐานมีแต่แฮช ไม่มี token ดิบ และหมดอายุ ~8 ชม.", async () => {
    const wid = await seedWard(db, "WardA");
    const uid = await seedUser(db, { username: "nurse1", password: "pw1", ward: wid, role: "ward" });
    const res = (await login(db, "nurse1", "pw1", opts)) as { sessionToken: string };
    const user = await getSessionUser(db, res.sessionToken);
    expect(user).toEqual({ id: uid, username: "nurse1", fullName: "ชื่อ nurse1", role: "ward", ward: "WardA", wards: ["WardA"], company: "", mustChangePassword: false });

    const s = (await db.query("SELECT token_sha256, extract(epoch from (expires_at - created_at)) AS ttl FROM sessions")).rows;
    expect(s).toHaveLength(1);
    expect(s[0].token_sha256).toBe(sha256(res.sessionToken));
    expect(JSON.stringify(s)).not.toContain(res.sessionToken);
    expect(Math.round(Number(s[0].ttl))).toBe(8 * 3600);
  });
  it("หมดอายุ / ถูก revoke / ผู้ใช้ถูกปิด -> null", async () => {
    await seedUser(db, { username: "nurse1", password: "pw1" });
    const t = ((await login(db, "nurse1", "pw1", opts)) as { sessionToken: string }).sessionToken;
    expect(await getSessionUser(db, t)).not.toBeNull();

    await db.query("UPDATE sessions SET revoked_at = now()");
    expect(await getSessionUser(db, t)).toBeNull();
    await db.query("UPDATE sessions SET revoked_at = NULL, expires_at = now() - interval '1 second'");
    expect(await getSessionUser(db, t)).toBeNull();
    await db.query("UPDATE sessions SET expires_at = now() + interval '1 hour'");
    expect(await getSessionUser(db, t)).not.toBeNull();
    await db.query("UPDATE users SET active = false");
    expect(await getSessionUser(db, t)).toBeNull();
  });
  it("token ว่าง/ไม่ใช่ string/สุ่ม/เป็นแฮชของ token -> null", async () => {
    await seedUser(db, { username: "nurse1", password: "pw1" });
    const t = ((await login(db, "nurse1", "pw1", opts)) as { sessionToken: string }).sessionToken;
    for (const bad of ["", undefined, null, 5, { a: 1 }, "x".repeat(10000), sha256(t)]) {
      expect(await getSessionUser(db, bad)).toBeNull();
    }
  });
  it("token ของแต่ละการล็อกอินไม่ซ้ำกัน", async () => {
    await seedUser(db, { username: "nurse1", password: "pw1" });
    const a = (await login(db, "nurse1", "pw1", opts)) as { sessionToken: string };
    const b = (await login(db, "nurse1", "pw1", opts)) as { sessionToken: string };
    expect(a.sessionToken).not.toBe(b.sessionToken);
  });
});

describe("getSessionUser: wards = หอที่เข้าถึงได้ (งาน 2.4)", () => {
  const tokenOf = async (username: string) => ((await login(db, username, "pw1", opts)) as { sessionToken: string }).sessionToken;
  it("ward = หอของตัวเองหอเดียว / ไม่มีหอ = ว่าง", async () => {
    const a = await seedWard(db, " WardA ");
    await seedUser(db, { username: "nurse1", password: "pw1", ward: a });
    await seedUser(db, { username: "nurse2", password: "pw1" });
    expect((await getSessionUser(db, await tokenOf("nurse1")))?.wards).toEqual(["WardA"]);
    expect((await getSessionUser(db, await tokenOf("nurse2")))?.wards).toEqual([]);
  });
  it("admin = ทุกหอในชีต Wards ตามลำดับสร้าง ไม่รวมหอ in_wards_sheet=false และหอที่ลบแล้ว", async () => {
    await seedWard(db, "WardA");
    await seedWard(db, "Hidden", false);
    const gone = await seedWard(db, "Gone");
    await seedWard(db, "WardB");
    await db.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [gone]);
    await seedUser(db, { username: "admin1", password: "pw1", role: "admin" });
    expect((await getSessionUser(db, await tokenOf("admin1")))?.wards).toEqual(["WardA", "WardB"]);
  });
  it("technician = หอใน user_wards เท่านั้น (ไม่ใช้ users.ward_id) ตามลำดับสร้างหอ", async () => {
    const a = await seedWard(db, "WardA");
    const b = await seedWard(db, "WardB");
    await seedWard(db, "WardC");
    const t = await seedUser(db, { username: "tech1", password: "pw1", role: "technician", ward: a });
    await seedUserWards(db, t, [b]);
    expect((await getSessionUser(db, await tokenOf("tech1")))?.wards).toEqual(["WardB"]);
    await seedUserWards(db, t, [a]);
    expect((await getSessionUser(db, await tokenOf("tech1")))?.wards).toEqual(["WardA", "WardB"]);
  });
  it("ผู้ใช้หลายคนไม่ปนกัน: ช่าง 2 คนผูกคนละหอ", async () => {
    const a = await seedWard(db, "WardA");
    const b = await seedWard(db, "WardB");
    await seedUserWards(db, await seedUser(db, { username: "tech1", password: "pw1", role: "technician" }), [a]);
    await seedUserWards(db, await seedUser(db, { username: "tech2", password: "pw1", role: "technician" }), [b]);
    expect((await getSessionUser(db, await tokenOf("tech1")))?.wards).toEqual(["WardA"]);
    expect((await getSessionUser(db, await tokenOf("tech2")))?.wards).toEqual(["WardB"]);
  });
});

describe("logout: เพิกถอน session ฝั่งเซิร์ฟเวอร์ (งาน 2.1)", () => {
  const loginToken = async (username: string) => ((await dispatch(db, { action: "login", username, password: "pw1" })) as { sessionToken: string }).sessionToken;
  const revokedCount = async () => Number((await db.query("SELECT count(*)::int AS n FROM sessions WHERE revoked_at IS NOT NULL")).rows[0].n);
  beforeEach(async () => {
    const wid = await seedWard(db, "WardA");
    await seedUser(db, { username: "nurse1", password: "pw1", ward: wid });
    await seedUser(db, { username: "nurse2", password: "pw1", ward: wid });
  });

  it("logout ตอบ { success: true } แล้ว token เดิมเรียก getWards ได้ Unauthorized", async () => {
    const t = await loginToken("nurse1");
    expect(await dispatch(db, { action: "getWards", sessionToken: t })).toEqual({ success: true, wards: ["WardA"] });
    expect(await dispatch(db, { action: "logout", sessionToken: t })).toEqual({ success: true });
    expect(await dispatch(db, { action: "getWards", sessionToken: t })).toEqual({ success: false, message: "Unauthorized" });
    expect(await getSessionUser(db, t)).toBeNull();
    expect(await revokedCount()).toBe(1);
  });

  it("logout ด้วย token ที่หมดอายุแล้ว -> Unauthorized (ไม่ใช่ Internal error) และไม่แตะ session นั้น", async () => {
    const t = await loginToken("nurse1");
    await db.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
    expect(await dispatch(db, { action: "logout", sessionToken: t })).toEqual({ success: false, message: "Unauthorized" });
    expect(await revokedCount()).toBe(0);
  });

  it("logout ซ้ำ / ไม่มี token / token มั่ว -> Unauthorized", async () => {
    const t = await loginToken("nurse1");
    await dispatch(db, { action: "logout", sessionToken: t });
    for (const body of [{ action: "logout", sessionToken: t }, { action: "logout" }, { action: "logout", sessionToken: "x" }, { action: "logout", sessionToken: 5 }]) {
      expect(await dispatch(db, body)).toEqual({ success: false, message: "Unauthorized" });
    }
  });

  it("logout ไม่กระทบ session อื่นของผู้ใช้คนเดียวกัน และไม่กระทบผู้ใช้อื่น", async () => {
    const a1 = await loginToken("nurse1");
    const a2 = await loginToken("nurse1");
    const b = await loginToken("nurse2");
    expect(await dispatch(db, { action: "logout", sessionToken: a1 })).toEqual({ success: true });
    expect(await getSessionUser(db, a1)).toBeNull();
    expect(await getSessionUser(db, a2)).not.toBeNull();
    expect(await getSessionUser(db, b)).not.toBeNull();
    expect(await revokedCount()).toBe(1);
  });

  it("เวลาเพิกถอนไม่ถูกเขียนทับเมื่อมีการเพิกถอนอยู่แล้ว (UPDATE เฉพาะที่ยังไม่ถูก revoke)", async () => {
    const t = await loginToken("nurse1");
    await dispatch(db, { action: "logout", sessionToken: t });
    const before = (await db.query("SELECT revoked_at FROM sessions")).rows[0].revoked_at;
    await dispatch(db, { action: "logout", sessionToken: t });
    expect((await db.query("SELECT revoked_at FROM sessions")).rows[0].revoked_at).toEqual(before);
  });

  it("role แอป (bgt_app) ทำ UPDATE sessions ได้ (migration ให้สิทธิ์ไว้แล้ว ไม่ต้องแก้ schema)", async () => {
    const t = await loginToken("nurse1");
    await pg.exec("SET ROLE bgt_app");
    try {
      expect(await dispatch(db, { action: "logout", sessionToken: t })).toEqual({ success: true });
    } finally {
      await pg.exec("RESET ROLE");
    }
  });
});

describe("login: รหัสชั่วคราว (0003)", () => {
  it("ยังไม่หมดอายุ → ล็อกอินผ่านและ user.mustChangePassword = true (ผู้ใช้ปกติ = false)", async () => {
    await seedUser(db, { username: "temp1", password: "ชั่วคราว-สมมติ", tempMinutes: 60 });
    await seedUser(db, { username: "norm1", password: "ปกติ-สมมติ" });
    expect(await login(db, "temp1", "ชั่วคราว-สมมติ", opts)).toMatchObject({ success: true, user: { username: "temp1", mustChangePassword: true } });
    expect(await login(db, "norm1", "ปกติ-สมมติ", opts)).toMatchObject({ success: true, user: { mustChangePassword: false } });
  });

  it("หมดอายุ → Temporary password expired, ไม่ออก session และนับเป็นการล็อกอินผิด", async () => {
    await seedUser(db, { username: "temp1", password: "ชั่วคราว-สมมติ", tempMinutes: -1 });
    expect(await login(db, "temp1", "ชั่วคราว-สมมติ", opts)).toEqual({ success: false, message: "Temporary password expired" });
    expect((await pg.query("SELECT 1 FROM sessions")).rows).toHaveLength(0);
    expect((await pg.query("SELECT success FROM login_attempts WHERE username_key = 'temp1'")).rows).toEqual([{ success: false }]);
  });

  it("หมดอายุแต่รหัสผิด → Invalid credentials (ไม่บอกว่าหมดอายุให้คนเดารหัส)", async () => {
    await seedUser(db, { username: "temp1", password: "ชั่วคราว-สมมติ", tempMinutes: -1 });
    expect(await login(db, "temp1", "ผิด", opts)).toEqual({ success: false, message: "Invalid credentials" });
  });

  it("รหัสชั่วคราวหมดอายุซ้ำ 5 ครั้งแล้วถูกล็อกตามกฎ 5 ครั้งต่อ 15 นาที", async () => {
    await seedUser(db, { username: "temp1", password: "ชั่วคราว-สมมติ", tempMinutes: -1 });
    for (let i = 0; i < 5; i++) await login(db, "temp1", "ชั่วคราว-สมมติ", opts);
    expect(await login(db, "temp1", "ชั่วคราว-สมมติ", opts)).toEqual({ success: false, message: "Too many login attempts, please try again later" });
  });

  it("getSessionUser ส่ง mustChangePassword ตามฐาน", async () => {
    const t = await seedUser(db, { username: "temp1", tempMinutes: 60 });
    const n = await seedUser(db, { username: "norm1" });
    expect((await getSessionUser(db, await createSession(db, t)))?.mustChangePassword).toBe(true);
    expect((await getSessionUser(db, await createSession(db, n)))?.mustChangePassword).toBe(false);
  });
});

describe("login: รหัสแบบ pre-hash (0004)", () => {
  it("ผู้ใช้ pre-hash ล็อกอินด้วยรหัสเต็มที่ยาวเกิน 72 ไบต์ได้ และรหัสที่ต่างที่ท้ายไม่ผ่าน", async () => {
    const pw = "ไทยยาว".repeat(8) + "-ท้าย"; // > 72 ไบต์
    await seedUser(db, { username: "pre1", password: pw, prehash: true });
    expect(await login(db, "pre1", pw, opts)).toMatchObject({ success: true });
    expect(await login(db, "pre1", pw.slice(0, -1) + "ก", opts)).toEqual({ success: false, message: "Invalid credentials" });
  });

  it("ผู้ใช้ pre-hash ใช้ตัวแฮชแบบตรง ๆ (รหัสที่ถูกแฮชเอง) ไม่ได้", async () => {
    await seedUser(db, { username: "pre1", password: "ลับสมมติ", prehash: true });
    expect(await login(db, "pre1", prehashed("ลับสมมติ"), opts)).toEqual({ success: false, message: "Invalid credentials" });
  });
});
