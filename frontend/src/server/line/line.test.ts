// ข้อมูลทั้งหมดเป็นค่าสมมติ รันบน PGlite · ไม่ต่อเครือข่าย (ตัวส่งไลน์เป็นของปลอม)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "../db";
import { newServerDb } from "@/test/pglite-db";
import { seedLog, seedStatus, seedWard } from "@/test/seed";
import { getLineSender, LineSendError, type LineSender } from "./client";
import { expiryMessage, thaiDate } from "./messages";
import { bangkokToday, expiryMilestone, notifyAfterSave, runDailyChecks } from "./notify";

let pg: PGlite;
let db: Db;
let ward: number;
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
  ward = await seedWard(db, "ICU");
}, 60_000);
afterEach(async () => {
  vi.restoreAllMocks();
  await pg.close();
});

// รูปแบบ group id จริงของ LINE: C + เลขฐาน 16 จำนวน 32 ตัว (ค่าสมมติ)
const gid = (n: number) => `C${String(n).padStart(32, "0")}`;
const GROUP = gid(1);
function fake(failPush = false) {
  const push = vi.fn<LineSender["push"]>(async () => {
    if (failPush) throw new LineSendError(500);
  });
  return { sender: { push } as LineSender, push };
}
async function link(wardId = ward, o: Record<string, unknown> = {}) {
  const f = { enabled: true, notify_expiry: true, expiry_days_before: 14, notify_low: true, low_threshold_pct: 20, notify_record: false, ...o };
  await pg.query(
    `INSERT INTO ward_line_settings (ward_id, line_group_id, linked_at, enabled, notify_expiry, expiry_days_before, notify_low, low_threshold_pct, notify_record)
     VALUES ($1,$2,now(),$3,$4,$5,$6,$7,$8)`,
    [wardId, (o.group as string) ?? GROUP, f.enabled, f.notify_expiry, f.expiry_days_before, f.notify_low, f.low_threshold_pct, f.notify_record],
  );
}
const NOW = new Date("2026-12-10T03:00:00.000Z"); // 10 ธ.ค. 10:00 เวลาไทย

describe("getLineSender", () => {
  it("ไม่มี token → null (ไม่ส่งและไม่ผิดพลาด)", () => expect(getLineSender("")).toBeNull());
  it("push: เรียก API พร้อม Bearer token, ตัดข้อความที่ยาวเกิน และ error ไม่มี token", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    const s = getLineSender("tok-สมมติ")!;
    await s.push("G1", "x".repeat(6000));
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.line.me/v2/bot/message/push");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-สมมติ");
    const sent = JSON.parse(String(init.body));
    expect(sent.to).toBe("G1");
    expect(sent.messages[0].text.length).toBeLessThanOrEqual(4500);
    f.mockResolvedValueOnce(new Response("denied", { status: 401 }));
    const err = await s.push("G1", "hi").catch((e: Error) => e);
    expect(err).toBeInstanceOf(LineSendError);
    expect(String((err as Error).message)).not.toContain("tok-");
    vi.unstubAllGlobals();
  });
});

describe("ช่วงเตือนวันหมดอายุ", () => {
  it.each([
    [15, 14, null], [14, 14, "m14"], [10, 14, "m14"], [8, 14, "m14"], [7, 14, "m7"], [5, 14, "m7"], [3, 14, "m3"], [2, 14, "m3"], [1, 14, "m1"], [0, 14, "m0"], [-1, 14, "over"], [-30, 14, "over"],
    [6, 5, null], [5, 5, "m5"], [4, 5, "m5"], [3, 5, "m3"], [3, 3, "m3"], [1, 3, "m1"],
  ])("เหลือ %i วัน (หน้าต่าง %i) → %s", (left, window, mark) => expect(expiryMilestone(left, window)).toBe(mark));
  it("วันที่ไทยและเวลาไทย", () => {
    expect(thaiDate("2026-12-20")).toBe("20 ธ.ค. 2569");
    expect(bangkokToday(new Date("2026-12-10T18:30:00.000Z"))).toBe("2026-12-11");
  });
  it("ข้อความไม่มีหมายเหตุ และบอกวันที่เหลือ/เลยกำหนด", () => {
    const t = expiryMessage("ICU", [{ item: "reagent", expiry: "2026-12-12", daysLeft: 2 }, { item: "qc", expiry: "2026-12-08", daysLeft: -2 }]);
    expect(t).toContain("Reagent: 12 ธ.ค. 2569 (เหลืออีก 2 วัน)");
    expect(t).toContain("QC: 8 ธ.ค. 2569 (หมดอายุแล้ว 2 วัน)");
  });
});

describe("runDailyChecks", () => {
  it("แจ้งน้ำยาที่เข้าช่วง รวมเป็นข้อความเดียวต่อหอ และไม่แจ้งซ้ำช่วงเดิมในวันถัดไป", async () => {
    await link();
    await seedStatus(db, ward, { reagent_expiry: "2026-12-20", wash_expiry: "2027-06-01", qc_expiry: "2026-12-09" });
    const { sender, push } = fake();
    expect(await runDailyChecks(db, sender, NOW)).toEqual({ wards: 1, sent: 1, failed: 0 });
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][0]).toBe(GROUP);
    const text = push.mock.calls[0][1];
    expect(text).toContain("Reagent");
    expect(text).toContain("QC");
    expect(text).not.toContain("Wash");
    await runDailyChecks(db, sender, new Date(NOW.getTime() + 86_400_000));
    expect(push).toHaveBeenCalledTimes(1);
    // เลื่อนไปจนเข้าช่วงถัดไปของ Reagent (เหลือ ≤ 7 วัน: 13 ธ.ค.) → แจ้งอีกครั้งเฉพาะ Reagent
    await runDailyChecks(db, sender, new Date("2026-12-13T03:00:00.000Z"));
    expect(push).toHaveBeenCalledTimes(2);
    expect(push.mock.calls[1][1]).toContain("Reagent");
    expect(push.mock.calls[1][1]).not.toContain("QC");
  });

  it("ส่งไม่สำเร็จ → นับ failed และไม่บันทึกว่าส่งแล้ว (รอบหน้าลองใหม่)", async () => {
    await link();
    await seedStatus(db, ward, { reagent_expiry: "2026-12-20" });
    const bad = fake(true);
    expect(await runDailyChecks(db, bad.sender, NOW)).toEqual({ wards: 1, sent: 0, failed: 1 });
    expect((await pg.query("SELECT 1 FROM line_notify_sent")).rows).toHaveLength(0);
    const ok = fake();
    expect((await runDailyChecks(db, ok.sender, NOW)).sent).toBe(1);
  });

  it("ข้ามหอที่ปิดการแจ้งเตือน/ยังไม่ผูกกลุ่ม/ปิดหอ/ปิดเรื่องวันหมดอายุ", async () => {
    const w2 = await seedWard(db, "W2");
    const w3 = await seedWard(db, "W3");
    const w4 = await seedWard(db, "W4");
    await link(ward, { enabled: false });
    await link(w2, { group: gid(2), notify_expiry: false });
    await link(w3, { group: gid(3) });
    await pg.query("UPDATE wards SET deleted_at = now() WHERE id = $1", [w3]);
    await pg.query("INSERT INTO ward_line_settings (ward_id, enabled) VALUES ($1, false)", [w4]);
    for (const w of [ward, w2, w3, w4]) await seedStatus(db, w, { reagent_expiry: "2026-12-11" });
    const { sender, push } = fake();
    expect((await runDailyChecks(db, sender, NOW)).wards).toBe(0);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("notifyAfterSave", () => {
  const changes = (...fields: string[]) => JSON.stringify(fields.map((field) => ({ field, before: "", after: "" })));

  it("ค่าต่ำกว่าเกณฑ์เฉพาะช่องที่เพิ่งเปลี่ยน แจ้งครั้งเดียวต่อบันทึก", async () => {
    await link();
    const id = await seedLog(db, ward, { id: "L1", reagent_pct: 15, wash_pct: 10, qc_pct: 90, changes: changes("reagent", "qc") });
    const { sender, push } = fake();
    await notifyAfterSave(db, sender, id, NOW);
    expect(push).toHaveBeenCalledTimes(1); // wash ต่ำแต่ไม่ได้เปลี่ยนในครั้งนี้
    expect(push.mock.calls[0][1]).toBe("📉 Reagent เหลือ 15% (ต่ำกว่าเกณฑ์ 20%) — ICU");
    await notifyAfterSave(db, sender, id, NOW);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("เท่ากับเกณฑ์ไม่แจ้ง · ปิดเรื่องค่าต่ำไม่แจ้ง", async () => {
    await link();
    const id = await seedLog(db, ward, { id: "L2", reagent_pct: 20, changes: changes("reagent") });
    const a = fake();
    await notifyAfterSave(db, a.sender, id, NOW);
    expect(a.push).not.toHaveBeenCalled();
    await pg.query("UPDATE ward_line_settings SET notify_low = false");
    const id2 = await seedLog(db, ward, { id: "L3", reagent_pct: 5, changes: changes("reagent") });
    await notifyAfterSave(db, a.sender, id2, NOW);
    expect(a.push).not.toHaveBeenCalled();
  });

  it("สรุปการบันทึกใหม่: มีชื่อผู้บันทึกและค่า % แต่ไม่มีหมายเหตุ", async () => {
    await link(ward, { notify_record: true, notify_low: false });
    const id = await seedLog(db, ward, { id: "L4", reagent_pct: 80, wash_pct: 70, qc_pct: 60, comment: "ผู้ป่วยสมมติ HN-123 ลับ", changes: changes("reagent", "comment") });
    const { sender, push } = fake();
    await notifyAfterSave(db, sender, id, NOW);
    expect(push).toHaveBeenCalledTimes(1);
    const text = push.mock.calls[0][1];
    expect(text).toContain("พยาบาลสมมติ");
    expect(text).toContain("Reagent 80% · Wash 70% · QC 60%");
    expect(text).not.toContain("HN-123");
    expect(text).not.toContain("ลับ");
    await notifyAfterSave(db, sender, id, NOW);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("หอที่ไม่ผูก/ปิดอยู่/log ไม่มีอยู่ → ไม่ส่งและไม่ error", async () => {
    const { sender, push } = fake();
    const id = await seedLog(db, ward, { id: "L5", reagent_pct: 1, changes: changes("reagent") });
    await notifyAfterSave(db, sender, id, NOW);
    await notifyAfterSave(db, sender, "ไม่มี", NOW);
    await link(ward, { enabled: false });
    await notifyAfterSave(db, sender, id, NOW);
    expect(push).not.toHaveBeenCalled();
  });

  it("ส่งไม่สำเร็จไม่โยน error (ไม่กระทบการบันทึก)", async () => {
    await link();
    const id = await seedLog(db, ward, { id: "L6", reagent_pct: 5, changes: changes("reagent") });
    await expect(notifyAfterSave(db, fake(true).sender, id, NOW)).resolves.toBeUndefined();
  });
});
