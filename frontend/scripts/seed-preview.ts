// สร้างข้อมูลทดสอบสำหรับ Neon "branch preview" เท่านั้น: หอสมมติ 3 หอ + บัญชีทดสอบ role ละ 1 + สถานะน้ำยาตัวอย่าง
// ใช้: DATABASE_URL=<connection string ของ branch preview> node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON frontend/scripts/seed-preview.ts
// - รับ connection string จาก environment (DATABASE_URL) เท่านั้น ไม่ฮาร์ดโค้ด ไม่รับทาง argv
// - รหัสผ่านสุ่มตอนรัน เก็บในฐานเป็น bcrypt; ชื่อผู้ใช้+รหัสเขียนลงไฟล์ในเครื่อง (สิทธิ์ 600, อยู่ใน .gitignore) ไม่พิมพ์ลง console
// - ปฏิเสธการรันถ้าฐานมีผู้ใช้อยู่แล้ว (นับรวมที่ถูกลบ) หรือมี flag production · รันซ้ำจึงไม่สร้างซ้ำและไม่ทับ
import { randomBytes } from "node:crypto";
import { chmodSync, closeSync, openSync, unlinkSync, writeSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import bcrypt from "bcryptjs";
import type { Db } from "../src/server/db.ts";

export class SeedRefused extends Error {}

export const DEFAULT_CREDENTIALS_FILE = fileURLToPath(new URL("../.seed-credentials.local", import.meta.url));

export interface SeedOptions {
  credentialsFile?: string;
  env?: Record<string, string | undefined>;
  bcryptRounds?: number;
}

const WARDS = ["หอทดสอบ A", "หอทดสอบ B", "หอทดสอบ C"] as const;

const TRUTHY = new Set(["1", "true", "yes", "on"]);
// flag production: NODE_ENV / VERCEL_ENV = production หรือ BGT_PRODUCTION เป็นค่าจริง
export function isProductionFlagged(env: Record<string, string | undefined>): boolean {
  const is = (v?: string) => v?.trim().toLowerCase() === "production";
  return is(env.NODE_ENV) || is(env.VERCEL_ENV) || TRUTHY.has((env.BGT_PRODUCTION ?? "").trim().toLowerCase());
}

const newPassword = () => randomBytes(18).toString("base64url"); // 144 บิต

const ACCOUNTS = [
  { role: "admin", username: "preview_admin", fullName: "แอดมินทดสอบ", wards: [] as number[] },
  { role: "technician", username: "preview_tech", fullName: "ช่างทดสอบ", wards: [0, 1] },
  { role: "ward", username: "preview_ward", fullName: "พยาบาลหอทดสอบ", wards: [0] },
] as const;

async function userCount(db: { query: Db["query"] }): Promise<number> {
  const { rows } = await db.query("SELECT count(*)::int AS n FROM users");
  return Number(rows[0].n);
}

function reserveCredentialsFile(path: string): number {
  try {
    return openSync(path, "wx", 0o600); // wx = ล้มถ้ามีไฟล์อยู่แล้ว ไม่ทับ
  } catch {
    throw new SeedRefused("ไฟล์รหัสมีอยู่แล้วหรือสร้างไม่ได้: ไม่เขียนทับ");
  }
}

export async function seedPreview(db: Db, options: SeedOptions = {}): Promise<{ credentialsFile: string }> {
  const env = options.env ?? process.env;
  const file = options.credentialsFile ?? DEFAULT_CREDENTIALS_FILE;
  if (isProductionFlagged(env)) throw new SeedRefused("พบ flag production: ปฏิเสธการรัน");
  if ((await userCount(db)) > 0) throw new SeedRefused("ฐานมีผู้ใช้อยู่แล้ว: ปฏิเสธ (ไม่ทำซ้ำ ไม่ทับ)");

  const rounds = options.bcryptRounds ?? 10;
  const passwords = ACCOUNTS.map(() => newPassword());
  const hashes = passwords.map((p) => bcrypt.hashSync(p, rounds));

  const fd = reserveCredentialsFile(file);
  let committed = false;
  try {
    chmodSync(file, 0o600);
    writeSync(fd, ["role\tusername\tpassword", ...ACCOUNTS.map((a, i) => `${a.role}\t${a.username}\t${passwords[i]}`)].join("\n") + "\n");
    closeSync(fd);
    await db.transaction(async (tx) => {
      // ล็อกตาราง users แล้วเช็กซ้ำ: กันสองกระบวนการรันพร้อมกัน
      await tx.query("LOCK TABLE users IN EXCLUSIVE MODE");
      if ((await userCount(tx)) > 0) throw new SeedRefused("ฐานมีผู้ใช้อยู่แล้ว: ปฏิเสธ (ไม่ทำซ้ำ ไม่ทับ)");
      const wardIds: number[] = [];
      for (const name of WARDS) {
        const r = await tx.query("INSERT INTO wards (name) VALUES ($1) RETURNING id", [name]);
        wardIds.push(Number(r.rows[0].id));
      }
      for (const [i, a] of ACCOUNTS.entries()) {
        const r = await tx.query(
          `INSERT INTO users (username, password_hash, password_state, full_name, role, role_raw, ward_id)
           VALUES ($1, $2, 'bcrypt', $3, $4, $4, $5) RETURNING id`,
          [a.username, hashes[i], a.fullName, a.role, a.role === "ward" ? wardIds[a.wards[0]] : null],
        );
        if (a.role === "technician") {
          for (const w of a.wards) await tx.query("INSERT INTO user_wards (user_id, ward_id) VALUES ($1, $2)", [Number(r.rows[0].id), wardIds[w]]);
        }
      }
      // สถานะน้ำยาตัวอย่าง (ค่าสมมติ): หอแรกปกติ หอสองเหลือน้อย หอสามใกล้หมดอายุ — หน้าหลักจะมีทุกสถานะให้ดู
      const samples = [
        { pct: 80, days: 120 },
        { pct: 15, days: 60 },
        { pct: 55, days: 5 },
      ];
      for (const [i, wardId] of wardIds.entries()) {
        const s = samples[i];
        const exp = `(current_date + ${s.days})`;
        await tx.query(
          `INSERT INTO reagent_status (ward_id, updated_at, worker, reagent_pct, reagent_expiry, reagent_lot, wash_pct, wash_expiry, wash_lot, qc_pct, qc_expiry, qc_lot, comment)
           VALUES ($1, now(), 'ข้อมูลทดสอบ', $2, ${exp}, $3, $2, ${exp}, $4, $2, ${exp}, $5, 'ข้อมูลทดสอบสำหรับ preview')`,
          [wardId, s.pct, `TEST-R-${i + 1}`, `TEST-W-${i + 1}`, `TEST-Q-${i + 1}`],
        );
      }
    });
    committed = true;
  } finally {
    if (!committed) {
      try { closeSync(fd); } catch { /* ปิดไปแล้ว */ }
      try { unlinkSync(file); } catch { /* ไม่มีไฟล์ */ }
    }
  }
  return { credentialsFile: file };
}

// ตัวต่อ pg แบบเล็ก (ไม่ import src/server/db.ts ตอนรัน เพราะ node ไม่รับ import .ts ที่ tsc ยอมให้ผ่านโดยไม่เปิด allowImportingTsExtensions)
type Pool = import("pg").Pool;
function poolDb(pool: Pool): Db {
  const run = (q: { query: Pool["query"] }): Db["query"] => async (sql, params) => ({ rows: (await q.query(sql, params as unknown[])).rows });
  return {
    query: run(pool),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn({ query: run(client) });
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
  };
}

async function main(): Promise<void> {
  if (process.argv.length > 2) throw new SeedRefused("สคริปต์นี้ไม่รับ argument: ตั้ง DATABASE_URL ใน environment (ห้ามส่ง connection string ทาง argv)");
  const url = process.env.DATABASE_URL;
  if (!url) throw new SeedRefused("ต้องตั้ง environment DATABASE_URL (connection string ของ Neon branch preview)");
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const { credentialsFile } = await seedPreview(poolDb(pool));
    console.log(`สร้างข้อมูลทดสอบเรียบร้อย: หอ ${WARDS.length} หอ, บัญชี ${ACCOUNTS.length} บัญชี`);
    console.log(`ชื่อผู้ใช้และรหัสอยู่ในไฟล์ ${credentialsFile} (สิทธิ์ 600) — ไม่แสดงบนหน้าจอ`);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e instanceof SeedRefused ? `ปฏิเสธ: ${e.message}` : "ล้มเหลว: " + (e instanceof Error ? e.message : "ไม่ทราบสาเหตุ"));
    process.exit(1);
  });
}
