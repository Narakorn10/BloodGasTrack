// M1: เทสต์ migration แรก (db/migrations/0001_init.sql) บน PGlite
// P1–P5 + V2–V5 ตามแผนย้ายไป Neon v2 ข้อ 8 และข้อควรระวังของ Reviewer
// ข้อมูลทั้งหมดเป็นค่าสมมติ ไม่มีรหัสผ่านจริง ไม่ต่อ Neon / Vercel / Google Sheets
import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigration, asApp, failure, newDb, newDbAt0001, newDbAt0002, newDbAt0003, newEmptyDb, readMigration } from "../../test/pglite";

const SHA256_OF_NOTHING = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"; // ค่าแฮชตัวอย่าง 64 ตัวฐาน 16 (ไม่ใช่รหัสของใคร)
const BCRYPT_LIKE = "$2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234"; // รูปแบบสมมติ ขึ้นต้น $2

const EXPECTED_TABLES = [
  "admin_audit",
  "alert_digests",
  "audit_log",
  "expiry_warn_settings",
  "import_raw",
  "line_lab_group",
  "line_link_codes",
  "line_links",
  "line_pending",
  "line_webhook_events",
  "login_attempts",
  "maintenance_schedule",
  "notify_sent",
  "push_subscriptions",
  "reagent_status",
  "sessions",
  "user_wards",
  "users",
  "ward_line_settings",
  "wards",
];
// ตารางของ 0005 (แจ้งเตือนไลน์): หายเมื่อรัน 0005_line_notify_rollback.sql
const LINE_NOTIFY_TABLES = ["ward_line_settings"];

let db: PGlite;
beforeEach(async () => {
  db = await newDb();
}, 60_000);
afterEach(async () => {
  await db.close();
});

async function addWard(name: string): Promise<number> {
  const r = await db.query<{ id: number }>("INSERT INTO wards(name) VALUES ($1) RETURNING id", [name]);
  return Number(r.rows[0].id);
}
async function addUser(username: string, wardId: number | null = null): Promise<number> {
  const r = await db.query<{ id: number }>(
    "INSERT INTO users(username, password_state, role, ward_id) VALUES ($1, 'must_reset', 'ward', $2) RETURNING id",
    [username, wardId],
  );
  return Number(r.rows[0].id);
}
async function publicTables(d: PGlite): Promise<string[]> {
  const r = await d.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1",
  );
  return r.rows.map((x) => x.table_name);
}

describe("P1: สร้างสคีมาได้ และมีตารางครบ", () => {
  it("รัน migration ทุกไฟล์แล้วมีตารางครบ ไม่เกิน", async () => {
    expect(await publicTables(db)).toEqual(EXPECTED_TABLES);
  });
});

describe("P2: ชื่อหอซ้ำถูกปฏิเสธ และ soft delete", () => {
  it("ชื่อหอซ้ำ (ไม่สนตัวพิมพ์และช่องว่างหัวท้าย) ถูกปฏิเสธ แต่ชื่อว่างก็ไม่รับ", async () => {
    await addWard("Test Ward B");
    expect(await failure(db, "INSERT INTO wards(name) VALUES ($1)", [" test ward b "])).toMatch(/unique|duplicate/i);
    expect(await failure(db, "INSERT INTO wards(name) VALUES ($1)", ["   "])).toMatch(/check constraint/i);
  });

  it("soft delete: ตั้ง deleted_at แล้วใช้ชื่อเดิมสร้างใหม่ได้ และข้อมูลเก่ายังอยู่", async () => {
    const id = await addWard("ICU");
    await db.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [id]);
    await addWard("ICU");
    const r = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM wards WHERE name = 'ICU'");
    expect(r.rows[0].n).toBe(2);
  });

  it("ผู้ใช้: username ซ้ำ (ไม่สนตัวพิมพ์) ถูกปฏิเสธ ยกเว้นคนเดิมถูก soft delete แล้ว", async () => {
    const first = await addUser("nurse1");
    expect(await failure(db, "INSERT INTO users(username, password_state, role) VALUES ('NURSE1', 'must_reset', 'ward')")).toMatch(/unique|duplicate/i);
    await db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [first]);
    await addUser("nurse1");
  });
});

describe("P3: ค่า % เก็บแล้วอ่านได้ตรง และค่านอก 0–100 ถูกปฏิเสธ", () => {
  it("1% เก็บแล้วอ่านได้ 1 (ไม่ใช่ 100) และ 0, 100, NULL รับได้", async () => {
    const w = await addWard("หอทดสอบ B");
    await db.query("INSERT INTO reagent_status(ward_id, updated_at, reagent_pct, wash_pct, qc_pct) VALUES ($1, now(), 1, 0, 100)", [w]);
    const r = await db.query<{ a: number; b: number; c: number }>("SELECT reagent_pct::float8 AS a, wash_pct::float8 AS b, qc_pct::float8 AS c FROM reagent_status");
    expect(r.rows[0]).toEqual({ a: 1, b: 0, c: 100 });
    const w2 = await addWard("ICU");
    await db.query("INSERT INTO reagent_status(ward_id, updated_at, reagent_pct) VALUES ($1, now(), NULL)", [w2]);
  });

  it("ค่านอก 0–100 ถูกปฏิเสธทั้ง reagent_status และ audit_log (ทุกชนิดน้ำยา)", async () => {
    const w = await addWard("หอทดสอบ B");
    for (const col of ["reagent_pct", "wash_pct", "qc_pct"]) {
      for (const bad of [100.01, -0.01, 1000]) {
        expect(await failure(db, `INSERT INTO reagent_status(ward_id, updated_at, ${col}) VALUES ($1, now(), $2)`, [w, bad]), `reagent_status.${col}=${bad}`).toMatch(/check constraint|out of range|overflow/i);
        expect(await failure(db, `INSERT INTO audit_log(id, ward_id, occurred_at, source, ${col}) VALUES ('legacy-1', $1, now(), 'sheet_import', $2)`, [w, bad]), `audit_log.${col}=${bad}`).toMatch(/check constraint|out of range|overflow/i);
      }
    }
  });
});

describe("P4: หอหนึ่งมีสถานะล่าสุดแถวเดียว", () => {
  it("reagent_status ใส่หอเดิมซ้ำไม่ได้ แต่อัปเดตแถวเดิมได้", async () => {
    const w = await addWard("หอทดสอบ B");
    await db.query("INSERT INTO reagent_status(ward_id, updated_at, reagent_pct) VALUES ($1, now(), 10)", [w]);
    expect(await failure(db, "INSERT INTO reagent_status(ward_id, updated_at, reagent_pct) VALUES ($1, now(), 20)", [w])).toMatch(/unique|duplicate|primary key/i);
    await db.query("UPDATE reagent_status SET reagent_pct = 20 WHERE ward_id = $1", [w]);
    const r = await db.query<{ n: number; p: number }>("SELECT count(*)::int AS n, max(reagent_pct)::float8 AS p FROM reagent_status");
    expect(r.rows[0]).toEqual({ n: 1, p: 20 });
  });
});

describe("P5: role แอปมีสิทธิ์น้อย ประวัติเพิ่ม/อ่านอย่างเดียว ไม่มีการลบจริง", () => {
  it("role แอปไม่มีสิทธิ์ DELETE ในตารางใดเลย ยกเว้น user_wards (ตารางเชื่อม ไม่ใช่ประวัติ; 0003)", async () => {
    const w = await addWard("หอทดสอบ B");
    const u = await addUser("nurse1", w);
    await db.query("INSERT INTO reagent_status(ward_id, updated_at) VALUES ($1, now())", [w]);
    await db.query("INSERT INTO audit_log(id, ward_id, occurred_at, source) VALUES ('legacy-2', $1, now(), 'sheet_import')", [w]);
    for (const t of EXPECTED_TABLES) {
      if (t !== "user_wards") {
        const msg = await asApp(db, () => failure(db, `DELETE FROM ${t}`));
        expect(msg, `DELETE FROM ${t}`).toMatch(/permission denied/i);
      }
      const trunc = await asApp(db, () => failure(db, `TRUNCATE ${t}`));
      expect(trunc, `TRUNCATE ${t}`).toMatch(/permission denied|must be owner/i);
    }
    expect(u).toBeGreaterThan(0);
  });

  it("role แอปเพิ่ม/อ่าน audit_log ได้ แต่แก้ไขไม่ได้ (ตาราง login_attempts และ alert_digests ก็เพิ่ม/อ่านอย่างเดียว)", async () => {
    const w = await addWard("หอทดสอบ B");
    await asApp(db, async () => {
      await db.query("INSERT INTO audit_log(id, ward_id, occurred_at, source) VALUES ('web-1', $1, now(), 'web')", [w]);
      const r = await db.query("SELECT id FROM audit_log");
      expect(r.rows).toHaveLength(1);
      await db.query("INSERT INTO login_attempts(username_key, success) VALUES ('nurse1', false)");
      await db.query("INSERT INTO alert_digests(sent_on, recipients, items) VALUES (current_date, 1, 2)");
    });
    for (const sql of ["UPDATE audit_log SET worker = 'x'", "UPDATE login_attempts SET success = true", "UPDATE alert_digests SET items = 0"]) {
      expect(await asApp(db, () => failure(db, sql)), sql).toMatch(/permission denied/i);
    }
  });

  it("role แอปอัปเดตสถานะน้ำยาได้ แต่สร้าง/ลบตารางไม่ได้", async () => {
    const w = await addWard("หอทดสอบ B");
    await db.query("INSERT INTO reagent_status(ward_id, updated_at, reagent_pct) VALUES ($1, now(), 5)", [w]);
    await asApp(db, async () => {
      await db.query("UPDATE reagent_status SET reagent_pct = 6 WHERE ward_id = $1", [w]);
    });
    expect(await asApp(db, () => failure(db, "CREATE TABLE x_evil (id int)"))).toMatch(/permission denied/i);
    expect(await asApp(db, () => failure(db, "DROP TABLE audit_log"))).toMatch(/must be owner|permission denied/i);
    expect(await asApp(db, () => failure(db, "ALTER TABLE audit_log DISABLE TRIGGER ALL"))).not.toBeNull();
  });

  it("role แอปเป็น NOLOGIN และไม่มีรหัสผ่านในฐานข้อมูล", async () => {
    const r = await db.query<{ rolcanlogin: boolean; rolpassword: string | null; rolsuper: boolean }>(
      "SELECT rolcanlogin, rolpassword, rolsuper FROM pg_authid WHERE rolname = 'bgt_app'",
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].rolcanlogin).toBe(false);
    expect(r.rows[0].rolpassword).toBeNull();
    expect(r.rows[0].rolsuper).toBe(false);
  });
});

describe("V2: import_raw ไม่รับคีย์ Password ในทุกชีต (ปิดช่องหลบที่ Reviewer พบ)", () => {
  const insertRaw = (sheet: string, raw: string, row = 2) =>
    failure(db, "INSERT INTO import_raw(batch_id, sheet, row_number, raw) VALUES ('b1', $1, $2, $3::jsonb)", [sheet, row, raw]);

  it("ปฏิเสธคีย์ Password ทุกแบบ: ตัวพิมพ์ต่าง ช่องว่างหัวท้าย แท็บ NBSP และคีย์ที่มีคำนี้อยู่ข้างใน", async () => {
    const keys = ["Password", "password", "PASSWORD", "PassWord", "Password ", " Password", "\tPassword", "Password ", "Password_Hash", "old password"];
    for (const sheet of ["Users", "Records", "Logs", "Wards"]) {
      for (const key of keys) {
        const msg = await insertRaw(sheet, JSON.stringify({ Username: "u", [key]: "x" }));
        expect(msg, `${sheet} key=${JSON.stringify(key)}`).toMatch(/check constraint/i);
      }
    }
  });

  it("ปฏิเสธคีย์ที่เป็นตัวอักษรคอลัมน์ล้วน (เช่น B) เพราะต้องเก็บตามชื่อหัวคอลัมน์", async () => {
    for (const key of ["B", "b", "AB", "ZZZ"]) {
      expect(await insertRaw("Users", JSON.stringify({ [key]: "x" })), `key=${key}`).toMatch(/check constraint/i);
    }
  });

  it("ปฏิเสธคีย์ Password ที่ซ่อนอยู่ในอ็อบเจ็กต์/อาร์เรย์ซ้อน", async () => {
    expect(await insertRaw("Users", JSON.stringify({ meta: { Password: "x" } }))).toMatch(/check constraint/i);
    expect(await insertRaw("Users", JSON.stringify({ meta: [{ " password": "x" }] }))).toMatch(/check constraint/i);
  });

  it("รับแถว Users ที่ไม่มี Password และหัวคอลัมน์จริงทุกชีต (ต้องไม่ปฏิเสธผิด)", async () => {
    const users = { Username: "u", FullName: "F", Role: "nurse", Active: "TRUE", Ward: "หอทดสอบ B", Company: "" };
    expect(await insertRaw("Users", JSON.stringify(users), 2)).toBeNull();
    expect(await insertRaw("Wards", JSON.stringify({ Ward: "หอทดสอบ B" }), 2)).toBeNull();
    const records = {
      Timestamp: "2026-01-01T00:00:00.000Z", Ward: "หอทดสอบ B", Worker: "w", "Reagent (%)": 42, "Reagent Expiry": "2027-01-01", "Wash (%)": 1, "Wash Expiry": "", "QC (%)": 50, "QC Expiry": "",
      Comment: "", Deprotein: "ไม่ได้ทำ", Condition: "ไม่ได้ทำ", Waste: "ไม่ได้ทิ้ง Waste", "Reagent Lot": "L1", "Wash Lot": "", "QC Lot": "", "Reagent Changed At": "", "Wash Changed At": "", "QC Changed At": "",
      "Service Visit": false, "Service Company": "", "Service Technician": "", "Service Work": "", "Service PM Performed": false, "Service Reagent Changed": false, "Service Wash Changed": false, "Service QC Changed": false,
      "Log ID": "x", "Actor Username": "u", "Actor Name": "n", "Event Types": "[]", "Changes JSON": "[]", "Schema Version": 2,
    };
    expect(await insertRaw("Records", JSON.stringify(records), 2)).toBeNull();
    expect(await insertRaw("Logs", JSON.stringify(records), 3)).toBeNull();
  });

  it("ปฏิเสธชื่อชีตแปลก และค่าดิบที่ไม่ใช่อ็อบเจ็กต์", async () => {
    expect(await insertRaw("Users_password", "{}", 4)).toMatch(/check constraint/i);
    expect(await insertRaw("Users", "[]", 5)).toMatch(/check constraint/i);
    expect(await insertRaw("Users", '"x"', 6)).toMatch(/check constraint/i);
  });
});

describe("V3: Waste ใช้กฎเดียวกันทั้ง audit_log และ reagent_status", () => {
  it("ค่า Waste นอกสองค่าที่กำหนดถูกปฏิเสธในทั้งสองตาราง และสองค่าที่กำหนดรับได้", async () => {
    const w = await addWard("หอทดสอบ B");
    for (const bad of ["อื่น ๆ", "", "ทิ้ง waste"]) {
      expect(await failure(db, "INSERT INTO audit_log(id, ward_id, occurred_at, source, waste) VALUES ('legacy-9', $1, now(), 'sheet_import', $2)", [w, bad]), `audit_log ${bad}`).toMatch(/check constraint/i);
      expect(await failure(db, "INSERT INTO reagent_status(ward_id, updated_at, waste) VALUES ($1, now(), $2)", [w, bad]), `reagent_status ${bad}`).toMatch(/check constraint/i);
    }
    await db.query("INSERT INTO audit_log(id, ward_id, occurred_at, source, waste) VALUES ('legacy-10', $1, now(), 'sheet_import', 'ทิ้ง Waste')", [w]);
    await db.query("INSERT INTO reagent_status(ward_id, updated_at, waste) VALUES ($1, now(), 'ไม่ได้ทิ้ง Waste')", [w]);
  });
});

describe("V4: audit_log.id เป็นข้อความ รับ legacy-<เลขแถว>", () => {
  it("รับ legacy-12 แต่ไม่รับ id ว่าง และ id ซ้ำ", async () => {
    const w = await addWard("หอทดสอบ B");
    const ins = (id: string) => failure(db, "INSERT INTO audit_log(id, ward_id, occurred_at, source) VALUES ($1, $2, now(), 'sheet_import')", [id, w]);
    expect(await ins("legacy-12")).toBeNull();
    expect(await ins("legacy-12")).toMatch(/duplicate|unique|primary key/i);
    expect(await ins("   ")).toMatch(/check constraint/i);
    expect(await ins("")).toMatch(/check constraint/i);
  });
});

describe("V5: มีคอลัมน์ service_*_changed ครบ", () => {
  it("reagent_status และ audit_log มี service_reagent/wash/qc_changed (ค่าเริ่มต้น false)", async () => {
    for (const table of ["reagent_status", "audit_log"]) {
      const r = await db.query<{ column_name: string; column_default: string | null }>(
        "SELECT column_name, column_default FROM information_schema.columns WHERE table_name = $1 AND column_name LIKE 'service\\_%\\_changed' ORDER BY 1",
        [table],
      );
      expect(r.rows.map((x) => x.column_name), table).toEqual(["service_qc_changed", "service_reagent_changed", "service_wash_changed"]);
      for (const row of r.rows) expect(row.column_default).toBe("false");
    }
  });
});

describe("บัญชี เซสชัน และ login_attempts", () => {
  it("users: สถานะรหัสผ่านต้องสอดคล้อง ห้ามเก็บรหัสตรง ๆ หรือค่าที่ไม่ใช่แฮช", async () => {
    const ins = (state: string, hash: string | null, legacy: string | null) =>
      failure(db, "INSERT INTO users(username, password_state, password_hash, legacy_sha256, role) VALUES ($1, $2, $3, $4, 'ward')", [`u${Math.random()}`, state, hash, legacy]);
    expect(await ins("bcrypt", BCRYPT_LIKE, null)).toBeNull();
    expect(await ins("must_reset", null, null)).toBeNull();
    expect(await ins("legacy_sha256", null, SHA256_OF_NOTHING)).toBeNull();
    expect(await ins("bcrypt", "plain-text-password", null)).toMatch(/check constraint/i);
    expect(await ins("bcrypt", null, null)).toMatch(/check constraint/i);
    expect(await ins("must_reset", BCRYPT_LIKE, null)).toMatch(/check constraint/i);
    expect(await ins("legacy_sha256", null, "ABC")).toMatch(/check constraint/i);
    expect(await ins("other", null, null)).toMatch(/check constraint/i);
  });

  it("users.role รับแค่ admin / technician / ward", async () => {
    expect(await failure(db, "INSERT INTO users(username, password_state, role) VALUES ('r1', 'must_reset', 'superuser')")).toMatch(/check constraint/i);
    for (const role of ["admin", "technician", "ward"]) {
      expect(await failure(db, "INSERT INTO users(username, password_state, role) VALUES ($1, 'must_reset', $2)", [`r_${role}`, role])).toBeNull();
    }
  });

  it("sessions เก็บแฮชของ token (64 ตัวฐาน 16) ไม่รับ token ดิบ", async () => {
    const u = await addUser("nurse1");
    const ins = (t: string) => failure(db, "INSERT INTO sessions(token_sha256, user_id, expires_at) VALUES ($1, $2, now() + interval '8 hours')", [t, u]);
    expect(await ins("123e4567-e89b-12d3-a456-426614174000")).toMatch(/check constraint/i);
    expect(await ins(SHA256_OF_NOTHING.toUpperCase())).toMatch(/check constraint/i);
    expect(await ins(SHA256_OF_NOTHING)).toBeNull();
  });

  it("login_attempts เก็บได้และมีดัชนีตาม username + เวลา", async () => {
    await db.query("INSERT INTO login_attempts(username_key, success) VALUES ('nurse1', false)");
    const idx = await db.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE tablename = 'login_attempts'");
    expect(idx.rows.map((x) => x.indexname)).toContain("login_attempts_user_time_idx");
  });
});

describe("line_pending: ต้องตั้ง consumed_at ก่อนสร้างรายการใหม่", () => {
  it("รายการเปิดอยู่ (consumed_at ว่าง) ซ้ำต่อ line_user_id ไม่ได้ แม้หมดเวลาแล้ว จนกว่าจะตั้ง consumed_at", async () => {
    const u = await addUser("nurse1");
    const ins = (id: string, expires: string) =>
      failure(db, "INSERT INTO line_pending(id, nonce_sha256, line_user_id, user_id, values, expires_at) VALUES ($1::uuid, 'n', 'U1', $2, '{}'::jsonb, $3::timestamptz)", [id, u, expires]);
    const A = "11111111-1111-4111-8111-111111111111";
    const B = "22222222-2222-4222-8222-222222222222";
    expect(await ins(A, "2000-01-01T00:00:00Z")).toBeNull(); // หมดเวลาตั้งแต่แรก แต่ยังไม่ถูกใช้
    expect(await ins(B, "2099-01-01T00:00:00Z")).toMatch(/unique|duplicate/i);
    await db.query("UPDATE line_pending SET consumed_at = now() WHERE id = $1::uuid", [A]);
    expect(await ins(B, "2099-01-01T00:00:00Z")).toBeNull();
  });
});

describe("ไฟล์ migration ไม่มีรหัสผ่านหรือความลับ", () => {
  for (const file of ["0001_init.sql", "0001_init_rollback.sql", "0002_user_wards.sql", "0002_user_wards_rollback.sql", "0003_settings.sql", "0003_settings_rollback.sql", "0004_prehash.sql", "0004_prehash_rollback.sql", "0005_line_notify.sql", "0005_line_notify_rollback.sql", "0008_notifications.sql", "0008_notifications_rollback.sql", "0009_line_lab_group.sql", "0009_line_lab_group_rollback.sql", "0006_maintenance_schedule.sql", "0006_maintenance_schedule_rollback.sql", "0007_expiry_warn_settings.sql", "0007_expiry_warn_settings_rollback.sql"]) {
    it(`${file} ไม่มีรหัสผ่าน แฮชรหัส หรือ connection string`, () => {
      const text = readMigration(file);
      expect(text).not.toMatch(/PASSWORD\s+'/i); // CREATE ROLE ... PASSWORD '...'
      expect(text).not.toMatch(/CREATE\s+ROLE[^;]*\bLOGIN\b/i); // role แอปเป็น NOLOGIN เจ้าของเพิ่ม LOGIN เองในเครื่อง/Console
      expect(text).not.toMatch(/\$2[aby]\$\d{2}\$[./A-Za-z0-9]{20,}/); // bcrypt จริง
      expect(text).not.toMatch(/\b[0-9a-f]{64}\b/i); // แฮช SHA-256 จริง
      expect(text).not.toMatch(/postgres(ql)?:\/\//i); // connection string
      expect(text).not.toMatch(/\bBEGIN\s+(RSA|PRIVATE)|api[_-]?key|secret\s*[:=]/i);
    });
  }
});

describe("ไฟล์ย้อนกลับ (rollback)", () => {
  it("ลบตารางครบและ role แอป แล้วรันซ้ำได้ ไม่ error", async () => {
    expect((await publicTables(db)).length).toBe(EXPECTED_TABLES.length);
    await applyMigration(db, "0009_line_lab_group_rollback.sql");
    await applyMigration(db, "0008_notifications_rollback.sql");
    await applyMigration(db, "0007_expiry_warn_settings_rollback.sql");
    await applyMigration(db, "0006_maintenance_schedule_rollback.sql");
    await applyMigration(db, "0005_line_notify_rollback.sql");
    await applyMigration(db, "0004_prehash_rollback.sql");
    await applyMigration(db, "0003_settings_rollback.sql");
    await applyMigration(db, "0002_user_wards_rollback.sql");
    await applyMigration(db, "0001_init_rollback.sql");
    expect(await publicTables(db)).toEqual([]);
    const role = await db.query("SELECT 1 FROM pg_roles WHERE rolname = 'bgt_app'");
    expect(role.rows).toHaveLength(0);
    await applyMigration(db, "0009_line_lab_group_rollback.sql");
    await applyMigration(db, "0008_notifications_rollback.sql");
    await applyMigration(db, "0007_expiry_warn_settings_rollback.sql");
    await applyMigration(db, "0006_maintenance_schedule_rollback.sql");
    await applyMigration(db, "0005_line_notify_rollback.sql");
    await applyMigration(db, "0004_prehash_rollback.sql");
    await applyMigration(db, "0003_settings_rollback.sql"); // รันซ้ำ (บนฐานว่าง)
    await applyMigration(db, "0002_user_wards_rollback.sql");
    await applyMigration(db, "0001_init_rollback.sql");
    expect(await publicTables(db)).toEqual([]);
  });

  it("ย้อนกลับแล้วรัน 0001_init.sql ใหม่ได้ (วนซ้อมได้) และบนฐานว่างก็ย้อนกลับได้โดยไม่ error", async () => {
    await applyMigration(db, "0009_line_lab_group_rollback.sql");
    await applyMigration(db, "0008_notifications_rollback.sql");
    await applyMigration(db, "0007_expiry_warn_settings_rollback.sql");
    await applyMigration(db, "0006_maintenance_schedule_rollback.sql");
    await applyMigration(db, "0005_line_notify_rollback.sql");
    await applyMigration(db, "0004_prehash_rollback.sql");
    await applyMigration(db, "0003_settings_rollback.sql");
    await applyMigration(db, "0002_user_wards_rollback.sql");
    await applyMigration(db, "0001_init_rollback.sql");
    await applyMigration(db, "0001_init.sql");
    await applyMigration(db, "0002_user_wards.sql");
    await applyMigration(db, "0003_settings.sql");
    await applyMigration(db, "0004_prehash.sql");
    await applyMigration(db, "0005_line_notify.sql");
    await applyMigration(db, "0006_maintenance_schedule.sql");
    await applyMigration(db, "0007_expiry_warn_settings.sql");
    await applyMigration(db, "0008_notifications.sql");
    await applyMigration(db, "0009_line_lab_group.sql");
    expect(await publicTables(db)).toEqual(EXPECTED_TABLES);
    const empty = newEmptyDb();
    try {
      await applyMigration(empty, "0009_line_lab_group_rollback.sql");
      await applyMigration(empty, "0008_notifications_rollback.sql");
      await applyMigration(empty, "0007_expiry_warn_settings_rollback.sql");
      await applyMigration(empty, "0006_maintenance_schedule_rollback.sql");
      await applyMigration(empty, "0005_line_notify_rollback.sql");
      await applyMigration(empty, "0004_prehash_rollback.sql");
      await applyMigration(empty, "0003_settings_rollback.sql");
      await applyMigration(empty, "0002_user_wards_rollback.sql");
      await applyMigration(empty, "0001_init_rollback.sql");
      expect(await publicTables(empty)).toEqual([]);
    } finally {
      await empty.close();
    }
  });
});

describe("0002: user_wards (ช่างดูแลหลายหอ)", () => {
  it("เก็บคู่ (ผู้ใช้, หอ) ได้ ซ้ำคู่เดิมไม่ได้ และต้องอ้างผู้ใช้/หอที่มีจริง", async () => {
    const w1 = await addWard("WardA");
    const w2 = await addWard("WardB");
    const u = await addUser("tech1");
    expect(await failure(db, "INSERT INTO user_wards(user_id, ward_id) VALUES ($1, $2)", [u, w1])).toBeNull();
    expect(await failure(db, "INSERT INTO user_wards(user_id, ward_id) VALUES ($1, $2)", [u, w2])).toBeNull();
    expect(await failure(db, "INSERT INTO user_wards(user_id, ward_id) VALUES ($1, $2)", [u, w1])).toMatch(/unique|duplicate/i);
    expect(await failure(db, "INSERT INTO user_wards(user_id, ward_id) VALUES ($1, $2)", [u + 100, w1])).toMatch(/foreign key/i);
    expect(await failure(db, "INSERT INTO user_wards(user_id, ward_id) VALUES ($1, $2)", [u, w2 + 100])).toMatch(/foreign key/i);
  });

  it("เมื่อรันถึง 0002 เท่านั้น role แอป (bgt_app) อ่านได้อย่างเดียว: เพิ่ม/แก้/ลบไม่ได้ (0003 เพิ่ม INSERT/DELETE)", async () => {
    const d = await newDbAt0002();
    try {
      const w = await d.query<{ id: number }>("INSERT INTO wards(name) VALUES ('WardA') RETURNING id");
      const u = await d.query<{ id: number }>("INSERT INTO users(username, password_state, role) VALUES ('tech1', 'must_reset', 'technician') RETURNING id");
      await d.query("INSERT INTO user_wards(user_id, ward_id) VALUES ($1, $2)", [u.rows[0].id, w.rows[0].id]);
      expect(await asApp(d, () => failure(d, "SELECT * FROM user_wards"))).toBeNull();
      for (const sql of ["INSERT INTO user_wards(user_id, ward_id) VALUES (1, 1)", "UPDATE user_wards SET ward_id = ward_id", "DELETE FROM user_wards"]) {
        expect(await asApp(d, () => failure(d, sql)), sql).toMatch(/permission denied/i);
      }
    } finally {
      await d.close();
    }
  });

  it("rollback 0002 ลบแค่ user_wards: 0001 ยังสมบูรณ์ (ตารางเดิมและข้อมูลเดิมอยู่ครบ) และรันซ้ำได้", async () => {
    const w = await addWard("WardA");
    await addUser("nurse1", w);
    await applyMigration(db, "0005_line_notify_rollback.sql");
    await applyMigration(db, "0005_line_notify_rollback.sql");
    await applyMigration(db, "0004_prehash_rollback.sql");
    await applyMigration(db, "0003_settings_rollback.sql");
    await applyMigration(db, "0002_user_wards_rollback.sql");
    await applyMigration(db, "0002_user_wards_rollback.sql");
    expect(await publicTables(db)).toEqual(EXPECTED_TABLES.filter((t) => t !== "user_wards" && t !== "admin_audit" && !LINE_NOTIFY_TABLES.includes(t)));
    const r = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM users");
    expect(r.rows[0].n).toBe(1);
    await applyMigration(db, "0002_user_wards.sql"); // ใส่กลับได้
    await applyMigration(db, "0003_settings.sql");
    await applyMigration(db, "0004_prehash.sql");
    await applyMigration(db, "0005_line_notify.sql");
    expect(await publicTables(db)).toEqual(EXPECTED_TABLES);
  });

  it("0002 บนฐานที่รันถึง 0001 เท่านั้น ใช้ได้ (ลำดับ migration)", async () => {
    const d = await newDbAt0001();
    try {
      await applyMigration(d, "0002_user_wards.sql");
      expect(await publicTables(d)).toEqual(EXPECTED_TABLES.filter((t) => t !== "admin_audit" && t !== "maintenance_schedule" && t !== "expiry_warn_settings" && t !== "notify_sent" && t !== "push_subscriptions" && t !== "line_lab_group" && !LINE_NOTIFY_TABLES.includes(t)));
    } finally {
      await d.close();
    }
  });
});

describe("0003: ตั้งค่า (รหัสชั่วคราว + admin_audit + สิทธิ์เขียน user_wards)", () => {
  const BCRYPT_OK = BCRYPT_LIKE;
  const addAdmin = async (username = "admin1"): Promise<number> => {
    const r = await db.query<{ id: number }>(
      "INSERT INTO users(username, password_state, password_hash, role) VALUES ($1, 'bcrypt', $2, 'admin') RETURNING id",
      [username, BCRYPT_OK],
    );
    return Number(r.rows[0].id);
  };
  const auditRow = (id: string, changes: string, actor: number) =>
    db.query("INSERT INTO admin_audit(id, actor_user_id, action, changes) VALUES ($1, $2, 'user_update', $3::jsonb)", [id, actor, changes]);

  it("password_must_change ใช้ได้เฉพาะรหัส bcrypt ที่มีเวลาหมดอายุ (legacy_sha256 / must_reset / ไม่มีเวลา ถูกปฏิเสธ)", async () => {
    const legacy = await failure(
      db,
      "INSERT INTO users(username, password_state, legacy_sha256, role, password_must_change, password_temp_expires_at) VALUES ('l1', 'legacy_sha256', $1, 'ward', true, now() + interval '1 day')",
      [SHA256_OF_NOTHING],
    );
    expect(legacy).toMatch(/users_temp_requires_bcrypt/);
    const reset = await failure(db, "INSERT INTO users(username, password_state, role, password_must_change, password_temp_expires_at) VALUES ('r1', 'must_reset', 'ward', true, now() + interval '1 day')");
    expect(reset).toMatch(/users_temp_requires_bcrypt/);
    const noExpiry = await failure(db, "INSERT INTO users(username, password_state, password_hash, role, password_must_change) VALUES ('n1', 'bcrypt', $1, 'ward', true)", [BCRYPT_OK]);
    expect(noExpiry).toMatch(/users_temp_requires_bcrypt/);
    const ok = await failure(
      db,
      "INSERT INTO users(username, password_state, password_hash, role, password_must_change, password_temp_expires_at) VALUES ('t1', 'bcrypt', $1, 'ward', true, now() + interval '1 day')",
      [BCRYPT_OK],
    );
    expect(ok).toBeNull();
  });

  it("ผู้ใช้เดิมได้ค่าเริ่มต้น password_must_change = false และไม่มีเวลาหมดอายุ", async () => {
    await addUser("old1");
    const r = await db.query<{ m: boolean; e: string | null }>("SELECT password_must_change AS m, password_temp_expires_at AS e FROM users WHERE username = 'old1'");
    expect(r.rows[0]).toEqual({ m: false, e: null });
  });

  it("admin_audit.changes ปฏิเสธคีย์ที่เป็นรหัส/แฮช/token ทุกระดับและทุกแบบตัวพิมพ์", async () => {
    const a = await addAdmin();
    let n = 0;
    for (const bad of [
      '[{"newPassword":"x"}]',
      '[{"password_hash":"x"}]',
      '[{"TempPassword":"x"}]',
      '[{"field":"role","before":{"sessionToken":"x"}}]',
      '[{"a":[{"b":{"PASSWORD ":"x"}}]}]',
      '[{"legacyHash":"x"}]',
      '[{"Token":"x"}]',
    ]) {
      expect(await failure(db, "INSERT INTO admin_audit(id, actor_user_id, action, changes) VALUES (gen_random_uuid(), $1, 'user_update', $2::jsonb)", [a, bad]), bad).toMatch(/check constraint/i);
      n++;
    }
    expect(n).toBe(7);
    // ค่าปกติ (ก่อน/หลัง) รับได้ รวมค่าว่างและค่าที่เป็นข้อความธรรมดา
    await auditRow("11111111-1111-4111-8111-111111111111", '[{"field":"role","before":"ward","after":"technician"}]', a);
    await auditRow("22222222-2222-4222-8222-222222222222", "[]", a);
  });

  it("admin_audit: action ต้องเป็นหนึ่งในที่กำหนด และ id (= requestId) ซ้ำไม่ได้", async () => {
    const a = await addAdmin();
    expect(
      await failure(db, "INSERT INTO admin_audit(id, actor_user_id, action) VALUES (gen_random_uuid(), $1, 'delete_everything')", [a]),
    ).toMatch(/check constraint/i);
    await auditRow("33333333-3333-4333-8333-333333333333", "[]", a);
    expect(await failure(db, "INSERT INTO admin_audit(id, actor_user_id, action) VALUES ('33333333-3333-4333-8333-333333333333', $1, 'user_update')", [a])).toMatch(/unique|duplicate/i);
  });

  it("role แอป (bgt_app): เพิ่ม/ลบ user_wards ได้ แก้ไม่ได้ · เพิ่ม/อ่าน admin_audit ได้ แก้/ลบ/TRUNCATE ไม่ได้", async () => {
    const a = await addAdmin();
    const w = await addWard("WardA");
    const t = await addUser("tech1");
    await asApp(db, async () => {
      await db.query("INSERT INTO user_wards(user_id, ward_id) VALUES ($1, $2)", [t, w]);
      expect((await db.query("SELECT 1 FROM user_wards")).rows).toHaveLength(1);
      await db.query("DELETE FROM user_wards WHERE user_id = $1", [t]);
      await db.query("INSERT INTO admin_audit(id, actor_user_id, action, target_user_id) VALUES (gen_random_uuid(), $1, 'user_create', $2)", [a, t]);
      expect((await db.query("SELECT 1 FROM admin_audit")).rows).toHaveLength(1);
    });
    for (const sql of ["UPDATE user_wards SET ward_id = ward_id", "UPDATE admin_audit SET action = 'user_update'", "DELETE FROM admin_audit", "TRUNCATE admin_audit"]) {
      expect(await asApp(db, () => failure(db, sql)), sql).toMatch(/permission denied/i);
    }
  });

  it("role แอปแก้คอลัมน์ใหม่ของ users ได้ (สิทธิ์ UPDATE ระดับตารางมาจาก 0001)", async () => {
    const u = await addUser("x1");
    const msg = await asApp(db, () =>
      failure(db, "UPDATE users SET password_must_change = false, password_temp_expires_at = NULL WHERE id = $1", [u]),
    );
    expect(msg).toBeNull();
  });

  it("rollback 0003: 0002 ยังสมบูรณ์ (user_wards และข้อมูลอยู่ สิทธิ์กลับเป็นอ่านอย่างเดียว) คอลัมน์/ตารางของ 0003 หาย รันซ้ำได้ ใส่กลับได้", async () => {
    const w = await addWard("WardA");
    const t = await addUser("tech1");
    await db.query("INSERT INTO user_wards(user_id, ward_id) VALUES ($1, $2)", [t, w]);
    await applyMigration(db, "0005_line_notify_rollback.sql");
    await applyMigration(db, "0005_line_notify_rollback.sql");
    await applyMigration(db, "0004_prehash_rollback.sql");
    await applyMigration(db, "0003_settings_rollback.sql");
    await applyMigration(db, "0005_line_notify_rollback.sql");
    await applyMigration(db, "0005_line_notify_rollback.sql");
    await applyMigration(db, "0004_prehash_rollback.sql");
    await applyMigration(db, "0003_settings_rollback.sql");
    expect(await publicTables(db)).toEqual(EXPECTED_TABLES.filter((x) => x !== "admin_audit" && !LINE_NOTIFY_TABLES.includes(x)));
    const cols = await db.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name IN ('password_must_change','password_temp_expires_at')");
    expect(cols.rows).toHaveLength(0);
    const kept = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM user_wards");
    expect(kept.rows[0].n).toBe(1);
    expect(await asApp(db, () => failure(db, "SELECT * FROM user_wards"))).toBeNull();
    for (const sql of ["INSERT INTO user_wards(user_id, ward_id) VALUES (1, 1)", "DELETE FROM user_wards"]) {
      expect(await asApp(db, () => failure(db, sql)), sql).toMatch(/permission denied/i);
    }
    await applyMigration(db, "0003_settings.sql");
    await applyMigration(db, "0005_line_notify.sql"); // 0005 ต่อจาก 0003 ได้เลย (ไม่ต้องใช้คอลัมน์ของ 0004)
    expect(await publicTables(db)).toEqual(EXPECTED_TABLES);
  });

  it("0003 ใช้บนฐานที่รันถึง 0002 และมีผู้ใช้อยู่แล้วได้ (ผู้ใช้เดิมไม่ถูกแตะ)", async () => {
    const d = await newDbAt0002();
    try {
      await d.query("INSERT INTO users(username, password_state, role) VALUES ('old1', 'must_reset', 'ward')");
      await applyMigration(d, "0003_settings.sql");
      const r = await d.query<{ username: string; m: boolean }>("SELECT username, password_must_change AS m FROM users");
      expect(r.rows).toEqual([{ username: "old1", m: false }]);
    } finally {
      await d.close();
    }
  });
});

describe("0004: password_prehash (รหัสใหม่ใช้ SHA-256 → base64 ก่อน bcrypt)", () => {
  const HASH = BCRYPT_LIKE;
  const insertUser = (username: string, state: string, prehash: boolean) =>
    failure(
      db,
      `INSERT INTO users(username, password_state, password_hash, legacy_sha256, role, password_prehash)
       VALUES ($1, $2, $3, $4, 'ward', $5)`,
      [username, state, state === "bcrypt" ? HASH : null, state === "legacy_sha256" ? SHA256_OF_NOTHING : null, prehash],
    );

  it("ผู้ใช้เดิมได้ค่าเริ่มต้น password_prehash = false (bcrypt ตรง ๆ ล็อกอินต่อได้)", async () => {
    await addUser("old1");
    const r = await db.query<{ p: boolean }>("SELECT password_prehash AS p FROM users WHERE username = 'old1'");
    expect(r.rows).toEqual([{ p: false }]);
  });

  it("password_prehash = true ใช้ได้เฉพาะสถานะ bcrypt (legacy_sha256 / must_reset ถูกปฏิเสธ)", async () => {
    expect(await insertUser("a1", "bcrypt", true)).toBeNull();
    expect(await insertUser("a2", "bcrypt", false)).toBeNull();
    expect(await insertUser("l1", "legacy_sha256", true)).toMatch(/users_prehash_requires_bcrypt/);
    expect(await insertUser("r1", "must_reset", true)).toMatch(/users_prehash_requires_bcrypt/);
    expect(await insertUser("l2", "legacy_sha256", false)).toBeNull();
  });

  it("ใช้ร่วมกับรหัสชั่วคราวของ 0003 ได้ (bcrypt + prehash + must_change + หมดอายุ)", async () => {
    expect(
      await failure(
        db,
        "INSERT INTO users(username, password_state, password_hash, role, password_prehash, password_must_change, password_temp_expires_at) VALUES ('t1', 'bcrypt', $1, 'ward', true, true, now() + interval '1 day')",
        [HASH],
      ),
    ).toBeNull();
  });

  it("role แอป (bgt_app) แก้คอลัมน์ใหม่ได้ (สิทธิ์ UPDATE ระดับตารางจาก 0001)", async () => {
    const u = await addUser("x1");
    expect(await asApp(db, () => failure(db, "UPDATE users SET password_state = 'bcrypt', password_hash = $2, password_prehash = true WHERE id = $1", [u, HASH]))).toBeNull();
  });

  it("rollback 0004: ผู้ใช้ prehash ถูกตั้งเป็น must_reset (แอดมินรีเซ็ตให้) ผู้ใช้ bcrypt ตรง ๆ ไม่ถูกแตะ; รันซ้ำได้; 0003 ยังสมบูรณ์; ใส่กลับได้", async () => {
    expect(await insertUser("pre1", "bcrypt", true)).toBeNull();
    expect(await insertUser("plain1", "bcrypt", false)).toBeNull();
    await applyMigration(db, "0004_prehash_rollback.sql");
    await applyMigration(db, "0004_prehash_rollback.sql");
    const col = await db.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'password_prehash'");
    expect(col.rows).toHaveLength(0);
    const rows = await db.query<{ username: string; password_state: string; has_hash: boolean }>(
      "SELECT username, password_state, password_hash IS NOT NULL AS has_hash FROM users ORDER BY username",
    );
    expect(rows.rows).toEqual([
      { username: "plain1", password_state: "bcrypt", has_hash: true },
      { username: "pre1", password_state: "must_reset", has_hash: false },
    ]);
    const m = await db.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'password_must_change'");
    expect(m.rows).toHaveLength(1);
    expect(await publicTables(db)).toEqual(EXPECTED_TABLES);
    await applyMigration(db, "0004_prehash.sql");
    expect(await insertUser("again1", "bcrypt", true)).toBeNull();
  });

  it("0004 ใช้บนฐานที่รันถึง 0003 และมีผู้ใช้ (รวมรหัสชั่วคราว) อยู่แล้วได้ โดยผู้ใช้เดิมไม่ถูกแตะ", async () => {
    const d = await newDbAt0003();
    try {
      await d.query(
        "INSERT INTO users(username, password_state, password_hash, role, password_must_change, password_temp_expires_at) VALUES ('t1', 'bcrypt', $1, 'ward', true, now() + interval '1 day')",
        [HASH],
      );
      await d.query("INSERT INTO users(username, password_state, role) VALUES ('imp1', 'must_reset', 'ward')");
      await applyMigration(d, "0004_prehash.sql");
      const r = await d.query<{ username: string; p: boolean; m: boolean }>("SELECT username, password_prehash AS p, password_must_change AS m FROM users ORDER BY username");
      expect(r.rows).toEqual([{ username: "imp1", p: false, m: false }, { username: "t1", p: false, m: true }]);
    } finally {
      await d.close();
    }
  });
});
