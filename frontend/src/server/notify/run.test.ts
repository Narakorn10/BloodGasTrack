// ข้อมูลสมมติล้วน บน PGlite · ตัวส่งทุกช่องทางเป็นของปลอม
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "../db";
import { newServerDb } from "@/test/pglite-db";
import { seedLog, seedStatus, seedUser, seedWard } from "@/test/seed";
import type { LineSender } from "../line/client";
import type { PushSender } from "../push/client";
import { runDaily } from "./run";

let pg: PGlite;
let db: Db;
let ward: number;
let user: number;
beforeEach(async () => {
  ({ pg, db } = await newServerDb());
  ward = await seedWard(db, "ICU");
  user = await seedUser(db, { username: "n1", role: "ward", ward });
}, 60_000);
afterEach(async () => {
  vi.restoreAllMocks();
  await pg.close();
});

const NOW = new Date("2026-12-09T01:00:00.000Z"); // พุธ 9 ธ.ค. 08:00 เวลาไทย
const NEXT = new Date("2026-12-11T01:00:00.000Z"); // ศุกร์ = รอบสรุปถัดไป
const THU = new Date("2026-12-10T01:00:00.000Z");
const GROUP = "C00000000000000000000000000000001";
const line = (fail = false) => {
  const push = vi.fn<LineSender["push"]>(async () => {
    if (fail) throw new Error("down");
  });
  return { sender: { push }, push };
};
const pwa = (answer: "sent" | "gone" = "sent") => {
  const push = vi.fn<PushSender["push"]>(async () => answer);
  return { sender: { push }, push };
};
const linkLine = (expiry = true, low = true) =>
  pg.query("INSERT INTO line_lab_group (group_id, linked_at, enabled, notify_expiry, notify_low) VALUES ($1,now(),true,$2,$3)", [GROUP, expiry, low]);
const subscribe = () =>
  pg.query("INSERT INTO push_subscriptions (endpoint, p256dh, auth, ward_id, user_id) VALUES ('https://fcm.googleapis.com/x','pppppppp','aaaaaaaa',$1,$2)", [ward, user]);
// การ์ด LINE → ข้อความใน "text" ทุกช่อง เรียงตามที่เห็น
const words = (node: unknown): string[] => {
  if (Array.isArray(node)) return node.flatMap(words);
  if (typeof node !== "object" || node === null) return [];
  const o = node as Record<string, unknown>;
  return [...(typeof o.text === "string" ? [o.text] : []), ...words([o.header, o.body, o.contents])];
};
const texts = (push: ReturnType<typeof line>["push"]) => push.mock.calls.map((c) => (typeof c[1] === "string" ? c[1] : words(c[1].contents).join("\n")));
const levels = (r: string, w: string, q: string) => `Reagent\n${r}\nWash\n${w}\nQC\n${q}`;

describe("รอบ 08:00", () => {
  const run = (l: ReturnType<typeof line>, at = NOW) => runDaily(db, { line: l.sender, push: null }, at);
  const heads = (l: ReturnType<typeof line>) => texts(l.push).map((t) => t.split("\n")[0]);

  it("วันละครั้ง: บอกคงเหลือทั้ง 3 ตัว แล้วตามด้วยงานที่ต้องทำ", async () => {
    await linkLine();
    await seedStatus(db, ward, { reagent_pct: 80, wash_pct: 29, qc_pct: 30, reagent_expiry: "2026-12-16", wash_expiry: "2026-12-17", qc_expiry: "2027-06-01" });
    const l = line();
    await run(l);
    await run(l);
    expect(texts(l.push)).toEqual([
      `📋 งานวันนี้ 9 ธ.ค.\nICU\n${levels("80%", "29%", "30%")}\n• เตรียม Reagent (หมดอายุอีก 7 วัน)\n• เปลี่ยน Wash (เหลือน้อย)`,
    ]);
    await run(l, NEXT);
    expect(l.push).toHaveBeenCalledTimes(2);
  });

  it("เหลือน้อยและใกล้หมดอายุ = บรรทัดเดียว · หมดอายุแล้ว = เปลี่ยน", async () => {
    await linkLine();
    await seedStatus(db, ward, { reagent_pct: 10, wash_pct: 90, qc_pct: 90, reagent_expiry: "2026-12-11", wash_expiry: "2026-12-07" });
    const l = line();
    await run(l);
    expect(texts(l.push)[0]).toContain("• เปลี่ยน Reagent (เหลือน้อย, หมดอายุอีก 2 วัน)\n• เปลี่ยน Wash (หมดอายุแล้ว 2 วัน)");
  });

  it("QC เหลือ 7 วัน: อยู่ในข้อความประจำวัน และมีข้อความ QC แยกครั้งเดียว · เปลี่ยนขวดแล้วนับใหม่", async () => {
    await linkLine();
    await seedStatus(db, ward, { qc_expiry: "2026-12-16" });
    const l = line();
    await run(l);
    expect(heads(l)).toEqual(["📋 งานวันนี้ 9 ธ.ค.", "🔴 QC ใกล้หมดอายุ"]);
    expect(texts(l.push)[0]).toContain("• เตรียม QC (หมดอายุอีก 7 วัน)");
    await run(l, NEXT);
    expect(heads(l).filter((t) => t.startsWith("🔴"))).toHaveLength(1);
    await pg.query("UPDATE reagent_status SET qc_expiry = '2026-12-11'");
    await run(l, new Date("2026-12-11T01:00:00.000Z"));
    expect(heads(l).filter((t) => t.startsWith("🔴"))).toHaveLength(2);
  });

  it("ค่าในเมนู 14 วัน: ข้อความประจำวันมี QC แต่ยังไม่ส่งข้อความแยกจนเหลือ 7 วัน", async () => {
    await pg.query("INSERT INTO expiry_warn_settings (request_id, reagent_days, wash_days, qc_days, actor_user_id) VALUES ('00000000-0000-4000-8000-000000000001',7,7,14,$1)", [user]);
    await linkLine();
    await seedStatus(db, ward, { qc_expiry: "2026-12-19" });
    const l = line();
    await run(l);
    expect(heads(l)).toEqual(["📋 งานวันนี้ 9 ธ.ค."]);
    expect(texts(l.push)[0]).toContain("• เตรียม QC (หมดอายุอีก 10 วัน)");
  });

  it("นัดบำรุงรักษาอยู่ในข้อความประจำวัน · ทำแล้วไม่ขึ้น", async () => {
    await linkLine();
    await pg.query("INSERT INTO maintenance_schedule (request_id, ward_id, weekdays, actor_user_id, created_at) VALUES ('00000000-0000-4000-8000-000000000002',$1,'{3,5}',$2,'2026-12-01T00:00:00Z')", [ward, user]);
    const l = line();
    await run(l);
    expect(texts(l.push)[0]).toContain("• บำรุงรักษา: Deprotein/Conditioning");
    await seedLog(db, ward, { occurred_at: "2026-12-11T00:30:00Z", deprotein: true });
    await run(l, NEXT);
    expect(texts(l.push)[1]).not.toContain("บำรุงรักษา");
  });

  it("ส่งทั้งสองช่องทาง กันซ้ำแยกกัน: LINE ล่มไม่กระทบ push และรอบหน้าลองใหม่", async () => {
    await linkLine();
    await subscribe();
    await seedStatus(db, ward, { reagent_pct: 60, wash_pct: 5, qc_pct: 70 });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const p = pwa();
    expect(await runDaily(db, { line: line(true).sender, push: p.sender }, NOW)).toEqual({ sent: 1, failed: 1 });
    const l = line();
    expect(await runDaily(db, { line: l.sender, push: p.sender }, NOW)).toEqual({ sent: 1, failed: 0 });
    expect(p.push).toHaveBeenCalledTimes(1);
    expect(p.push.mock.calls[0][1]).toEqual({ title: "📋 งานวันนี้ — ICU", body: "เหลือ: Reagent 60% · Wash 5% · QC 70%\n→ เปลี่ยน Wash (เหลือน้อย)", url: "/dashboard" });
  });

  it("เครื่องยกเลิกแล้ว (gone) ถูกปิด และผู้ใช้ที่ถูกปิดบัญชีไม่ได้รับ", async () => {
    await subscribe();
    await seedStatus(db, ward, { wash_pct: 5 });
    await runDaily(db, { line: null, push: pwa("gone").sender }, NOW);
    expect((await pg.query<{ active: boolean }>("SELECT active FROM push_subscriptions")).rows[0].active).toBe(false);
    await pg.query("UPDATE push_subscriptions SET active = true");
    await pg.query("UPDATE users SET active = false WHERE id = $1", [user]);
    const p = pwa();
    await runDaily(db, { line: null, push: p.sender }, NOW);
    expect(p.push).not.toHaveBeenCalled();
  });

  it("ผู้ใช้ย้ายหอแล้ว เครื่องเดิมไม่ได้รับของหอเก่า", async () => {
    await subscribe();
    await seedStatus(db, ward, { wash_pct: 5 });
    const other = await seedWard(db, "ER");
    await pg.query("UPDATE users SET ward_id = $1 WHERE id = $2", [other, user]);
    const p = pwa();
    await runDaily(db, { line: null, push: p.sender }, NOW);
    expect(p.push).not.toHaveBeenCalled();
  });

  it("ปิดทั้งสองเรื่องของ LINE: ยังส่งคงเหลือ แต่ไม่มีบรรทัดงานและไม่มีข้อความ QC", async () => {
    await linkLine(false, false);
    await seedStatus(db, ward, { wash_pct: 5, qc_expiry: "2026-12-10" });
    const l = line();
    await run(l);
    expect(l.push).toHaveBeenCalledTimes(1);
    expect(texts(l.push)[0]).not.toContain("•");
  });
});

describe("กลุ่ม Lab รับรวมทุกหอ", () => {
  it("สรุปส่งเฉพาะ จ พ ศ · วันอื่นยังส่งข้อความ QC ใกล้หมดอายุ และ push สรุปก็ไม่ส่ง", async () => {
    await linkLine();
    await subscribe();
    await seedStatus(db, ward, { qc_expiry: "2026-12-15" });
    const l = line();
    const p = pwa();
    await runDaily(db, { line: l.sender, push: p.sender }, THU);
    expect(texts(l.push).map((t) => t.split("\n")[0])).toEqual(["🔴 QC ใกล้หมดอายุ"]);
    expect(p.push.mock.calls.map((c) => c[1].title)).toEqual([expect.stringContaining("🔴 QC")]);
    for (const day of ["2026-12-14", "2026-12-16", "2026-12-18"]) await runDaily(db, { line: l.sender, push: null }, new Date(`${day}T01:00:00.000Z`));
    for (const day of ["2026-12-12", "2026-12-13", "2026-12-15", "2026-12-17"]) await runDaily(db, { line: l.sender, push: null }, new Date(`${day}T01:00:00.000Z`));
    expect(texts(l.push).filter((t) => t.startsWith("📋"))).toHaveLength(3);
  });

  it("ส่งเป็นการ์ด LINE มีหัวข้อแจ้งเตือน และค่าต่ำกว่าเกณฑ์เป็นสีแดง", async () => {
    await linkLine();
    await seedStatus(db, ward, { reagent_pct: 80, wash_pct: 5, qc_pct: 70 });
    const l = line();
    await runDaily(db, { line: l.sender, push: null }, NOW);
    const card = l.push.mock.calls[0][1] as { altText: string; contents: unknown };
    expect(card.altText).toBe("📋 งานวันนี้ 9 ธ.ค.");
    const json = JSON.stringify(card.contents);
    expect(json).toMatch(/"text":"5%"[^}]*"color":"#C62828"/);
    expect(json).not.toMatch(/"text":"80%"[^}]*"color":"#C62828"/);
  });

  it("ทุกหออยู่ในข้อความเดียว แม้ไม่มีงานหรือยังไม่มีข้อมูล · หอที่เพิ่งถึง 7 วันได้ข้อความ QC ของตัวเอง", async () => {
    await linkLine();
    const or = await seedWard(db, "OR");
    await seedWard(db, "NICU");
    await seedStatus(db, ward, { reagent_pct: 90, wash_pct: 88, qc_pct: 75, qc_expiry: "2026-12-14" });
    await seedStatus(db, or, { reagent_pct: 62, wash_pct: 55, qc_pct: 40, qc_expiry: "2026-12-17" });
    const l = line();
    await runDaily(db, { line: l.sender, push: null }, NOW);
    expect(texts(l.push)).toEqual([
      `📋 งานวันนี้ 9 ธ.ค.\nICU\n${levels("90%", "88%", "75%")}\n• เตรียม QC (หมดอายุอีก 5 วัน)\nOR\n${levels("62%", "55%", "40%")}\nNICU\nยังไม่มีข้อมูล`,
      "🔴 QC ใกล้หมดอายุ\n• ICU: หมดอายุอีก 5 วัน (14 ธ.ค. 2569)\nกรุณาเตรียมขวดใหม่",
    ]);
    l.push.mockClear();
    await runDaily(db, { line: l.sender, push: null }, NEXT);
    expect(texts(l.push)[1]).toBe("🔴 QC ใกล้หมดอายุ\n• OR: หมดอายุอีก 6 วัน (17 ธ.ค. 2569)\nกรุณาเตรียมขวดใหม่");
  });

  it("ยังไม่เปิดใช้ = ไม่ส่ง", async () => {
    await linkLine();
    await pg.query("UPDATE line_lab_group SET enabled = false");
    await seedStatus(db, ward, { wash_pct: 5 });
    const l = line();
    await runDaily(db, { line: l.sender, push: null }, NOW);
    expect(l.push).not.toHaveBeenCalled();
  });
});
