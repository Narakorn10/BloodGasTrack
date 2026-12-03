import type { Db, Queryable } from "../db";
import { fieldLabel } from "@/lib/logLabels";
import type { LineSender } from "./client";
import { expiryMessage, ITEMS, lowMessage, recordMessage, type ItemKey } from "./messages";

type Row = Record<string, unknown>;

export type WardTarget = {
  wardId: number;
  ward: string;
  groupId: string;
  notifyExpiry: boolean;
  expiryDaysBefore: number;
  notifyLow: boolean;
  lowThresholdPct: number;
  notifyRecord: boolean;
};

const toTarget = (r: Row): WardTarget => ({
  wardId: Number(r.ward_id),
  ward: String(r.ward_name),
  groupId: String(r.line_group_id),
  notifyExpiry: r.notify_expiry === true,
  expiryDaysBefore: Number(r.expiry_days_before),
  notifyLow: r.notify_low === true,
  lowThresholdPct: Number(r.low_threshold_pct),
  notifyRecord: r.notify_record === true,
});

// เฉพาะหอที่เปิดอยู่ เปิดการแจ้งเตือน และผูกกลุ่มแล้ว
const TARGET_SQL = `SELECT s.ward_id, btrim(w.name) AS ward_name, s.line_group_id, s.notify_expiry, s.expiry_days_before,
                           s.notify_low, s.low_threshold_pct, s.notify_record
                      FROM ward_line_settings s JOIN wards w ON w.id = s.ward_id
                     WHERE s.enabled AND s.line_group_id IS NOT NULL AND w.deleted_at IS NULL`;

export async function loadTargets(q: Queryable, wardId?: number): Promise<WardTarget[]> {
  const { rows } = wardId === undefined ? await q.query(`${TARGET_SQL} ORDER BY s.ward_id`) : await q.query(`${TARGET_SQL} AND s.ward_id = $1`, [wardId]);
  return rows.map(toTarget);
}

async function alreadySent(q: Queryable, wardId: number, kind: string, ref: string): Promise<boolean> {
  const r = await q.query("SELECT 1 FROM line_notify_sent WHERE ward_id = $1 AND kind = $2 AND ref = $3", [wardId, kind, ref]);
  return r.rows.length > 0;
}

// บันทึกหลังส่งสำเร็จเท่านั้น: ส่งไม่สำเร็จ → รอบหน้าลองใหม่ได้
async function markSent(q: Queryable, wardId: number, kind: string, ref: string, today: string): Promise<void> {
  await q.query("INSERT INTO line_notify_sent (ward_id, kind, ref, sent_on) VALUES ($1, $2, $3, $4::date) ON CONFLICT DO NOTHING", [wardId, kind, ref, today]);
}

export const bangkokToday = (now: Date): string => new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

const dayNumber = (ymd: string): number => {
  const [y, m, d] = ymd.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

// ช่วงเตือน: เตือนครั้งเดียวต่อช่วง (เมื่อเข้าช่วงใหม่ที่ใกล้วันหมดอายุกว่าเดิม) · รอบ cron ที่ข้ามไปไม่ทำให้พลาด
export function expiryMilestone(daysLeft: number, window: number): string | null {
  if (daysLeft > window) return null;
  if (daysLeft < 0) return "over";
  const marks = [...new Set([window, 7, 3, 1, 0])].filter((m) => m <= window).sort((a, b) => a - b);
  const m = marks.find((x) => daysLeft <= x);
  return m === undefined ? null : `m${m}`;
}

export type RunResult = { wards: number; sent: number; failed: number };

// งานรายวัน (cron): น้ำยาใกล้/เลยวันหมดอายุของหอที่เปิดการแจ้งเตือน
export async function runDailyChecks(db: Db, sender: LineSender, now = new Date()): Promise<RunResult> {
  const today = bangkokToday(now);
  const result: RunResult = { wards: 0, sent: 0, failed: 0 };
  for (const t of (await loadTargets(db)).filter((x) => x.notifyExpiry)) {
    result.wards += 1;
    const { rows } = await db.query(
      `SELECT to_char(reagent_expiry,'YYYY-MM-DD') AS reagent, to_char(wash_expiry,'YYYY-MM-DD') AS wash, to_char(qc_expiry,'YYYY-MM-DD') AS qc
         FROM reagent_status WHERE ward_id = $1`,
      [t.wardId],
    );
    const status = rows[0];
    if (!status) continue;
    const due: Array<{ item: ItemKey; expiry: string; daysLeft: number; ref: string }> = [];
    for (const item of ITEMS) {
      const expiry = status[item] ? String(status[item]) : "";
      if (!expiry) continue;
      const daysLeft = dayNumber(expiry) - dayNumber(today);
      const mark = expiryMilestone(daysLeft, t.expiryDaysBefore);
      if (mark === null) continue;
      const ref = `${item}:${expiry}:${mark}`;
      if (await alreadySent(db, t.wardId, "expiry", ref)) continue;
      due.push({ item, expiry, daysLeft, ref });
    }
    if (due.length === 0) continue;
    try {
      await sender.push(t.groupId, expiryMessage(t.ward, due));
      for (const d of due) await markSent(db, t.wardId, "expiry", d.ref, today);
      result.sent += 1;
    } catch {
      result.failed += 1;
      console.error("[line] expiry notify failed");
    }
  }
  return result;
}

// หลังบันทึกสำเร็จ: ค่าต่ำกว่าเกณฑ์ (เฉพาะช่องที่เพิ่งเปลี่ยน) และ/หรือสรุปการบันทึกใหม่
export async function notifyAfterSave(db: Db, sender: LineSender, logId: string, now = new Date()): Promise<void> {
  const log = (await db.query(
    `SELECT ward_id, occurred_at, actor_name, worker, changes, reagent_pct::float8 AS reagent, wash_pct::float8 AS wash, qc_pct::float8 AS qc
       FROM audit_log WHERE id = $1`,
    [logId],
  )).rows[0];
  if (!log) return;
  const wardId = Number(log.ward_id);
  const [t] = await loadTargets(db, wardId);
  if (!t) return;
  const today = bangkokToday(now);
  const changes = Array.isArray(log.changes) ? (log.changes as Array<{ field?: unknown }>) : [];
  const changedFields = changes.map((c) => String(c.field ?? ""));

  if (t.notifyLow) {
    for (const item of ITEMS) {
      const pct = log[item] === null || log[item] === undefined ? null : Number(log[item]);
      if (pct === null || !changedFields.includes(item) || pct >= t.lowThresholdPct) continue;
      const ref = `${item}:${logId}`;
      if (await alreadySent(db, wardId, "low", ref)) continue;
      try {
        await sender.push(t.groupId, lowMessage(t.ward, item, pct, t.lowThresholdPct));
        await markSent(db, wardId, "low", ref, today);
      } catch {
        console.error("[line] low notify failed");
      }
    }
  }

  if (t.notifyRecord && !(await alreadySent(db, wardId, "record", logId))) {
    const at = log.occurred_at instanceof Date ? log.occurred_at.toISOString() : String(log.occurred_at);
    const values = { reagent: log.reagent === null ? null : Number(log.reagent), wash: log.wash === null ? null : Number(log.wash), qc: log.qc === null ? null : Number(log.qc) };
    try {
      await sender.push(t.groupId, recordMessage({
        ward: t.ward, who: String(log.actor_name || log.worker || ""), at, values,
        changed: changedFields.filter((f) => f && f !== "comment").map(fieldLabel),
      }));
      await markSent(db, wardId, "record", logId, today);
    } catch {
      console.error("[line] record notify failed");
    }
  }
}
