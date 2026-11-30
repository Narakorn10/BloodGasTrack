// ข้อมูลทั้งหมดเป็นค่าสมมติ รันบน PGlite ไม่ต่อ Neon
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "@/server/db";
import type { SessionUser } from "@/server/auth";
import { RpcError } from "@/server/errors";
import { newServerDb } from "@/test/pglite-db";
import { ADMIN_LOCK_KEY } from "./policy";
import { writeAdminAudit } from "./audit";
import { assertNotLastAdmin, requireAdmin, withAdminTx } from "./guard";

let pg: PGlite;
let db: Db;
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
}, 60_000);
afterEach(async () => {
  await pg.close();
});

const sessionUser = (role: SessionUser["role"]): SessionUser => ({
  id: 1,
  username: "someone",
  fullName: "ผู้ใช้ทดสอบ",
  role,
  ward: "",
  wards: [],
  company: "",
  mustChangePassword: false,
});

let counter = 0;
const newId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;

async function addUser(username: string, role: "admin" | "technician" | "ward", active = true): Promise<number> {
  const r = await pg.query<{ id: number }>(
    "INSERT INTO users(username, password_state, role, active) VALUES ($1, 'must_reset', $2, $3) RETURNING id",
    [username, role, active],
  );
  return Number(r.rows[0].id);
}

describe("requireAdmin", () => {
  it("แอดมินผ่าน", () => {
    expect(() => requireAdmin(sessionUser("admin"))).not.toThrow();
  });
  it.each(["ward", "technician"] as const)("role %s ถูกปฏิเสธด้วย Forbidden", (role) => {
    expect(() => requireAdmin(sessionUser(role))).toThrow(new RpcError("Forbidden"));
    expect(() => requireAdmin(sessionUser(role))).toThrow(RpcError);
  });
});

describe("withAdminTx", () => {
  it("requestId ที่ไม่ใช่ UUID → Invalid requestId และไม่รัน fn", async () => {
    const fn = vi.fn(async () => "ok");
    for (const bad of [undefined, null, 123, "", "abc", "00000000-0000-4000-8000-00000000000", `${newId()}x`, {}]) {
      await expect(withAdminTx(db, bad, fn), String(bad)).rejects.toThrow(new RpcError("Invalid requestId"));
    }
    expect(fn).not.toHaveBeenCalled();
  });

  it("requestId ใหม่ → รัน fn และคืนผลของ fn", async () => {
    const actor = await addUser("admin1", "admin");
    const id = newId();
    const result = await withAdminTx(db, id, async (tx) => {
      await writeAdminAudit(tx, { id, actorUserId: actor, action: "ward_create", changes: [] });
      return { done: 1 };
    });
    expect(result).toEqual({ done: 1 });
  });

  it("requestId ซ้ำ (มี admin_audit.id แล้ว) → alreadyDone และไม่รัน fn", async () => {
    const actor = await addUser("admin1", "admin");
    const id = newId();
    const run = vi.fn(async (tx: Parameters<Parameters<typeof withAdminTx>[2]>[0]) => {
      await writeAdminAudit(tx, { id, actorUserId: actor, action: "ward_create", changes: [] });
      return "first";
    });
    expect(await withAdminTx(db, id, run)).toBe("first");
    const second = vi.fn(async () => "second");
    expect(await withAdminTx(db, id, second)).toEqual({ alreadyDone: true });
    expect(second).not.toHaveBeenCalled();
    expect((await pg.query("SELECT 1 FROM admin_audit")).rows).toHaveLength(1);
  });

  it("UUID พิมพ์ใหญ่ถือเป็น requestId เดียวกับพิมพ์เล็ก", async () => {
    const actor = await addUser("admin1", "admin");
    const id = newId();
    await withAdminTx(db, id, (tx) => writeAdminAudit(tx, { id, actorUserId: actor, action: "ward_create", changes: [] }));
    const again = vi.fn(async () => "x");
    expect(await withAdminTx(db, id.toUpperCase(), again)).toEqual({ alreadyDone: true });
    expect(again).not.toHaveBeenCalled();
  });

  it("fn โยน error → ย้อนทั้งหมด (ไม่เหลือ audit/ข้อมูลที่เขียนไว้) และโยน error เดิมต่อ", async () => {
    const actor = await addUser("admin1", "admin");
    const id = newId();
    await expect(
      withAdminTx(db, id, async (tx) => {
        await writeAdminAudit(tx, { id, actorUserId: actor, action: "ward_create", changes: [] });
        await tx.query("INSERT INTO wards(name) VALUES ('ShouldRollBack')");
        throw new RpcError("boom");
      }),
    ).rejects.toThrow(new RpcError("boom"));
    expect((await pg.query("SELECT 1 FROM admin_audit")).rows).toHaveLength(0);
    expect((await pg.query("SELECT 1 FROM wards")).rows).toHaveLength(0);
    // requestId เดิมลองใหม่ได้ เพราะคำขอแรกไม่สำเร็จ
    expect(await withAdminTx(db, id, async () => "retry")).toBe("retry");
  });

  it("ถือ advisory lock ของแอดมินระหว่างรัน fn", async () => {
    const [classId, objId] = ADMIN_LOCK_KEY;
    const held = await withAdminTx(db, newId(), async (tx) => {
      const r = await tx.query(
        "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND classid = $1 AND objid = $2 AND granted AND pid = pg_backend_pid()",
        [classId, objId],
      );
      return Number(r.rows[0].n);
    });
    expect(held).toBeGreaterThan(0);
  });
});

describe("assertNotLastAdmin", () => {
  const check = (target: number, next: { role?: string; active?: boolean }) => db.transaction((tx) => assertNotLastAdmin(tx, target, next));
  const LAST = new RpcError("Cannot remove the last admin");

  it("แอดมินคนเดียว: ลด role หรือปิด → ปฏิเสธ", async () => {
    const a = await addUser("admin1", "admin");
    await expect(check(a, { role: "ward" })).rejects.toThrow(LAST);
    await expect(check(a, { role: "technician" })).rejects.toThrow(LAST);
    await expect(check(a, { active: false })).rejects.toThrow(LAST);
    await expect(check(a, { role: "ward", active: false })).rejects.toThrow(LAST);
  });

  it("แอดมินคนเดียว: ไม่เปลี่ยน role/สถานะ → ผ่าน (รวมตั้ง role เป็น admin ซ้ำ และ active=true)", async () => {
    const a = await addUser("admin1", "admin");
    await expect(check(a, {})).resolves.toBeUndefined();
    await expect(check(a, { role: "admin" })).resolves.toBeUndefined();
    await expect(check(a, { active: true })).resolves.toBeUndefined();
    await expect(check(a, { role: "admin", active: true })).resolves.toBeUndefined();
  });

  it("แอดมิน 2 คน: ลดหรือปิดได้ทีละคน", async () => {
    const a = await addUser("admin1", "admin");
    await addUser("admin2", "admin");
    await expect(check(a, { role: "ward" })).resolves.toBeUndefined();
    await expect(check(a, { active: false })).resolves.toBeUndefined();
  });

  it("แอดมินอีกคนถูกปิดอยู่ ไม่นับเป็นแอดมินที่ใช้งาน → คนที่เหลือคือคนสุดท้าย", async () => {
    const a = await addUser("admin1", "admin");
    await addUser("admin2", "admin", false);
    await expect(check(a, { active: false })).rejects.toThrow(LAST);
  });

  it("แอดมินอีกคนถูกลบ (deleted_at) ไม่นับ", async () => {
    const a = await addUser("admin1", "admin");
    const b = await addUser("admin2", "admin");
    await pg.query("UPDATE users SET deleted_at = now() WHERE id = $1", [b]);
    await expect(check(a, { role: "ward" })).rejects.toThrow(LAST);
  });

  it("ผู้ใช้ที่ไม่ใช่แอดมิน: เปลี่ยนอะไรก็ได้ ไม่เกี่ยวกับกฎนี้ (แม้ไม่มีแอดมินอื่นเลย)", async () => {
    const w = await addUser("ward1", "ward");
    const t = await addUser("tech1", "technician");
    await expect(check(w, { role: "technician", active: false })).resolves.toBeUndefined();
    await expect(check(t, { role: "admin" })).resolves.toBeUndefined();
  });

  it("แอดมินที่ปิดอยู่แล้ว ไม่ใช่แอดมินที่ใช้งาน → เปลี่ยน role ได้", async () => {
    const a = await addUser("admin1", "admin", false);
    await expect(check(a, { role: "ward" })).resolves.toBeUndefined();
  });

  it("เปิดแอดมินที่ปิดอยู่กลับ (active=true) ผ่านเสมอ", async () => {
    const a = await addUser("admin1", "admin", false);
    await expect(check(a, { active: true })).resolves.toBeUndefined();
  });
});
