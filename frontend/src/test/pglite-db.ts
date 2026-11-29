// ต่อ PGlite เข้ากับชนิด Db ของฝั่งเซิร์ฟเวอร์ (ใช้ในเทสต์เท่านั้น)
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "@/server/db";
import { newDb } from "./pglite";

export function toDb(p: PGlite): Db {
  return {
    query: async (sql, params) => ({ rows: (await p.query(sql, params as unknown[])).rows as Record<string, unknown>[] }),
    transaction: (fn) => p.transaction((tx) => fn({ query: async (sql, params) => ({ rows: (await tx.query(sql, params as unknown[])).rows as Record<string, unknown>[] }) })),
  };
}

// ข้อมูลสมมติล้วน: หอ 2 หอ ผู้ใช้ 1 คนต่อ role (รหัสผ่านใส่ผ่านตัวช่วยของแต่ละเทสต์)
export async function newServerDb(): Promise<{ pg: PGlite; db: Db }> {
  const pg = await newDb();
  return { pg, db: toDb(pg) };
}
