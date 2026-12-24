// ตัวช่วยเทสต์ฐานข้อมูล: Postgres ในหน่วยความจำ (PGlite) ไม่ต่อ Neon หรือเครือข่ายใด ๆ
// ข้อมูลในเทสต์เป็นข้อมูลสมมติทั้งหมด
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../../db/migrations/", import.meta.url));

export function readMigration(name: string): string {
  return readFileSync(`${MIGRATIONS_DIR}${name}`, "utf8");
}

export async function applyMigration(db: PGlite, name: string): Promise<void> {
  await db.exec(readMigration(name));
}

// ฐานข้อมูลว่าง (ยังไม่รัน migration)
export function newEmptyDb(): PGlite {
  return new PGlite();
}

// migration ทั้งหมดตามลำดับ (เพิ่มไฟล์ใหม่ที่นี่)
export const MIGRATIONS = ["0001_init.sql", "0002_user_wards.sql", "0003_settings.sql", "0004_prehash.sql", "0005_line_notify.sql", "0006_maintenance_schedule.sql", "0007_expiry_warn_settings.sql", "0008_notifications.sql", "0009_line_lab_group.sql"];

// ฐานข้อมูลที่รัน migration ทุกไฟล์แล้ว
export async function newDb(): Promise<PGlite> {
  const db = newEmptyDb();
  for (const file of MIGRATIONS) await applyMigration(db, file);
  return db;
}

// ฐานข้อมูลที่รันถึง 0001 เท่านั้น (ใช้เทสต์ย้อนกลับ 0002)
export async function newDbAt0001(): Promise<PGlite> {
  const db = newEmptyDb();
  await applyMigration(db, "0001_init.sql");
  return db;
}

// ฐานข้อมูลที่รันถึง 0002 เท่านั้น (ใช้เทสต์ 0003 และย้อนกลับ 0003)
export async function newDbAt0002(): Promise<PGlite> {
  const db = newEmptyDb();
  await applyMigration(db, "0001_init.sql");
  await applyMigration(db, "0002_user_wards.sql");
  return db;
}

// ฐานข้อมูลที่รันถึง 0003 เท่านั้น (ใช้เทสต์ 0004)
export async function newDbAt0003(): Promise<PGlite> {
  const db = await newDbAt0002();
  await applyMigration(db, "0003_settings.sql");
  return db;
}

// รันคำสั่งที่คาดว่าจะล้ม: คืนข้อความ error หรือ null ถ้าคำสั่งสำเร็จ
export async function failure(db: PGlite, sql: string, params?: unknown[]): Promise<string | null> {
  try {
    await db.query(sql, params);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

// รันคำสั่งในนามของ role แอป (สิทธิ์น้อย) แล้วคืนสิทธิ์เดิมเสมอ
export async function asApp<T>(db: PGlite, fn: () => Promise<T>): Promise<T> {
  await db.exec("SET ROLE bgt_app");
  try {
    return await fn();
  } finally {
    await db.exec("RESET ROLE");
  }
}
