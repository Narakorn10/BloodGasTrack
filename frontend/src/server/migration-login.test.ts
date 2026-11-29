// งาน 3.1: ผู้ใช้ที่ตัวนำเข้า (migration/import.ts) สร้างจากไฟล์ส่งออกต้องล็อกอินผ่าน /api/rpc ด้วยรหัสเดิมได้จริง
// ใช้ตัวนำเข้าจริง + ตัวล็อกอินจริง + PGlite (ไม่ต่อ Neon) ทุกค่าเป็นค่าสมมติ
process.env.TZ = "Asia/Bangkok"; // ตัวนำเข้าบังคับเวลาไทย

import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { runImport } from "../../../migration/import.ts";
import { messySpec, runnerOf, writeExport } from "../../../migration/tests/helpers/fixtures.ts";
import type { Rows } from "../../../migration/tests/helpers/fixtures.ts";
import { dispatch } from "./rpc";
import { toDb } from "@/test/pglite-db";
import { newDb } from "@/test/pglite";

const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const PW_ADMIN = "รหัสสมมติ-ZZ-แอดมิน", PW_TECH = "รหัสสมมติ-ZZ-ช่าง";

let pg: PGlite;
beforeEach(async () => {
  pg = await newDb();
  const spec = messySpec();
  // แถว 2 = u_admin (มีแฮช), 3 = u_nurse (รหัสข้อความตรงในชีต → ไม่ส่งออก), 4 = u_tech (มีแฮช)
  const hashes = [sha(PW_ADMIN), "", sha(PW_TECH), "", "", ""];
  spec.Users = (spec.Users as Rows).map((row, i) => [...row, i === 0 ? "legacySha256" : hashes[i - 1] ?? ""]);
  await runImport({ inputDir: writeExport(spec), apply: true, db: runnerOf(pg) });
});
afterEach(() => pg.close());

describe("นำเข้าแล้วล็อกอินด้วยรหัสเดิมผ่าน /api/rpc", () => {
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
    expect(await dispatch(db, { action: "login", username: "u_admin", password: sha(PW_ADMIN) })).toEqual({ success: false, message: "Invalid credentials" });
    expect((await pg.query<{ password_state: string }>("SELECT password_state FROM users WHERE username = 'u_admin'")).rows[0].password_state).toBe("legacy_sha256");
  });

  it("ผู้ใช้ที่ไม่มีแฮชในไฟล์ส่งออก (รหัสข้อความตรง) ล็อกอินไม่ได้ → Password reset required", async () => {
    expect(await dispatch(toDb(pg), { action: "login", username: "u_nurse", password: "อะไรก็ตาม" })).toEqual({ success: false, message: "Password reset required" });
  });

  it("ผู้ใช้ที่ถูกปิดใช้งาน (Active=no) แม้มีแฮชถูกต้อง → User account is inactive", async () => {
    // u_tech ในข้อมูลสมมติมี Active = "no" อยู่แล้ว
    expect(await dispatch(toDb(pg), { action: "login", username: "u_tech", password: PW_TECH })).toEqual({ success: false, message: "User account is inactive" });
  });
});
