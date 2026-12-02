import { Pool } from "pg";

// ผลลัพธ์ที่ route ใช้ ไม่ผูกกับไดรเวอร์ (ในเทสต์ใช้ PGlite, ใช้งานจริงใช้ pg)
export type Queryable = {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
};

export type Db = Queryable & {
  // รันทั้งก้อนใน transaction เดียว (ล้มกลางทางแล้วย้อนทั้งหมด)
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
};

let pool: Pool | undefined;

// serverless: แต่ละ function instance ถือ connection เดียวและคืนเมื่อว่าง 10 วินาที (ไม่เปิดล้นฝั่ง Neon pooler)
export const poolConfig = (connectionString: string) => ({ connectionString, max: 1, idleTimeoutMillis: 10_000 });

// DATABASE_URL ควรเป็น host แบบ -pooler ของ Neon; ไม่มีค่า = โยน error ที่ไม่บอกรายละเอียด
export function getDb(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  pool ??= new Pool(poolConfig(url));
  return poolDb(pool);
}

export function poolDb(p: Pick<Pool, "query" | "connect">): Db {
  return {
    query: (sql, params) => p.query(sql, params as unknown[]) as Promise<{ rows: Record<string, unknown>[] }>,
    async transaction(fn) {
      const client = await p.connect();
      try {
        await client.query("BEGIN");
        const result = await fn({ query: (sql, params) => client.query(sql, params as unknown[]) as Promise<{ rows: Record<string, unknown>[] }> });
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
  };
}
