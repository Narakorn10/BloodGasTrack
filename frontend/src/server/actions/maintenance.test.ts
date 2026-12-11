import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { newServerDb } from "@/test/pglite-db";
import { applyMigration, asApp } from "@/test/pglite";
import { seedLog, seedUser, seedWard } from "@/test/seed";
import type { Db } from "@/server/db";
import type { SessionUser } from "@/server/auth";
import { adminListMaintenanceSchedule, adminSetMaintenanceSchedule } from "@/server/admin/maintenance";
import { getMaintenanceWeekForUser } from "./maintenance";

let pg: PGlite;
let db: Db;
let admin: SessionUser;
let a: number;
let b: number;
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
  a = await seedWard(db, "WardA");
  b = await seedWard(db, "WardB");
  const id = await seedUser(db, { username: "admin1", role: "admin" });
  admin = { id, username: "admin1", role: "admin", wards: ["WardA", "WardB"] } as unknown as SessionUser;
}, 60_000);
afterEach(async () => {
  await pg.close();
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const nurse = () => ({ ...admin, role: "ward", wards: ["WardA"] }) as SessionUser;
// 2026-12-09 = วันพุธ (เวลาไทย)
const NOW = new Date("2026-12-09T03:00:00Z");
const schedule = (wardId: number, weekdays: string, createdAt = "2026-12-01T00:00:00Z", n = wardId) =>
  db.query("INSERT INTO maintenance_schedule (request_id, ward_id, weekdays, actor_user_id, created_at) VALUES ($1, $2, $3::smallint[], $4, $5)", [uuid(n), wardId, weekdays, admin.id, createdAt]);
const statuses = async (user: SessionUser) =>
  (await getMaintenanceWeekForUser(db, user, NOW)).days.flatMap((d) => d.wards.map((w) => `${d.date} ${w.ward} ${w.status}`));

describe("ตารางสัปดาห์นี้", () => {
  it("แยกสถานะ ทำแล้ว / ไม่ได้ทำ / ต้องทำวันนี้ / ยังไม่ถึงวัน", async () => {
    await schedule(a, "{1,2,3,5}");
    await seedLog(db, a, { occurred_at: "2026-12-07T02:00:00Z", deprotein: true });
    expect(await statuses(admin)).toEqual([
      "2026-12-07 WardA done", "2026-12-08 WardA missed", "2026-12-09 WardA due", "2026-12-11 WardA upcoming",
    ]);
  });

  it("Conditioning นับว่าทำแล้ว แต่บันทึกทั่วไปหรือของหออื่นไม่นับ", async () => {
    await schedule(a, "{3}");
    await seedLog(db, a, { occurred_at: "2026-12-09T01:00:00Z" });
    await seedLog(db, b, { occurred_at: "2026-12-09T01:00:00Z", condition: true });
    expect(await statuses(admin)).toEqual(["2026-12-09 WardA due"]);
    await seedLog(db, a, { occurred_at: "2026-12-09T02:00:00Z", condition: true });
    expect(await statuses(admin)).toEqual(["2026-12-09 WardA done"]);
  });

  it("ตัดวันตามเวลาไทย: 17:00Z ของวันอังคารคือวันพุธ", async () => {
    await schedule(a, "{3}");
    await seedLog(db, a, { occurred_at: "2026-12-08T17:00:00Z", deprotein: true });
    expect(await statuses(admin)).toEqual(["2026-12-09 WardA done"]);
  });

  it("ผู้ใช้หอเห็นเฉพาะหอตัวเอง", async () => {
    await schedule(a, "{3}");
    await schedule(b, "{3}");
    expect(await statuses(nurse())).toEqual(["2026-12-09 WardA due"]);
  });

  it("แก้ตารางกลางสัปดาห์ ไม่เปลี่ยนวันที่ผ่านมาแล้ว", async () => {
    await schedule(a, "{1}", "2026-12-01T00:00:00Z", 1);
    await schedule(a, "{4}", "2026-12-09T01:00:00Z", 2);
    expect(await statuses(admin)).toEqual(["2026-12-07 WardA missed", "2026-12-10 WardA upcoming"]);
  });
});

describe("แอดมินตั้งตาราง", () => {
  it("บันทึกแล้วอ่านได้ (เรียง ตัดซ้ำ) ล้างได้ และเก็บประวัติ ด้วยสิทธิ์ของ role แอป", async () => {
    await asApp(pg, async () => {
      await adminSetMaintenanceSchedule(db, admin, { wardId: a, weekdays: [4, 1, 4], requestId: uuid(1) });
      expect((await adminListMaintenanceSchedule(db, admin)).wards.map((w) => w.weekdays)).toEqual([[1, 4], []]);
      await adminSetMaintenanceSchedule(db, admin, { wardId: a, weekdays: [], requestId: uuid(2) });
      expect((await adminListMaintenanceSchedule(db, admin)).wards[0].weekdays).toEqual([]);
    });
    expect((await pg.query("SELECT 1 FROM maintenance_schedule")).rows).toHaveLength(2);
  });

  it("คำขอซ้ำ (requestId เดิม) ไม่เพิ่มแถว", async () => {
    const body = { wardId: a, weekdays: [1], requestId: uuid(1) };
    await adminSetMaintenanceSchedule(db, admin, body);
    expect(await adminSetMaintenanceSchedule(db, admin, body)).toEqual({ success: true, alreadyDone: true });
    expect((await pg.query("SELECT 1 FROM maintenance_schedule")).rows).toHaveLength(1);
  });

  it("ไม่ใช่แอดมิน / วันผิด / ไม่มีหอ ถูกปฏิเสธ", async () => {
    await expect(adminSetMaintenanceSchedule(db, nurse(), { wardId: a, weekdays: [1], requestId: uuid(1) })).rejects.toThrow("Forbidden");
    await expect(adminListMaintenanceSchedule(db, nurse())).rejects.toThrow("Forbidden");
    await expect(adminSetMaintenanceSchedule(db, admin, { wardId: a, weekdays: [8], requestId: uuid(1) })).rejects.toThrow("Invalid weekdays");
    await expect(adminSetMaintenanceSchedule(db, admin, { wardId: 999, weekdays: [1], requestId: uuid(1) })).rejects.toThrow("Ward not found");
  });

  it("ย้อนกลับ 0006 ได้ และรันซ้ำได้", async () => {
    await applyMigration(pg, "0006_maintenance_schedule_rollback.sql");
    await applyMigration(pg, "0006_maintenance_schedule_rollback.sql");
    await applyMigration(pg, "0006_maintenance_schedule.sql");
  });
});
