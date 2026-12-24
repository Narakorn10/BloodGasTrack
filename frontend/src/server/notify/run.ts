import type { Db } from "../db";
import type { LineSender } from "../line/client";
import type { PushSender } from "../push/client";
import { getMaintenanceWeekForUser } from "../actions/maintenance";
import { getWarnDaysOrDefault } from "../actions/expiry-warn";
import type { SessionUser } from "../auth";
import { LOW_BELOW } from "@/lib/status";
import { asText, expiryLine, ITEMS, labMaintenanceNotice, labQcNotice, labSummaryNotice, lowLine, maintenanceNotice, qcNotice, summaryNotice, type ItemKey, type Notice } from "./messages";

/** QC ส่งข้อความเพิ่มเมื่อเหลือไม่เกินเท่านี้ (ไม่ขึ้นกับค่าในเมนู) */
export const QC_EXTRA_DAYS = 7;

export type Senders = { line: LineSender | null; push: PushSender | null };
export type RunResult = { sent: number; failed: number };
type Kind = "summary" | "qc7" | "maintenance";

interface Target {
  key: string;
  /** true = ส่งสำเร็จ, false = ปลายทางยกเลิกแล้ว */
  send(n: Notice): Promise<boolean>;
}
type PushTarget = Target & { wardId: number };
type LabTarget = Target & { expiry: boolean; low: boolean };

export const bangkokToday = (now: Date): string => new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
const dayNumber = (ymd: string): number => {
  const [y, m, d] = ymd.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

// กลุ่มไลน์ของเจ้าหน้าที่ Lab (กลุ่มเดียว รับของทุกหอ)
async function loadLab(db: Db, line: LineSender | null): Promise<LabTarget | null> {
  if (!line) return null;
  const r = (await db.query("SELECT group_id, notify_expiry, notify_low FROM line_lab_group WHERE id = 1 AND enabled AND group_id IS NOT NULL")).rows[0];
  if (!r) return null;
  return {
    key: "line:lab", expiry: r.notify_expiry === true, low: r.notify_low === true,
    send: async (n) => {
      await line.push(String(r.group_id), asText(n));
      return true;
    },
  };
}

// เครื่องที่ลงทะเบียนโดยผู้ใช้ที่ยังใช้งานอยู่และยังมีสิทธิ์ในหอนั้น
async function loadDevices(db: Db, push: PushSender | null): Promise<PushTarget[]> {
  if (!push) return [];
  const { rows } = await db.query(
    `SELECT p.id, p.ward_id, p.endpoint, p.p256dh, p.auth FROM push_subscriptions p
       JOIN wards w ON w.id = p.ward_id JOIN users u ON u.id = p.user_id
      WHERE p.active AND w.deleted_at IS NULL AND u.active AND u.deleted_at IS NULL AND u.role <> 'technician'
        AND (u.role = 'admin' OR u.ward_id = p.ward_id OR EXISTS (SELECT 1 FROM user_wards x WHERE x.user_id = u.id AND x.ward_id = p.ward_id))
      ORDER BY p.id`,
  );
  return rows.map((r) => ({
    key: `push:${Number(r.id)}`, wardId: Number(r.ward_id),
    send: async (n) => {
      const to = { endpoint: String(r.endpoint), p256dh: String(r.p256dh), auth: String(r.auth) };
      if ((await push.push(to, { ...n, url: "/dashboard" })) === "sent") return true;
      await db.query("UPDATE push_subscriptions SET active = false, updated_at = now() WHERE id = $1", [r.id]);
      return false;
    },
  }));
}

// ส่งครั้งเดียวต่อ (ปลายทาง, เรื่อง, ref) · ข้อความรวมหลาย ref ได้ ใส่เฉพาะ ref ที่ยังไม่เคยส่ง
// บันทึกหลังส่งสำเร็จ ส่งไม่สำเร็จรอบหน้าลองใหม่
async function sendOnce<T>(db: Db, t: Target, kind: Kind, items: T[], refOf: (item: T) => string, build: (unsent: T[]) => Notice, result: RunResult): Promise<void> {
  const unsent: T[] = [];
  for (const item of items) {
    const seen = await db.query("SELECT 1 FROM notify_sent WHERE target = $1 AND kind = $2 AND ref = $3", [t.key, kind, refOf(item)]);
    if (seen.rows.length === 0) unsent.push(item);
  }
  if (unsent.length === 0) return;
  try {
    if (!(await t.send(build(unsent)))) return;
    for (const item of unsent) await db.query("INSERT INTO notify_sent (target, kind, ref) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [t.key, kind, refOf(item)]);
    result.sent += 1;
  } catch {
    result.failed += 1;
    console.error("[notify] send failed");
  }
}

type WardStatus = { wardId: number; ward: string; row: Record<string, unknown> };

async function loadStatuses(db: Db): Promise<WardStatus[]> {
  const { rows } = await db.query(
    `SELECT w.id, btrim(w.name) AS ward, s.reagent_pct::float8 AS reagent_pct, s.wash_pct::float8 AS wash_pct, s.qc_pct::float8 AS qc_pct,
            to_char(s.reagent_expiry,'YYYY-MM-DD') AS reagent_expiry, to_char(s.wash_expiry,'YYYY-MM-DD') AS wash_expiry, to_char(s.qc_expiry,'YYYY-MM-DD') AS qc_expiry
       FROM reagent_status s JOIN wards w ON w.id = s.ward_id WHERE w.deleted_at IS NULL ORDER BY w.id`,
  );
  return rows.map((r) => ({ wardId: Number(r.id), ward: String(r.ward), row: r }));
}

function review(s: WardStatus, want: { expiry: boolean; low: boolean }, days: Record<ItemKey, number>, today: string) {
  const lines: string[] = [];
  let qc: { expiry: string; left: number } | null = null;
  for (const item of ITEMS) {
    const expiry = s.row[`${item}_expiry`] ? String(s.row[`${item}_expiry`]) : "";
    if (want.expiry && expiry) {
      const left = dayNumber(expiry) - dayNumber(today);
      if (left <= days[item]) lines.push(expiryLine(item, expiry, left));
      if (item === "qc" && left >= 0 && left <= QC_EXTRA_DAYS) qc = { expiry, left };
    }
    const pct = s.row[`${item}_pct`];
    if (want.low && pct !== null && pct !== undefined && Number(pct) < LOW_BELOW) lines.push(lowLine(item, Number(pct)));
  }
  return { lines, qc };
}

// รอบ 08:00: สรุปวันละครั้ง + ข้อความ QC เพิ่มเมื่อเหลือ 0–7 วัน
// มือถือ = แยกตามหอของเครื่อง · กลุ่มไลน์ Lab = รวมทุกหอเป็นข้อความเดียว
export async function runDaily(db: Db, senders: Senders, now = new Date()): Promise<RunResult> {
  const result: RunResult = { sent: 0, failed: 0 };
  const today = bangkokToday(now);
  const days = await getWarnDaysOrDefault(db, { role: "system" } as unknown as SessionUser);
  const statuses = await loadStatuses(db);

  const lab = await loadLab(db, senders.line);
  if (lab) {
    const all = statuses.map((s) => ({ ...s, ...review(s, lab, days, today) }));
    const summary = all.filter((s) => s.lines.length > 0);
    if (summary.length > 0) await sendOnce(db, lab, "summary", [today], (ref) => ref, () => labSummaryNotice(summary), result);
    const qc = all.flatMap((s) => (s.qc ? [{ wardId: s.wardId, ward: s.ward, expiry: s.qc.expiry, days: s.qc.left }] : []));
    await sendOnce(db, lab, "qc7", qc, (i) => `${i.wardId}:${i.expiry}`, labQcNotice, result);
  }

  for (const t of await loadDevices(db, senders.push)) {
    const s = statuses.find((x) => x.wardId === t.wardId);
    if (!s) continue;
    const { lines, qc } = review(s, { expiry: true, low: true }, days, today);
    if (lines.length > 0) await sendOnce(db, t, "summary", [today], (ref) => ref, () => summaryNotice(s.ward, lines), result);
    if (qc) await sendOnce(db, t, "qc7", [qc.expiry], (ref) => ref, () => qcNotice(s.ward, qc.expiry, qc.left), result);
  }
  return result;
}

// รอบ 12:00: หอที่มีนัดบำรุงรักษาวันนี้และยังไม่ทำ
export async function runMaintenance(db: Db, senders: Senders, now = new Date()): Promise<RunResult> {
  const result: RunResult = { sent: 0, failed: 0 };
  const { rows } = await db.query("SELECT id, btrim(name) AS name FROM wards WHERE deleted_at IS NULL ORDER BY id");
  const all = { wards: rows.map((r) => String(r.name)) } as unknown as SessionUser;
  const week = await getMaintenanceWeekForUser(db, all, now);
  const due = new Set(week.days.find((d) => d.date === week.today)?.wards.filter((w) => w.status === "due").map((w) => w.ward));
  const dueWards = rows.map((r) => ({ id: Number(r.id), name: String(r.name) })).filter((w) => due.has(w.name));

  const lab = await loadLab(db, senders.line);
  if (lab && dueWards.length > 0) await sendOnce(db, lab, "maintenance", [week.today], (ref) => ref, () => labMaintenanceNotice(dueWards.map((w) => w.name)), result);

  for (const t of await loadDevices(db, senders.push)) {
    const ward = dueWards.find((w) => w.id === t.wardId);
    if (ward) await sendOnce(db, t, "maintenance", [week.today], (ref) => ref, () => maintenanceNotice(ward.name), result);
  }
  return result;
}
