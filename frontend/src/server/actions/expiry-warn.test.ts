import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { newServerDb } from "@/test/pglite-db";
import { applyMigration, asApp } from "@/test/pglite";
import { seedUser } from "@/test/seed";
import type { Db } from "@/server/db";
import type { SessionUser } from "@/server/auth";
import { adminSetExpiryWarnDays } from "@/server/admin/expiry-warn";
import { getExpiryWarnDaysForUser, getWarnDaysOrDefault } from "./expiry-warn";

let pg: PGlite;
let db: Db;
let admin: SessionUser;
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
  const id = await seedUser(db, { username: "admin1", role: "admin" });
  admin = { id, username: "admin1", role: "admin", wards: [] } as unknown as SessionUser;
}, 60_000);
afterEach(async () => {
  await pg.close();
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const nurse = () => ({ ...admin, role: "ward" }) as SessionUser;
const rows = async () => (await pg.query("SELECT 1 FROM expiry_warn_settings")).rows.length;

describe("จำนวนวันเตือนก่อนหมดอายุ", () => {
  it("ยังไม่เคยตั้ง = 7/7/7", async () => {
    expect(await getExpiryWarnDaysForUser(db, nurse())).toEqual({ success: true, days: { reagent: 7, wash: 7, qc: 7 }, updatedBy: "", updatedAt: "" });
  });

  it("แอดมินตั้งแล้วทุกคนอ่านค่าล่าสุด เก็บประวัติ ด้วยสิทธิ์ของ role แอป", async () => {
    await asApp(pg, async () => {
      await adminSetExpiryWarnDays(db, admin, { days: { reagent: 1, wash: 10, qc: 90 }, requestId: uuid(1) });
      await adminSetExpiryWarnDays(db, admin, { days: { reagent: 5, wash: 10, qc: 21 }, requestId: uuid(2) });
      expect((await getExpiryWarnDaysForUser(db, nurse())).days).toEqual({ reagent: 5, wash: 10, qc: 21 });
    });
    expect(await rows()).toBe(2);
    const seen = await getExpiryWarnDaysForUser(db, admin);
    expect(seen.updatedBy).toBe("admin1");
    expect(Number.isNaN(Date.parse(seen.updatedAt))).toBe(false);
    expect((await getExpiryWarnDaysForUser(db, nurse())).updatedBy).toBe("");
  });

  it("คำขอซ้ำ (requestId เดิม) ไม่เพิ่มแถว", async () => {
    const body = { days: { reagent: 7, wash: 7, qc: 14 }, requestId: uuid(1) };
    await adminSetExpiryWarnDays(db, admin, body);
    expect(await adminSetExpiryWarnDays(db, admin, body)).toEqual({ success: true, alreadyDone: true });
    expect(await rows()).toBe(1);
  });

  it("ไม่ใช่แอดมินหรือค่าผิด ถูกปฏิเสธ", async () => {
    await expect(adminSetExpiryWarnDays(db, nurse(), { days: { reagent: 7, wash: 7, qc: 14 }, requestId: uuid(1) })).rejects.toThrow("Forbidden");
    for (const qc of [0, 91, 1.5, "14", null, undefined]) {
      await expect(adminSetExpiryWarnDays(db, admin, { days: { reagent: 7, wash: 7, qc }, requestId: uuid(1) }), String(qc)).rejects.toThrow("Invalid warn days");
    }
    await expect(adminSetExpiryWarnDays(db, admin, { requestId: uuid(1) })).rejects.toThrow("Invalid warn days");
    expect(await rows()).toBe(0);
  });

  it("ย้อนกลับ 0007 ได้ และรันซ้ำได้", async () => {
    await applyMigration(pg, "0007_expiry_warn_settings_rollback.sql");
    await applyMigration(pg, "0007_expiry_warn_settings_rollback.sql");
    await applyMigration(pg, "0007_expiry_warn_settings.sql");
    expect(await rows()).toBe(0);
  });

  it("ยังไม่รัน 0007: ตัวอ่านของหน้าภาพรวมคืนค่าเริ่มต้น ไม่โยน error", async () => {
    await applyMigration(pg, "0007_expiry_warn_settings_rollback.sql");
    expect(await getWarnDaysOrDefault(db, nurse())).toEqual({ reagent: 7, wash: 7, qc: 7 });
  });
});
