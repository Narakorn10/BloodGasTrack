// เทสต์สคริปต์สร้างข้อมูลทดสอบสำหรับ Neon branch preview — ใช้ PGlite (ไม่ต่อ Neon) ค่าทั้งหมดสมมติ
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { dispatch } from "@/server/rpc";
import { newDb } from "@/test/pglite";
import { toDb } from "@/test/pglite-db";
import { seedUser, seedWard } from "@/test/seed";
import { seedPreview, SeedRefused } from "./seed-preview";

let pg: PGlite;
let dir: string;
let credFile: string;
const opts = () => ({ credentialsFile: credFile, env: {} as Record<string, string | undefined>, bcryptRounds: 4 });

beforeEach(async () => {
  pg = await newDb();
  dir = mkdtempSync(join(tmpdir(), "bgt-seed-"));
  credFile = join(dir, "creds.local");
});
afterEach(async () => {
  await pg.close();
  rmSync(dir, { recursive: true, force: true });
});

const parseCreds = () =>
  Object.fromEntries(
    readFileSync(credFile, "utf8").split("\n").slice(1).filter((l) => l.includes("\t")).map((l) => l.split("\t") as [string, string, string]).map(([role, u, p]) => [role, { username: u, password: p }]),
  );

describe("seedPreview", () => {
  it("สร้างหอทดสอบ 3 หอ และบัญชีครบ 3 role (bcrypt ทั้งหมด)", async () => {
    await seedPreview(toDb(pg), opts());
    const wards = (await pg.query<{ name: string }>("SELECT name FROM wards ORDER BY id")).rows.map((r) => r.name);
    expect(wards).toEqual(["หอทดสอบ A", "หอทดสอบ B", "หอทดสอบ C"]);
    const users = (await pg.query<{ role: string; password_state: string; password_hash: string; legacy_sha256: string | null }>("SELECT role, password_state, password_hash, legacy_sha256 FROM users ORDER BY id")).rows;
    expect(users.map((u) => u.role).sort()).toEqual(["admin", "technician", "ward"]);
    for (const u of users) {
      expect(u.password_state).toBe("bcrypt");
      expect(u.password_hash).toMatch(/^\$2/);
      expect(u.legacy_sha256).toBeNull();
    }
  });

  it("ช่างผูกหลายหอผ่าน user_wards ส่วน ward ผูกหอเดียวผ่าน users.ward_id", async () => {
    await seedPreview(toDb(pg), opts());
    const tech = (await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM user_wards uw JOIN users u ON u.id = uw.user_id WHERE u.role = 'technician'")).rows[0].n;
    expect(tech).toBeGreaterThanOrEqual(2);
    const w = (await pg.query<{ ward_id: number | null }>("SELECT ward_id FROM users WHERE role = 'ward'")).rows[0];
    expect(w.ward_id).not.toBeNull();
    expect((await pg.query("SELECT 1 FROM user_wards uw JOIN users u ON u.id = uw.user_id WHERE u.role <> 'technician'")).rows).toHaveLength(0);
  });

  it("มีสถานะน้ำยาตัวอย่างให้ทุกหอ", async () => {
    await seedPreview(toDb(pg), opts());
    expect((await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM reagent_status")).rows[0].n).toBe(3);
  });

  it("รหัสในไฟล์ล็อกอินผ่าน login action จริงได้ทุก role และเห็นหอตามสิทธิ์", async () => {
    await seedPreview(toDb(pg), opts());
    const creds = parseCreds();
    const db = toDb(pg);
    const login = async (role: string) => (await dispatch(db, { action: "login", username: creds[role].username, password: creds[role].password })) as { success: boolean; user?: { role: string }; sessionToken: string };
    const wardsOf = async (token: string) => ((await dispatch(db, { action: "getWards", sessionToken: token })) as { wards?: string[]; data?: string[] });
    const admin = await login("admin");
    const tech = await login("technician");
    const ward = await login("ward");
    expect([admin.success, tech.success, ward.success]).toEqual([true, true, true]);
    expect([admin.user?.role, tech.user?.role, ward.user?.role]).toEqual(["admin", "technician", "ward"]);
    const list = async (t: { sessionToken: string }) => { const r = (await wardsOf(t.sessionToken)) as Record<string, unknown>; return (r.wards ?? r.data) as string[]; };
    expect(await list(admin)).toHaveLength(3);
    expect((await list(tech)).length).toBeGreaterThanOrEqual(2);
    expect(await list(ward)).toHaveLength(1);
    expect(await dispatch(db, { action: "login", username: creds.admin.username, password: "ผิด" })).toMatchObject({ success: false });
  });

  it("รหัสสุ่มใหม่ทุกครั้ง ไม่ซ้ำกัน และไม่พิมพ์ลง console", async () => {
    const spy = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    const out = vi.spyOn(process.stdout, "write");
    await seedPreview(toDb(pg), opts());
    const creds = parseCreds();
    const pws = Object.values(creds).map((c) => c.password);
    expect(new Set(pws).size).toBe(3);
    for (const p of pws) expect(p.length).toBeGreaterThanOrEqual(16);
    const printed = [...spy.flatMap((s) => s.mock.calls), ...out.mock.calls].flat().map(String).join("\n");
    for (const p of pws) expect(printed).not.toContain(p);
    vi.restoreAllMocks();

    const pg2 = await newDb();
    const other = join(dir, "creds2.local");
    await seedPreview(toDb(pg2), { ...opts(), credentialsFile: other });
    const pws2 = readFileSync(other, "utf8");
    for (const p of pws) expect(pws2).not.toContain(p);
    await pg2.close();
  });

  it("ไฟล์รหัสมีสิทธิ์ 600", async () => {
    await seedPreview(toDb(pg), opts());
    expect(statSync(credFile).mode & 0o777).toBe(0o600);
  });

  it("ปฏิเสธเมื่อฐานมีผู้ใช้อยู่แล้ว: ไม่เขียนอะไรเพิ่ม ไม่สร้างไฟล์รหัส", async () => {
    const w = await seedWard(toDb(pg), "หอเดิมสมมติ");
    await seedUser(toDb(pg), { username: "existing", role: "ward", ward: w });
    await expect(seedPreview(toDb(pg), opts())).rejects.toBeInstanceOf(SeedRefused);
    expect((await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM users")).rows[0].n).toBe(1);
    expect((await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM wards")).rows[0].n).toBe(1);
    expect(() => statSync(credFile)).toThrow();
  });

  it("รันซ้ำ: ครั้งที่สองถูกปฏิเสธ ไม่สร้างซ้ำ ไม่ทับไฟล์รหัสเดิม", async () => {
    await seedPreview(toDb(pg), opts());
    const before = readFileSync(credFile, "utf8");
    await expect(seedPreview(toDb(pg), opts())).rejects.toBeInstanceOf(SeedRefused);
    expect((await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM users")).rows[0].n).toBe(3);
    expect((await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM wards")).rows[0].n).toBe(3);
    expect(readFileSync(credFile, "utf8")).toBe(before);
  });

  it("ผู้ใช้ที่ถูกลบแบบ soft-delete ก็นับว่าฐานไม่ว่าง", async () => {
    const id = await seedUser(toDb(pg), { username: "gone", role: "admin" });
    await pg.query("UPDATE users SET deleted_at = now() WHERE id = $1", [id]);
    await expect(seedPreview(toDb(pg), opts())).rejects.toBeInstanceOf(SeedRefused);
  });

  it.each([
    ["NODE_ENV", "production"],
    ["VERCEL_ENV", "production"],
    ["BGT_PRODUCTION", "1"],
    ["BGT_PRODUCTION", "true"],
  ])("ปฏิเสธเมื่อมี flag production (%s=%s) แม้ฐานว่าง", async (k, v) => {
    await expect(seedPreview(toDb(pg), { ...opts(), env: { [k]: v } })).rejects.toBeInstanceOf(SeedRefused);
    expect((await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM users")).rows[0].n).toBe(0);
    expect(() => statSync(credFile)).toThrow();
  });

  it("ถ้าเขียนฐานล้มกลางทาง ย้อนทั้งหมดและไม่ทิ้งไฟล์รหัส", async () => {
    await pg.exec("ALTER TABLE reagent_status ADD CONSTRAINT boom CHECK (false)");
    await expect(seedPreview(toDb(pg), opts())).rejects.toThrow();
    expect((await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM users")).rows[0].n).toBe(0);
    expect((await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM wards")).rows[0].n).toBe(0);
    expect(() => statSync(credFile)).toThrow();
  });
});

describe("ไฟล์รหัสไม่ถูก git track", () => {
  const frontend = join(import.meta.dirname, "..");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: frontend, encoding: "utf8" });
  it("ชื่อไฟล์เริ่มต้นถูก .gitignore กันไว้ และไม่มีไฟล์ใดใน repo ตรงชื่อนี้", () => {
    expect(git("check-ignore", ".seed-credentials.local").trim()).toBe(".seed-credentials.local");
    expect(git("ls-files", "--", ".seed-credentials.local*").trim()).toBe("");
  });
});
