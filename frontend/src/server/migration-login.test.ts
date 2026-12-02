// ผู้ใช้เดิมที่ยังเก็บแฮช SHA-256 (password_state = legacy_sha256) ต้องล็อกอินผ่าน /api/rpc ด้วยรหัสเดิมได้ แล้วถูกอัปเกรดเป็น bcrypt เอง
// เตรียมผู้ใช้ตรง ๆ ด้วย seedUser + PGlite (ไม่ต่อ Neon) ทุกค่าเป็นค่าสมมติ — เดิมสร้างผ่านตัวนำเข้า migration ซึ่งถูกลบแล้ว
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { dispatch } from "./rpc";
import { toDb } from "@/test/pglite-db";
import { newDb } from "@/test/pglite";
import { seedUser, sha256 } from "@/test/seed";

const PW_ADMIN = "รหัสสมมติ-ZZ-แอดมิน", PW_TECH = "รหัสสมมติ-ZZ-ช่าง";

let pg: PGlite;
beforeEach(async () => {
  pg = await newDb();
  const db = toDb(pg);
  await seedUser(db, { username: "u_admin", password: PW_ADMIN, state: "legacy_sha256", role: "admin" });
  await seedUser(db, { username: "u_nurse", state: "must_reset", role: "ward" }); // ไม่มีแฮชเดิม → ต้องรีเซ็ตรหัส
  await seedUser(db, { username: "u_tech", password: PW_TECH, state: "legacy_sha256", role: "technician", active: false });
});
afterEach(() => pg.close());

describe("ผู้ใช้แฮชเดิมล็อกอินด้วยรหัสเดิมผ่าน /api/rpc", () => {
  it("ผู้ใช้ที่มีแฮชเดิมล็อกอินด้วยรหัสเดิมได้ แล้วถูกอัปเกรดเป็น bcrypt เอง", async () => {
    const db = toDb(pg);
    const res = (await dispatch(db, { action: "login", username: "u_admin", password: PW_ADMIN })) as { success: boolean; user?: { role: string }; sessionToken?: string };
    expect(res.success).toBe(true);
    expect(res.user?.role).toBe("admin");
    expect(typeof res.sessionToken).toBe("string");
    const row = (await pg.query<{ password_state: string; legacy_sha256: string | null; password_hash: string | null }>("SELECT password_state, legacy_sha256, password_hash FROM users WHERE username = 'u_admin'")).rows[0];
    expect(row.password_state).toBe("bcrypt");
    expect(row.legacy_sha256).toBeNull();
    expect(row.password_hash).toMatch(/^\$2/);
    // ล็อกอินซ้ำด้วย bcrypt ได้ และ session ใช้เรียก API ต่อได้
    const again = (await dispatch(db, { action: "login", username: "U_ADMIN ", password: PW_ADMIN })) as { sessionToken: string };
    expect(await dispatch(db, { action: "getWards", sessionToken: again.sessionToken })).toMatchObject({ success: true });
  });

  it("รหัสผิด / ส่งตัวแฮชเป็นรหัส → ไม่ผ่าน", async () => {
    const db = toDb(pg);
    expect(await dispatch(db, { action: "login", username: "u_admin", password: "ผิด" })).toEqual({ success: false, message: "Invalid credentials" });
    expect(await dispatch(db, { action: "login", username: "u_admin", password: sha256(PW_ADMIN) })).toEqual({ success: false, message: "Invalid credentials" });
    expect((await pg.query<{ password_state: string }>("SELECT password_state FROM users WHERE username = 'u_admin'")).rows[0].password_state).toBe("legacy_sha256");
  });

  it("ผู้ใช้ที่ไม่มีแฮชเดิม (must_reset) ล็อกอินไม่ได้ → Password reset required", async () => {
    expect(await dispatch(toDb(pg), { action: "login", username: "u_nurse", password: "อะไรก็ตาม" })).toEqual({ success: false, message: "Password reset required" });
  });

  it("ผู้ใช้ที่ถูกปิดใช้งาน (active=false) แม้มีแฮชถูกต้อง → User account is inactive", async () => {
    expect(await dispatch(toDb(pg), { action: "login", username: "u_tech", password: PW_TECH })).toEqual({ success: false, message: "User account is inactive" });
  });
});
