import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "./db";
import type { SessionUser } from "./auth";
import { dispatch } from "./rpc";
import { getWardsForUser } from "./actions/wards";
import { getLastRecordForUser, getWardDataBatchForUser } from "./actions/records";
import { getLogsForUser } from "./actions/logs";
import { newServerDb } from "@/test/pglite-db";
import { seedLog, seedStatus, seedUser, seedUserWards, seedWard } from "@/test/seed";

let pg: PGlite;
let db: Db;
let icu: number;
let wardB: number;
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
  icu = await seedWard(db, " ICU ");        // ชื่อมีช่องว่างหัวท้าย (ข้อ 3 ของจุดที่ต้องระวัง)
  wardB = await seedWard(db, "WardB");
  await seedWard(db, "Hidden", false);       // พบเฉพาะใน Records/Logs ไม่อยู่ในชีต Wards
});
afterEach(() => pg.close());

const u = (over: Partial<SessionUser>): SessionUser => {
  const base = { id: 1, username: "nurse1", fullName: "พยาบาลสมมติ", role: "ward" as const, ward: " ICU ", company: "", mustChangePassword: false, ...over };
  return { ...base, wards: over.wards ?? (base.ward.trim() ? [base.ward.trim()] : []) };
};
const admin = u({ role: "admin", ward: "", wards: ["ICU", "WardB"] }); // wards ของ admin มาจาก session (ทดสอบที่ auth.test.ts)
const tech = u({ role: "technician", username: "tech1", fullName: "ช่างสมมติ", company: "บริษัทสมมติ", ward: "", wards: ["ICU"] });

describe("getWards", () => {
  it("admin เห็นทุกหอที่ session ระบุ (ตามลำดับ)", async () => {
    expect(await getWardsForUser(admin)).toEqual({ success: true, wards: ["ICU", "WardB"] });
  });
  it("ช่างเห็นเฉพาะหอที่ผูกไว้ (หลายหอได้)", async () => {
    expect(await getWardsForUser(u({ role: "technician", ward: "", wards: ["ICU", "WardB"] }))).toEqual({ success: true, wards: ["ICU", "WardB"] });
    expect(await getWardsForUser(u({ role: "technician", ward: "", wards: [] }))).toEqual({ success: true, wards: [] });
  });
  it("ไม่ใช่ admin เห็นหอตัวเองหอเดียว / ไม่มีหอ = ว่าง", async () => {
    expect(await getWardsForUser(u({}))).toEqual({ success: true, wards: ["ICU"] });
    expect(await getWardsForUser(u({ ward: "" }))).toEqual({ success: true, wards: [] });
  });
});

describe("getLastRecord", () => {
  beforeEach(async () => {
    await seedStatus(db, icu, {
      reagent_pct: 90, reagent_expiry: "2027-01-31", reagent_lot: "LOT-R1", reagent_changed_at: "2026-10-30T01:02:03.004Z",
      wash_pct: 55.5, wash_expiry: null, qc_pct: null, comment: "หมายเหตุสมมติ", deprotein: true, waste: "ทิ้ง Waste",
      service_visit: true, service_company: "บริษัทสมมติ", service_technician: "ช่างสมมติ", service_work: "PM", service_pm_performed: true,
    });
  });
  it("รูปแบบฟิลด์เดียวกับ toObj_ (Code.js:299): ตัวเลข, yyyy-mm-dd, ISO, '' แทนค่าว่าง", async () => {
    const res = await getLastRecordForUser(db, admin, "ICU");
    expect(res).toEqual({
      success: true,
      record: {
        timestamp: "2026-11-01T03:04:05.678Z", ward: " ICU ", worker: "ผู้ทดสอบ",
        reagent: 90, reagentExpiry: "2027-01-31", reagentLot: "LOT-R1", reagentChangedAt: "2026-10-30T01:02:03.004Z",
        wash: 55.5, washExpiry: "", washLot: "", washChangedAt: "",
        qc: null, qcExpiry: "", qcLot: "", qcChangedAt: "",
        serviceVisit: true, serviceCompany: "บริษัทสมมติ", serviceTechnician: "ช่างสมมติ", serviceWork: "PM", servicePmPerformed: true,
        serviceReagentChanged: false, serviceWashChanged: false, serviceQcChanged: false,
        comment: "หมายเหตุสมมติ", deprotein: true, condition: false, waste: "ทิ้ง Waste",
      },
    });
  });
  it("หอที่พิมพ์ต่างแค่ตัวพิมพ์/ช่องว่าง (' ICU ' กับ 'icu') หาเจอ ทั้ง admin และผู้ใช้หอนั้น", async () => {
    for (const [user, ask] of [[admin, "icu"], [admin, "  IcU "], [u({}), "icu"]] as const) {
      const res = (await getLastRecordForUser(db, user, ask)) as { record: { reagent: number } | null };
      expect(res.record?.reagent).toBe(90);
    }
  });
  it("หอที่ยังไม่มีบันทึก หรือไม่มีหอนี้ -> record: null", async () => {
    expect(await getLastRecordForUser(db, admin, "WardB")).toEqual({ success: true, record: null });
    expect(await getLastRecordForUser(db, admin, "NoSuchWard")).toEqual({ success: true, record: null });
  });
  it("สิทธิ์: technician ห้าม, หอคนละหอ Forbidden ward, หอว่าง Ward is required", async () => {
    await expect(getLastRecordForUser(db, tech, "ICU")).rejects.toThrow("Technician users cannot view reagent records");
    await expect(getLastRecordForUser(db, u({}), "WardB")).rejects.toThrow("Forbidden ward");
    await expect(getLastRecordForUser(db, admin, "")).rejects.toThrow("Ward is required");
  });
});

describe("getLogs", () => {
  it("รูปแบบเดียวกับ toLogObj_ (Code.js:325) เรียงใหม่ไปเก่า และเฉพาะหอที่ขอ", async () => {
    await seedLog(db, icu, { id: "a1", occurred_at: "2026-11-01T01:00:00.000Z", reagent_pct: 80, reagent_expiry: "2027-02-01", event_types: ["pack_change", "status_update"],
      changes: JSON.stringify([{ field: "reagent", before: 70, after: 80 }]), comment: "ทดสอบ" });
    await seedLog(db, icu, { id: "a2", occurred_at: "2026-11-02T01:00:00.000Z", schema_version: 0, actor_name: "", worker: "คนทำสมมติ" });
    await seedLog(db, wardB, { id: "b1" });
    const res = (await getLogsForUser(db, admin, { ward: "icu" })) as { logs: Array<Record<string, unknown>>; nextCursor: unknown; hasMore: boolean };
    expect(res.logs.map((l) => l.id)).toEqual(["a2", "a1"]);
    expect(res.hasMore).toBe(false);
    expect(res.nextCursor).toBeNull();
    expect(res.logs[1]).toMatchObject({
      id: "a1", timestamp: "2026-11-01T01:00:00.000Z", ward: " ICU ", reagent: 80, reagentExpiry: "2027-02-01", comment: "ทดสอบ",
      actor: { username: "nurse1", name: "พยาบาลสมมติ" }, eventTypes: ["pack_change", "status_update"],
      changes: [{ field: "reagent", before: 70, after: 80 }], isLegacy: false, schemaVersion: 2,
    });
    // แถวเก่า: ไม่มีชื่อผู้กระทำ -> ใช้ worker, schemaVersion < 2 -> isLegacy
    expect(res.logs[0]).toMatchObject({ actor: { username: "nurse1", name: "คนทำสมมติ" }, isLegacy: true, schemaVersion: 0 });
  });
  it("ตัวกรองวันที่ใช้เวลาไทย (dateFrom/dateTo รวมทั้งวัน)", async () => {
    // 2026-11-01T17:30Z = 2026-11-02 00:30 เวลาไทย
    await seedLog(db, icu, { id: "edge-in-2nd", occurred_at: "2026-11-01T17:30:00.000Z" });
    // 2026-11-01T16:59:59Z = 2026-11-01 23:59:59 เวลาไทย
    await seedLog(db, icu, { id: "edge-last-1st", occurred_at: "2026-11-01T16:59:59.000Z" });
    const ids = async (p: Record<string, unknown>) => ((await getLogsForUser(db, admin, { ward: "ICU", ...p })) as { logs: { id: string }[] }).logs.map((l) => l.id);
    expect(await ids({ dateFrom: "2026-11-02" })).toEqual(["edge-in-2nd"]);
    expect(await ids({ dateTo: "2026-11-01" })).toEqual(["edge-last-1st"]);
    expect(await ids({ dateFrom: "2026-11-01", dateTo: "2026-11-01" })).toEqual(["edge-last-1st"]);
    expect((await ids({ dateFrom: "not-a-date" })).length).toBe(2); // วันที่เสียถูกข้าม เหมือน Code.js
  });
  it("ตัวกรอง eventTypes (array หรือข้อความคั่นจุลภาค), onlyWithComment, query", async () => {
    await seedLog(db, icu, { id: "p", event_types: ["pack_change"], comment: "", reagent_lot: "LOT-XYZ" });
    await seedLog(db, icu, { id: "w", event_types: ["waste", "comment"], comment: "ทิ้งแล้ว" });
    await seedLog(db, icu, { id: "m", event_types: ["maintenance"], comment: "   ", service_technician: "ช่างสุ่ม" });
    const ids = async (p: Record<string, unknown>) => ((await getLogsForUser(db, admin, { ward: "ICU", ...p })) as { logs: { id: string }[] }).logs.map((l) => l.id).sort();
    expect(await ids({ eventTypes: ["waste", "maintenance"] })).toEqual(["m", "w"]);
    expect(await ids({ eventTypes: "pack_change, waste" })).toEqual(["p", "w"]);
    expect(await ids({ onlyWithComment: true })).toEqual(["w"]);
    expect(await ids({ onlyWithComment: "true" })).toEqual(["w"]);
    expect(await ids({ query: "lot-xyz" })).toEqual(["p"]);
    expect(await ids({ query: "ช่างสุ่ม" })).toEqual(["m"]);
    expect(await ids({ query: "ทิ้ง%" })).toEqual([]); // % ไม่ใช่ตัวแทน
  });
  it("limit: เกิน 50 ถูกตัดเป็น 50, ค่าเสีย = 20, ติดลบ = 1", async () => {
    for (let i = 0; i < 55; i++) await seedLog(db, icu, { occurred_at: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString() });
    const n = async (limit: unknown) => ((await getLogsForUser(db, admin, { ward: "ICU", limit })) as { logs: unknown[] }).logs.length;
    expect(await n(500)).toBe(50);
    expect(await n(undefined)).toBe(20);
    expect(await n("abc")).toBe(20);
    expect(await n(-5)).toBe(1);
    expect(await n("7")).toBe(7);
  });
  it("cursor: หน้าถัดไปไม่ซ้ำไม่ข้าม แม้เวลาเท่ากัน; cursor เป็น base64url ของ 'เวลา|id'", async () => {
    const same = "2026-11-03T00:00:00.000Z";
    for (const id of ["t1", "t2", "t3"]) await seedLog(db, icu, { id, occurred_at: same });
    for (let i = 0; i < 4; i++) await seedLog(db, icu, { id: `d${i}`, occurred_at: new Date(Date.UTC(2026, 10, 1, i)).toISOString() });
    const seen: string[] = [];
    let cursor: unknown;
    let pages = 0;
    for (;;) {
      const res = (await getLogsForUser(db, admin, { ward: "ICU", limit: 3, cursor })) as { logs: { id: string }[]; nextCursor: string | null; hasMore: boolean };
      seen.push(...res.logs.map((l) => l.id));
      pages++;
      if (!res.hasMore) { expect(res.nextCursor).toBeNull(); break; }
      expect(Buffer.from(res.nextCursor!, "base64url").toString("utf8")).toMatch(/^\d{4}-\d{2}-\d{2}T.*\|[a-z0-9]+$/);
      cursor = res.nextCursor;
    }
    expect(pages).toBe(3);
    expect(seen).toEqual(["t3", "t2", "t1", "d3", "d2", "d1", "d0"]);
  });
  it("cursor เสีย/เดาเอา -> เริ่มหน้าแรก ไม่โยน error", async () => {
    await seedLog(db, icu, { id: "x" });
    for (const cursor of ["!!!", Buffer.from("no-bar").toString("base64url"), Buffer.from("x|y").toString("base64url"), 5, {}]) {
      const res = (await getLogsForUser(db, admin, { ward: "ICU", cursor })) as { logs: { id: string }[] };
      expect(res.logs.map((l) => l.id)).toEqual(["x"]);
    }
  });
  it("technician เห็นเฉพาะรายการของตัวเอง (ไม่สนตัวพิมพ์) และต้องเป็นหอของตัวเอง", async () => {
    await seedLog(db, icu, { id: "mine", actor_username: "TECH1" });
    await seedLog(db, icu, { id: "theirs", actor_username: "nurse1" });
    const res = (await getLogsForUser(db, tech, { ward: "icu" })) as { logs: { id: string }[] };
    expect(res.logs.map((l) => l.id)).toEqual(["mine"]);
    await expect(getLogsForUser(db, tech, { ward: "WardB" })).rejects.toThrow("Forbidden ward");
    await expect(getLogsForUser(db, tech, {})).rejects.toThrow("Ward is required");
  });
  it("ช่างที่ผูก 2 หอ: เห็นเฉพาะรายการของตัวเองในทุกหอที่ผูก และหอที่ไม่ได้ผูก = Forbidden ward", async () => {
    const wardC = await seedWard(db, "WardC");
    const t2 = u({ role: "technician", username: "tech1", ward: "", wards: ["ICU", "WardB"] });
    await seedLog(db, icu, { id: "i-mine", actor_username: "tech1" });
    await seedLog(db, icu, { id: "i-other", actor_username: "tech9" });
    await seedLog(db, wardB, { id: "b-mine", actor_username: "tech1" });
    await seedLog(db, wardB, { id: "b-other", actor_username: "nurse1" });
    await seedLog(db, wardC, { id: "c-mine", actor_username: "tech1" });
    const ids = async (ward: string) => ((await getLogsForUser(db, t2, { ward })) as { logs: { id: string }[] }).logs.map((l) => l.id);
    expect(await ids("ICU")).toEqual(["i-mine"]);
    expect(await ids("WardB")).toEqual(["b-mine"]);
    await expect(getLogsForUser(db, t2, { ward: "WardC" })).rejects.toThrow("Forbidden ward");
  });
  it("ผู้ใช้ward ขอหอคนอื่นไม่ได้; หอที่ไม่มีอยู่ (admin) -> ว่าง", async () => {
    await expect(getLogsForUser(db, u({}), { ward: "WardB" })).rejects.toThrow("Forbidden ward");
    expect(await getLogsForUser(db, admin, { ward: "Nope" })).toEqual({ success: true, logs: [], nextCursor: null, hasMore: false });
  });
});

describe("getWardDataBatch", () => {
  it("รวม record + logs (20 แถว) + wards ตามสิทธิ์", async () => {
    await seedStatus(db, icu, { reagent_pct: 42 });
    for (let i = 0; i < 25; i++) await seedLog(db, icu, { occurred_at: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString() });
    const res = (await getWardDataBatchForUser(db, u({}), "icu")) as { success: boolean; record: { reagent: number }; logs: unknown[]; wards: string[] };
    expect(res.success).toBe(true);
    expect(res.record.reagent).toBe(42);
    expect(res.logs).toHaveLength(20);
    expect(res.wards).toEqual(["ICU"]);
    await expect(getWardDataBatchForUser(db, tech, "ICU")).rejects.toThrow("Technician users cannot view reagent records");
    await expect(getWardDataBatchForUser(db, u({}), "WardB")).rejects.toThrow("Forbidden ward");
  });
});

describe("ผ่าน /api/rpc (dispatch) ด้วย session จริง", () => {
  const loginAs = async (username: string, password: string) => ((await dispatch(db, { action: "login", username, password })) as { sessionToken: string }).sessionToken;
  it("admin: getWards = ทุกหอในชีต Wards ไม่รวมหอที่ in_wards_sheet=false และหอที่ลบแล้ว (ตามลำดับสร้าง)", async () => {
    await seedUser(db, { username: "admin1", password: "pw-สมมติ", role: "admin" });
    const gone = await seedWard(db, "Gone");
    await db.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [gone]);
    expect(await dispatch(db, { action: "getWards", sessionToken: await loginAs("admin1", "pw-สมมติ") })).toEqual({ success: true, wards: ["ICU", "WardB"] });
  });
  it("ช่างที่ผูก 2 หอ (ผ่าน user_wards) เห็น 2 หอ; ช่างที่มีแต่ users.ward_id ไม่เห็นหอใดเลย", async () => {
    const t = await seedUser(db, { username: "tech2", password: "pw-สมมติ", role: "technician" });
    await seedUserWards(db, t, [wardB, icu]);
    await seedUser(db, { username: "tech3", password: "pw-สมมติ", role: "technician", ward: icu });
    expect(await dispatch(db, { action: "getWards", sessionToken: await loginAs("tech2", "pw-สมมติ") })).toEqual({ success: true, wards: ["ICU", "WardB"] });
    expect(await dispatch(db, { action: "getWards", sessionToken: await loginAs("tech3", "pw-สมมติ") })).toEqual({ success: true, wards: [] });
  });
  it("หอที่ผูกกับช่างแต่ถูกลบแล้ว ไม่นับ", async () => {
    const t = await seedUser(db, { username: "tech2", password: "pw-สมมติ", role: "technician" });
    await seedUserWards(db, t, [icu, wardB]);
    await db.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [wardB]);
    expect(await dispatch(db, { action: "getWards", sessionToken: await loginAs("tech2", "pw-สมมติ") })).toEqual({ success: true, wards: ["ICU"] });
  });
  it("ล็อกอิน -> getWards / getLastRecord / getLogs / getWardDataBatch ใช้ sessionToken ได้ รูปแบบ body เดียวกับ Apps Script", async () => {
    await seedUser(db, { username: "nurse1", password: "pw-สมมติ", ward: icu });
    await seedStatus(db, icu, { reagent_pct: 61 });
    await seedLog(db, icu, { id: "z1" });
    const login = (await dispatch(db, { action: "login", username: "nurse1", password: "pw-สมมติ" })) as { sessionToken: string };
    const t = login.sessionToken;
    expect(await dispatch(db, { action: "getWards", sessionToken: t })).toEqual({ success: true, wards: ["ICU"] });
    expect(await dispatch(db, { action: "getLastRecord", ward: "icu", sessionToken: t })).toMatchObject({ success: true, record: { reagent: 61 } });
    expect(await dispatch(db, { action: "getLogs", ward: "icu", limit: 5, sessionToken: t })).toMatchObject({ success: true, logs: [{ id: "z1" }] });
    expect(await dispatch(db, { action: "getWardDataBatch", ward: "icu", sessionToken: t })).toMatchObject({ success: true, wards: ["ICU"] });
    expect(await dispatch(db, { action: "getLastRecord", ward: "WardB", sessionToken: t })).toEqual({ success: false, message: "Forbidden ward" });
  });
});
