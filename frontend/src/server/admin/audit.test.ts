import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { newServerDb } from "@/test/pglite-db";
import type { Db } from "@/server/db";
import { ADMIN_AUDIT_ACTIONS, writeAdminAudit } from "./audit";

let pg: PGlite;
let db: Db;
let actor: number;
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
  const r = await pg.query<{ id: number }>("INSERT INTO users(username, password_state, role) VALUES ('admin1', 'must_reset', 'admin') RETURNING id");
  actor = Number(r.rows[0].id);
}, 60_000);
afterEach(async () => {
  await pg.close();
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("writeAdminAudit", () => {
  it("ทุก action ในรายการฝั่งโค้ดฐานข้อมูลรับ (ตรงกับ CHECK ของ 0003) และเก็บค่าก่อน/หลังได้", async () => {
    for (const [i, action] of ADMIN_AUDIT_ACTIONS.entries()) {
      await writeAdminAudit(db, { id: uuid(i + 1), actorUserId: actor, action, changes: [{ field: "role", before: "ward", after: "admin" }] });
    }
    const r = await pg.query<{ action: string }>("SELECT action FROM admin_audit ORDER BY occurred_at, id");
    expect(r.rows.map((x) => x.action).sort()).toEqual([...ADMIN_AUDIT_ACTIONS].sort());
    const one = await pg.query("SELECT changes, target_user_id, target_ward_id FROM admin_audit WHERE id = $1", [uuid(1)]);
    expect(one.rows[0]).toEqual({ changes: [{ field: "role", before: "ward", after: "admin" }], target_user_id: null, target_ward_id: null });
  });

  it("เก็บเป้าหมาย (ผู้ใช้/หอ) เมื่อระบุ", async () => {
    const w = await pg.query<{ id: number }>("INSERT INTO wards(name) VALUES ('WardA') RETURNING id");
    await writeAdminAudit(db, { id: uuid(1), actorUserId: actor, action: "ward_rename", targetWardId: Number(w.rows[0].id), targetUserId: actor, changes: [] });
    const r = await pg.query("SELECT target_user_id, target_ward_id FROM admin_audit");
    expect(r.rows[0]).toEqual({ target_user_id: actor, target_ward_id: Number(w.rows[0].id) });
  });

  it("changes ที่มีคีย์เป็นรหัส ฐานข้อมูลปฏิเสธ (เป็นด่านสุดท้ายแม้โค้ดพลาด)", async () => {
    const bad = { field: "x", before: null, after: null, password_hash: "p" } as unknown as { field: string; before: null; after: null };
    await expect(writeAdminAudit(db, { id: uuid(1), actorUserId: actor, action: "user_update", changes: [bad] })).rejects.toThrow(/check constraint/i);
  });
});
