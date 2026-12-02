import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "./db";
import type { SessionUser } from "./auth";
import { dispatch } from "./rpc";
import { saveRecordForUser } from "./actions/records";
import { saveServiceReportForUser } from "./actions/service";
import { getLastRecordForUser } from "./actions/records";
import { getLogsForUser } from "./actions/logs";
import { newServerDb } from "@/test/pglite-db";
import { seedStatus, seedUser, seedUserWards, seedWard } from "@/test/seed";

let pg: PGlite;
let db: Db;
let icu: number;
let nurseId: number;
let techId: number;
let nurse: SessionUser;
let tech: SessionUser;
let admin: SessionUser;

beforeEach(async () => {
  ({ pg, db } = await newServerDb());
  icu = await seedWard(db, "ICU");
  await seedWard(db, "WardB");
  nurseId = await seedUser(db, { username: "nurse1", ward: icu, fullName: "พยาบาลสมมติ" });
  techId = await seedUser(db, { username: "tech1", role: "technician", fullName: "ช่างสมมติ", company: "บริษัทสมมติ" });
  await seedUserWards(db, techId, [icu]);
  nurse = { id: nurseId, username: "nurse1", fullName: "พยาบาลสมมติ", role: "ward", ward: "ICU", wards: ["ICU"], company: "", mustChangePassword: false };
  tech = { id: techId, username: "tech1", fullName: "ช่างสมมติ", role: "technician", ward: "", wards: ["ICU"], company: "บริษัทสมมติ", mustChangePassword: false };
  admin = { id: 999, username: "admin1", fullName: "ผู้ดูแลสมมติ", role: "admin", ward: "", wards: ["ICU", "WardB"], company: "", mustChangePassword: false };
});
afterEach(() => pg.close());

const rec = async (ward = "ICU") => ((await getLastRecordForUser(db, admin, ward)) as { record: Record<string, unknown> | null }).record;
const logs = async (ward = "ICU") => ((await getLogsForUser(db, admin, { ward, limit: 50 })) as { logs: Array<Record<string, unknown>> }).logs;
const count = async (table: string) => Number((await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n);

describe("saveRecord: ครั้งแรกและครั้งถัดไป (Code.js:709-739)", () => {
  it("ครั้งแรก (ยังไม่มีแถว): สร้างสถานะ + log 1 แถว ตอบรูปแบบเดิม", async () => {
    const res = (await saveRecordForUser(db, nurse, { ward: "icu", reagent: 90, reagentExpiry: "2027-01-31", reagentLot: "R1", wash: 80, qc: 70, comment: " ทดสอบ " })) as Record<string, unknown>;
    expect(res).toMatchObject({ success: true, message: "บันทึกสำเร็จ" });
    expect(String(res.logId)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await rec()).toMatchObject({ ward: "ICU", worker: "พยาบาลสมมติ", reagent: 90, reagentExpiry: "2027-01-31", reagentLot: "R1", wash: 80, qc: 70, comment: "ทดสอบ", deprotein: false, waste: "ไม่ได้ทิ้ง Waste" });
    const [log] = await logs();
    expect(log).toMatchObject({ id: res.logId, actor: { username: "nurse1", name: "พยาบาลสมมติ" }, isLegacy: false, schemaVersion: 2, eventTypes: ["status_update", "comment"] });
    const a = (await db.query("SELECT source, actor_user_id, ward_id FROM audit_log")).rows[0];
    expect(a).toMatchObject({ source: "web", actor_user_id: nurseId, ward_id: icu });
    expect((await db.query("SELECT updated_by_user_id FROM reagent_status")).rows[0].updated_by_user_id).toBe(nurseId);
  });
  it("ครั้งถัดไป: ค่าที่ไม่ส่ง/ส่งว่างคงของเดิม (reagent '' ไม่ลบ) และ changes ตรงกับของเดิม", async () => {
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90, reagentLot: "R1", reagentExpiry: "2027-01-31", wash: 80 });
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: "", reagentLot: "", reagentExpiry: "", wash: 75 });
    expect(await rec()).toMatchObject({ reagent: 90, reagentLot: "R1", reagentExpiry: "2027-01-31", wash: 75 });
    const [latest] = await logs();
    expect(latest.changes).toEqual([{ field: "wash", before: 80, after: 75 }]);
    expect(latest.eventTypes).toEqual(["status_update"]);
  });
  it("reagentPackChanged ตั้งวันที่เปลี่ยนแพ็กเป็นเวลาบันทึก; ครั้งถัดไปที่ไม่เปลี่ยนแพ็กคงค่าเดิม", async () => {
    const before = Date.now();
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90, reagentPackChanged: true });
    const first = (await rec())!.reagentChangedAt as string;
    expect(Date.parse(first)).toBeGreaterThanOrEqual(before - 1);
    expect(Date.parse(first)).toBeLessThanOrEqual(Date.now() + 1);
    expect((await rec())!.washChangedAt).toBe("");
    await saveRecordForUser(db, nurse, { ward: "ICU", wash: 50, washPackChanged: true });
    expect(await rec()).toMatchObject({ reagentChangedAt: first });
    expect((await rec())!.washChangedAt).not.toBe("");
    expect((await logs())[0].eventTypes).toEqual(["pack_change", "status_update"]);
  });
  it("ค่า % นอก 0–100 ถูกปฏิเสธ และไม่มีอะไรถูกเขียน", async () => {
    for (const bad of [101, -1, "250", 1e9]) {
      await expect(saveRecordForUser(db, nurse, { ward: "ICU", reagent: bad })).rejects.toThrow(/reagent/i);
    }
    await expect(saveRecordForUser(db, nurse, { ward: "ICU", wash: 100.5 })).rejects.toThrow(/wash/i);
    await expect(saveRecordForUser(db, nurse, { ward: "ICU", qc: -0.5 })).rejects.toThrow(/qc/i);
    expect(await count("reagent_status")).toBe(0);
    expect(await count("audit_log")).toBe(0);
  });
  it("ค่าที่ส่งมาคือเปอร์เซ็นต์ตรง ๆ (0.5 = 0.5%, 1 = 1%), ขอบ 0 และ 100 รับได้", async () => {
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 0.5, wash: 1, qc: 100 });
    expect(await rec()).toMatchObject({ reagent: 0.5, wash: 1, qc: 100 });
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: "1", wash: "0,5", qc: 0 });
    expect(await rec()).toMatchObject({ reagent: 1, wash: 0.5, qc: 0 });
  });
  it("ค่าที่ฐานเก็บไม่ได้ถูกปฏิเสธ (วันที่เสีย, waste แปลก) แทนที่จะล้มกลางทาง", async () => {
    await expect(saveRecordForUser(db, nurse, { ward: "ICU", reagentExpiry: "2027-02-31" })).rejects.toThrow(/date/i);
    await expect(saveRecordForUser(db, nurse, { ward: "ICU", washExpiry: "tomorrow" })).rejects.toThrow(/date/i);
    await expect(saveRecordForUser(db, nurse, { ward: "ICU", waste: "อย่างอื่น" })).rejects.toThrow(/waste/i);
    expect(await count("audit_log")).toBe(0);
  });
  it("รับวันที่แบบ ISO เต็ม (เก็บเฉพาะวัน) และบันทึกเยี่ยมช่างจากหน้าปกติ", async () => {
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 10, qcExpiry: "2027-05-06T00:00:00.000Z", serviceVisit: true, serviceCompany: "บ.สมมติ", serviceTechnician: "ช่าง ก", serviceWork: " PM ", servicePmPerformed: true, deprotein: true, waste: "ทิ้ง Waste" });
    expect(await rec()).toMatchObject({ qcExpiry: "2027-05-06", serviceVisit: true, serviceCompany: "บ.สมมติ", serviceWork: "PM", servicePmPerformed: true, deprotein: true, waste: "ทิ้ง Waste" });
    expect((await logs())[0].eventTypes).toEqual(["status_update", "maintenance", "service_visit", "waste"]);
  });
});

describe("saveRecord: สิทธิ์และหอ", () => {
  it("technician ห้าม; หอคนละหอ/หอว่างตามกฎเดิม", async () => {
    await expect(saveRecordForUser(db, tech, { ward: "ICU", reagent: 1 })).rejects.toThrow("Technician users can only submit service reports");
    await expect(saveRecordForUser(db, nurse, { ward: "WardB", reagent: 1 })).rejects.toThrow("Forbidden ward");
    await expect(saveRecordForUser(db, nurse, { reagent: 1 })).rejects.toThrow("Ward is required");
    await expect(saveRecordForUser(db, nurse, undefined as never)).rejects.toThrow("Ward is required");
  });
  it("หอที่ไม่มีในตาราง wards -> Forbidden ward (พฤติกรรมต่างจาก Apps Script ที่สร้างแถวให้ หอต้องมีอยู่ก่อน)", async () => {
    await expect(saveRecordForUser(db, admin, { ward: "หอใหม่ที่ไม่มี", reagent: 1 })).rejects.toThrow("Forbidden ward");
    expect(await count("wards")).toBe(2);
    expect(await count("audit_log")).toBe(0);
  });
  it("worker/ผู้กระทำมาจาก session ไม่ใช่จาก body", async () => {
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 1, worker: "ปลอม", actor: { username: "x" }, actorUsername: "x", timestamp: "2000-01-01T00:00:00.000Z" });
    const [log] = await logs();
    expect(log).toMatchObject({ worker: "พยาบาลสมมติ", actor: { username: "nurse1" } });
    expect(String(log.timestamp).startsWith("2000")).toBe(false);
  });
});

describe("saveRecord: บันทึกพร้อมกัน (ข้อ 4 ของจุดที่ต้องระวัง)", () => {
  it("2 คำขอพร้อมกันในหอเดียวที่ยังไม่มีแถว -> log 2 แถว, ไม่เสียข้อมูล, สถานะตรงกับ log ล่าสุด", async () => {
    const [a, b] = await Promise.all([
      saveRecordForUser(db, nurse, { ward: "ICU", reagent: 11, wash: 50 }),
      saveRecordForUser(db, nurse, { ward: "ICU", reagent: 22 }),
    ]);
    expect(a).toMatchObject({ success: true });
    expect(b).toMatchObject({ success: true });
    expect(await count("audit_log")).toBe(2);
    expect(await count("reagent_status")).toBe(1);
    const [latest, older] = await logs();
    expect(Date.parse(String(latest.timestamp))).toBeGreaterThan(Date.parse(String(older.timestamp)));
    const status = (await rec())!;
    expect(status.timestamp).toBe(latest.timestamp);
    expect(status.reagent).toBe(latest.reagent);
    expect(status.wash).toBe(50); // ไม่ว่าลำดับใด ค่า wash จากคำขอแรกไม่หาย
  });
  it("คำขอพร้อมกันหลายตัว (6) ได้ log ครบ และเวลา log ไม่ซ้ำกัน", async () => {
    await Promise.all([1, 2, 3, 4, 5, 6].map((n) => saveRecordForUser(db, nurse, { ward: "ICU", reagent: n * 10 })));
    expect(await count("audit_log")).toBe(6);
    const times = new Set((await logs()).map((l) => l.timestamp));
    expect(times.size).toBe(6);
  });
  it("นาฬิกาเท่าเดิม/ย้อนหลัง (หลายเครื่อง) เวลาของ log ก็ไม่ซ้ำและเรียงตามลำดับบันทึก", async () => {
    const spy = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-05T00:00:00.000Z"));
    try {
      await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 11 });
      spy.mockReturnValue(Date.parse("2026-11-04T00:00:00.000Z")); // นาฬิกาถอยหลัง
      await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 22 });
    } finally {
      spy.mockRestore();
    }
    const [latest, older] = await logs();
    expect(latest.reagent).toBe(22);
    expect(older.reagent).toBe(11);
    expect(Date.parse(String(latest.timestamp))).toBeGreaterThan(Date.parse(String(older.timestamp)));
  });
  it("ล้มกลางทาง (ฐานปฏิเสธ) -> ย้อนทั้งก้อน ไม่มี log ค้างโดยไม่มีสถานะ", async () => {
    await pg.exec("ALTER TABLE audit_log ADD CONSTRAINT boom CHECK (comment <> 'BOOM')");
    await expect(saveRecordForUser(db, nurse, { ward: "ICU", reagent: 5, comment: "BOOM" })).rejects.toThrow();
    expect(await count("reagent_status")).toBe(0);
    expect(await count("audit_log")).toBe(0);
  });
});

describe("saveServiceReport (Code.js:612)", () => {
  it("technician ส่งรายงาน: ใช้ชื่อ/บริษัทจาก session ไม่ใช่จาก body; ไม่แตะสถานะล่าสุด", async () => {
    await seedStatus(db, icu, { reagent_pct: 33 });
    const res = (await saveServiceReportForUser(db, tech, { ward: "icu", serviceWork: " เปลี่ยนชิ้นส่วน ", comment: " หมายเหตุ ", servicePmPerformed: true, serviceWashChanged: true,
      serviceCompany: "ปลอม", serviceTechnician: "ปลอม", worker: "ปลอม" })) as Record<string, unknown>;
    expect(res).toMatchObject({ success: true, message: "บันทึกรายงานงานช่างสำเร็จ" });
    const [log] = await logs();
    expect(log).toMatchObject({
      id: res.logId, worker: "ช่างสมมติ", serviceVisit: true, serviceCompany: "บริษัทสมมติ", serviceTechnician: "ช่างสมมติ", serviceWork: "เปลี่ยนชิ้นส่วน",
      servicePmPerformed: true, serviceWashChanged: true, serviceReagentChanged: false, comment: "หมายเหตุ", reagent: null, waste: "ไม่ได้ทิ้ง Waste",
      actor: { username: "tech1", name: "ช่างสมมติ" }, eventTypes: ["service_visit", "comment"], isLegacy: false, schemaVersion: 2,
    });
    expect((log.changes as Array<{ field: string }>).map((c) => c.field)).toEqual([
      "serviceCompany", "serviceTechnician", "serviceWork", "servicePmPerformed", "serviceReagentChanged", "serviceWashChanged", "serviceQcChanged", "comment",
    ]);
    expect(await rec()).toMatchObject({ reagent: 33 });
    expect((await db.query("SELECT source, actor_user_id FROM audit_log")).rows[0]).toMatchObject({ source: "web", actor_user_id: techId });
  });
  it("ไม่มี comment -> eventTypes เป็น service_visit อย่างเดียว", async () => {
    await saveServiceReportForUser(db, tech, { ward: "ICU", serviceWork: "ตรวจเช็ก" });
    expect((await logs())[0].eventTypes).toEqual(["service_visit"]);
  });
  it("สิทธิ์: เฉพาะ technician; ต้องมี serviceWork; หอตามสิทธิ์; หอที่ไม่มี -> Forbidden ward", async () => {
    await expect(saveServiceReportForUser(db, nurse, { ward: "ICU", serviceWork: "x" })).rejects.toThrow("Only technician users can submit service reports");
    await expect(saveServiceReportForUser(db, admin, { ward: "ICU", serviceWork: "x" })).rejects.toThrow("Only technician users can submit service reports");
    await expect(saveServiceReportForUser(db, tech, { ward: "ICU", serviceWork: "   " })).rejects.toThrow("Service work is required");
    await expect(saveServiceReportForUser(db, tech, { ward: "ICU" })).rejects.toThrow("Service work is required");
    await expect(saveServiceReportForUser(db, tech, { ward: "WardB", serviceWork: "x" })).rejects.toThrow("Forbidden ward");
    const ghost = await seedUser(db, { username: "tech2", role: "technician" });
    await expect(saveServiceReportForUser(db, { ...tech, id: ghost, wards: ["หอผี"] }, { ward: "หอผี", serviceWork: "x" })).rejects.toThrow("Forbidden ward");
    expect(await count("audit_log")).toBe(0);
  });
});

describe("ผ่าน /api/rpc (dispatch): รูปแบบ body เดียวกับ Apps Script ({action, data, sessionToken})", () => {
  it("ล็อกอิน -> saveRecord -> getLastRecord/getLogs เห็นข้อมูลที่เพิ่งบันทึก; technician -> saveServiceReport", async () => {
    await seedUser(db, { username: "nurse2", password: "pw-n2", ward: icu });
    const t2 = await seedUser(db, { username: "tech2", password: "pw-t2", role: "technician", company: "บ.ช่าง" });
    await seedUserWards(db, t2, [icu]);
    const nt = ((await dispatch(db, { action: "login", username: "nurse2", password: "pw-n2" })) as { sessionToken: string }).sessionToken;
    const tt = ((await dispatch(db, { action: "login", username: "tech2", password: "pw-t2" })) as { sessionToken: string }).sessionToken;
    expect(await dispatch(db, { action: "saveRecord", data: { ward: "ICU", reagent: 77 }, sessionToken: nt })).toMatchObject({ success: true, message: "บันทึกสำเร็จ" });
    expect(await dispatch(db, { action: "getLastRecord", ward: "ICU", sessionToken: nt })).toMatchObject({ record: { reagent: 77 } });
    expect(await dispatch(db, { action: "saveRecord", data: { ward: "ICU", reagent: 1 }, sessionToken: tt })).toEqual({ success: false, message: "Technician users can only submit service reports" });
    expect(await dispatch(db, { action: "saveServiceReport", data: { ward: "ICU", serviceWork: "PM" }, sessionToken: tt })).toMatchObject({ success: true });
    expect(await dispatch(db, { action: "getLogs", ward: "ICU", sessionToken: tt })).toMatchObject({ logs: [{ serviceVisit: true, actor: { username: "tech2" } }] });
    expect(await dispatch(db, { action: "saveRecord", sessionToken: nt })).toEqual({ success: false, message: "Ward is required" });
    expect(await dispatch(db, { action: "saveRecord", data: { ward: "ICU", reagent: 5 } })).toEqual({ success: false, message: "Unauthorized" });
  });
});

describe("ช่างดูแลหลายหอ (งาน 2.4): saveServiceReport ผ่าน /api/rpc ด้วย session จริง", () => {
  it("ผูก ICU + WardB: ส่งรายงานได้ทั้งสองหอ; WardC (มีอยู่แต่ไม่ได้ผูก) = Forbidden ward และไม่มี log เพิ่ม", async () => {
    const wardC = await seedWard(db, "WardC");
    expect(wardC).toBeGreaterThan(0);
    const t = await seedUser(db, { username: "tech5", password: "pw-t5", role: "technician", company: "บ.ช่าง" });
    const wardBId = Number((await db.query("SELECT id FROM wards WHERE name = 'WardB'")).rows[0].id);
    await seedUserWards(db, t, [icu, wardBId]);
    const token = ((await dispatch(db, { action: "login", username: "tech5", password: "pw-t5" })) as { sessionToken: string }).sessionToken;
    expect(await dispatch(db, { action: "saveServiceReport", data: { ward: "ICU", serviceWork: "PM" }, sessionToken: token })).toMatchObject({ success: true });
    expect(await dispatch(db, { action: "saveServiceReport", data: { ward: "wardb", serviceWork: "PM" }, sessionToken: token })).toMatchObject({ success: true });
    expect(await dispatch(db, { action: "saveServiceReport", data: { ward: "WardC", serviceWork: "PM" }, sessionToken: token })).toEqual({ success: false, message: "Forbidden ward" });
    expect(await count("audit_log")).toBe(2);
  });
  it("ช่างที่มีแต่ users.ward_id (ไม่มี user_wards) ส่งรายงานไม่ได้", async () => {
    await seedUser(db, { username: "tech6", password: "pw-t6", role: "technician", ward: icu });
    const token = ((await dispatch(db, { action: "login", username: "tech6", password: "pw-t6" })) as { sessionToken: string }).sessionToken;
    expect(await dispatch(db, { action: "saveServiceReport", data: { ward: "ICU", serviceWork: "PM" }, sessionToken: token })).toEqual({ success: false, message: "Forbidden ward" });
  });
});

// ---------- งาน 2.2: requestId กันบันทึกซ้ำ ----------
const RID = "123e4567-e89b-42d3-a456-426614174000";
const RID2 = "223e4567-e89b-42d3-a456-426614174000";
const spyDb = (inner: Db, log: string[]): Db => ({
  query: (sql, params) => { log.push(sql); return inner.query(sql, params); },
  transaction: (fn) => inner.transaction((tx) => fn({ query: (sql, params) => { log.push(sql); return tx.query(sql, params); } })),
});
const auditIds = async () => (await db.query("SELECT id FROM audit_log ORDER BY id")).rows.map((r) => String(r.id));

describe("saveRecord: requestId (UUID) กันบันทึกซ้ำ", () => {
  it("ส่ง requestId เดิม 2 ครั้ง -> audit_log แถวเดียว; ครั้งที่สองตอบ success:true พร้อม logId เดิม และไม่แตะสถานะ", async () => {
    const first = (await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90, requestId: RID })) as { success: boolean; logId: string };
    const stamp = (await db.query("SELECT updated_at FROM reagent_status")).rows[0].updated_at;
    const second = (await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90, requestId: RID })) as { success: boolean; message: string; logId: string };
    expect(first).toMatchObject({ success: true, message: "บันทึกสำเร็จ", logId: RID });
    expect(second).toEqual({ success: true, message: "บันทึกสำเร็จ", logId: first.logId });
    expect(await auditIds()).toEqual([RID]);
    expect((await db.query("SELECT updated_at FROM reagent_status")).rows[0].updated_at).toEqual(stamp);
  });

  it("requestId เดิมแต่ค่าในคำขอต่างกัน = คำขอเดิม (ไม่เขียนซ้ำ ไม่เขียนทับ)", async () => {
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90, requestId: RID });
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 10, requestId: RID });
    expect(await rec()).toMatchObject({ reagent: 90 });
    expect(await count("audit_log")).toBe(1);
  });

  it("requestId ต่างกัน -> บันทึกทั้งสองครั้ง", async () => {
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90, requestId: RID });
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 80, requestId: RID2 });
    expect(await auditIds()).toEqual([RID, RID2]);
    expect(await rec()).toMatchObject({ reagent: 80 });
  });

  it("ไม่ส่ง requestId (หรือ null) -> ทำงานเหมือนเดิม: ทุกครั้งสร้างแถวใหม่ id สุ่ม", async () => {
    const a = (await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90 })) as { logId: string };
    const b = (await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90, requestId: null })) as { logId: string };
    expect(a.logId).not.toBe(b.logId);
    expect(a.logId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await count("audit_log")).toBe(2);
  });

  it("requestId ที่ไม่ใช่ UUID -> Invalid requestId และไม่เขียนอะไร", async () => {
    for (const bad of ["", "abc", "123e4567-e89b-42d3-a456-42661417400", "123e4567-e89b-42d3-a456-42661417400g", `${RID} `, 123, true, {}, [RID]]) {
      await expect(saveRecordForUser(db, nurse, { ward: "ICU", reagent: 1, requestId: bad }), JSON.stringify(bad)).rejects.toThrow("Invalid requestId");
    }
    expect(await count("audit_log")).toBe(0);
    expect(await count("reagent_status")).toBe(0);
    expect(await dispatch(db, { action: "saveRecord", data: { ward: "ICU", reagent: 1, requestId: "x" }, sessionToken: "none" })).toEqual({ success: false, message: "Unauthorized" });
  });

  it("ตัวพิมพ์ใหญ่/เล็กของ UUID ถือเป็นค่าเดียวกัน และ id ที่เก็บเป็นตัวพิมพ์เล็ก", async () => {
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90, requestId: RID.toUpperCase() });
    const again = (await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90, requestId: RID })) as { logId: string };
    expect(again.logId).toBe(RID);
    expect(await auditIds()).toEqual([RID]);
  });

  it("ส่ง requestId เดียวกันพร้อมกัน 2 คำขอ -> แถวเดียว ตอบสำเร็จทั้งคู่ด้วย logId เดียวกัน", async () => {
    const [a, b] = (await Promise.all([
      saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90, requestId: RID }),
      saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90, requestId: RID }),
    ])) as Array<{ success: boolean; logId: string }>;
    expect([a.success, b.success]).toEqual([true, true]);
    expect(a.logId).toBe(b.logId);
    expect(await auditIds()).toEqual([RID]);
  });

  it("requestId ที่ตรงกับประวัติของหอ/ผู้ใช้อื่น -> Invalid requestId ไม่ถูกกลืนเป็น 'บันทึกซ้ำ' เงียบ ๆ", async () => {
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 90, requestId: RID });
    await expect(saveRecordForUser(db, admin, { ward: "WardB", reagent: 5, requestId: RID })).rejects.toThrow("Invalid requestId");
    await expect(saveRecordForUser(db, { ...nurse, id: nurse.id + 1000 }, { ward: "ICU", reagent: 5, requestId: RID })).rejects.toThrow("Invalid requestId");
    expect(await auditIds()).toEqual([RID]);
    expect(await rec("WardB")).toBeNull();
  });

  it("ตรวจซ้ำอยู่ใน transaction หลังได้ advisory lock ของหอ และก่อนเขียนใด ๆ (ไม่พึ่งการจับ unique violation)", async () => {
    const log: string[] = [];
    const spied = spyDb(db, log);
    await saveRecordForUser(spied, nurse, { ward: "ICU", reagent: 90, requestId: RID });
    const at = (needle: string) => log.findIndex((s) => s.includes(needle));
    expect(at("BEGIN")).toBe(-1); // transaction เปิดโดย db.transaction (ไม่ใช่คำสั่งที่ spy เห็น)
    const lock = at("pg_advisory_xact_lock");
    const check = at("FROM audit_log WHERE id");
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(check).toBeGreaterThan(lock);
    expect(at("INSERT INTO reagent_status")).toBeGreaterThan(check);
    expect(at("INSERT INTO audit_log")).toBeGreaterThan(check);
    // รอบที่สอง: ตรวจเจอ -> ไม่มีคำสั่งเขียนเลย
    log.length = 0;
    await saveRecordForUser(spied, nurse, { ward: "ICU", reagent: 90, requestId: RID });
    expect(log.filter((s) => /^\s*(INSERT|UPDATE|DELETE)/i.test(s))).toEqual([]);
    expect(log.some((s) => s.includes("pg_advisory_xact_lock"))).toBe(true);
  });

  it("ผ่าน /api/rpc: ส่ง saveRecord ซ้ำด้วย requestId เดิม (เน็ตช้าแล้วกดซ้ำ) ได้ log แถวเดียว", async () => {
    await seedUser(db, { username: "nurse2", password: "pw-n2", ward: icu });
    const t = ((await dispatch(db, { action: "login", username: "nurse2", password: "pw-n2" })) as { sessionToken: string }).sessionToken;
    const body = { action: "saveRecord", data: { ward: "ICU", reagent: 77, requestId: RID }, sessionToken: t };
    const r1 = (await dispatch(db, body)) as { success: boolean; logId: string };
    const r2 = (await dispatch(db, body)) as { success: boolean; logId: string };
    expect(r1.success && r2.success).toBe(true);
    expect(r2.logId).toBe(r1.logId);
    expect(await count("audit_log")).toBe(1);
    expect(await dispatch(db, { ...body, data: { ward: "ICU", reagent: 1, requestId: "nope" } })).toEqual({ success: false, message: "Invalid requestId" });
  });
});

describe("saveServiceReport: requestId (UUID) กันบันทึกซ้ำ + ล็อกต่อหอ", () => {
  const report = (extra: Record<string, unknown> = {}) => ({ ward: "ICU", serviceWork: "PM", ...extra });

  it("ส่ง requestId เดิม 2 ครั้ง -> แถวเดียว ครั้งที่สองตอบ success:true พร้อม logId เดิม", async () => {
    const first = (await saveServiceReportForUser(db, tech, report({ requestId: RID }))) as { logId: string };
    const second = (await saveServiceReportForUser(db, tech, report({ requestId: RID }))) as Record<string, unknown>;
    expect(first.logId).toBe(RID);
    expect(second).toEqual({ success: true, message: "บันทึกรายงานงานช่างสำเร็จ", logId: RID });
    expect(await auditIds()).toEqual([RID]);
  });

  it("ไม่ส่ง requestId -> ทำงานเหมือนเดิม (สองครั้ง = สองแถว); requestId ไม่ใช่ UUID -> Invalid requestId ไม่เขียน", async () => {
    await saveServiceReportForUser(db, tech, report());
    await saveServiceReportForUser(db, tech, report());
    expect(await count("audit_log")).toBe(2);
    for (const bad of ["", "abc", 5, {}]) {
      await expect(saveServiceReportForUser(db, tech, report({ requestId: bad })), JSON.stringify(bad)).rejects.toThrow("Invalid requestId");
    }
    expect(await count("audit_log")).toBe(2);
  });

  it("ส่ง requestId เดียวกันพร้อมกัน 2 คำขอ -> แถวเดียว", async () => {
    const [a, b] = (await Promise.all([saveServiceReportForUser(db, tech, report({ requestId: RID })), saveServiceReportForUser(db, tech, report({ requestId: RID }))])) as Array<{ logId: string }>;
    expect(a.logId).toBe(b.logId);
    expect(await auditIds()).toEqual([RID]);
  });

  it("requestId ของผู้ใช้/หออื่น -> Invalid requestId", async () => {
    await saveRecordForUser(db, nurse, { ward: "ICU", reagent: 1, requestId: RID });
    await expect(saveServiceReportForUser(db, tech, report({ requestId: RID }))).rejects.toThrow("Invalid requestId");
    expect(await auditIds()).toEqual([RID]);
  });

  it("มี advisory lock ต่อหอ (ชุดเดียวกับ saveRecord) ก่อนตรวจซ้ำ และก่อนเขียน", async () => {
    const log: string[] = [];
    await saveServiceReportForUser(spyDb(db, log), tech, report({ requestId: RID }));
    const at = (needle: string) => log.findIndex((s) => s.includes(needle));
    const lock = at("pg_advisory_xact_lock(1001");
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(at("FROM audit_log WHERE id")).toBeGreaterThan(lock);
    expect(at("INSERT INTO audit_log")).toBeGreaterThan(at("FROM audit_log WHERE id"));
    log.length = 0;
    await saveServiceReportForUser(spyDb(db, log), tech, report({ requestId: RID }));
    expect(log.filter((s) => /^\s*(INSERT|UPDATE|DELETE)/i.test(s))).toEqual([]);
  });

  it("ไม่ส่ง requestId ก็ยังล็อกต่อหอ (เขียนแถวประวัติของหอเดียวกันทีละคำขอ)", async () => {
    const log: string[] = [];
    await saveServiceReportForUser(spyDb(db, log), tech, report());
    expect(log.findIndex((s) => s.includes("pg_advisory_xact_lock(1001"))).toBeGreaterThanOrEqual(0);
    expect(log.some((s) => s.includes("FROM audit_log WHERE id"))).toBe(false);
  });
});
