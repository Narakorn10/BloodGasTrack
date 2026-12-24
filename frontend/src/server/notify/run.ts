import type { Db } from "../db";
import type { LineSender } from "../line/client";
import type { PushSender } from "../push/client";
import { getMaintenanceWeekForUser } from "../actions/maintenance";
import { getWarnDaysOrDefault } from "../actions/expiry-warn";
import type { SessionUser } from "../auth";
import { LOW_BELOW } from "@/lib/status";
import { asText, expiryLine, ITEMS, lowLine, maintenanceNotice, qcNotice, summaryNotice, type Notice } from "./messages";

/** QC ส่งข้อความเพิ่มเมื่อเหลือไม่เกินเท่านี้ (ไม่ขึ้นกับค่าในเมนู) */
export const QC_EXTRA_DAYS = 7;

export type Senders = { line: LineSender | null; push: PushSender | null };
export type RunResult = { sent: number; failed: number };
type Kind = "summary" | "qc7" | "maintenance";

interface Target {
  key: string;
  wardId: number;
  expiry: boolean;
  low: boolean;
  /** true = ส่งสำเร็จ, false = ปลายทางยกเลิกแล้ว */
  send(n: Notice): Promise<boolean>;
}

export const bangkokToday = (now: Date): string => new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
const dayNumber = (ymd: string): number => {
  const [y, m, d] = ymd.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

// ปลายทางทั้งหมด: กลุ่มไลน์ของหอที่เปิดใช้ และเครื่องที่ลงทะเบียนโดยผู้ใช้ที่ยังใช้งานอยู่
async function loadTargets(db: Db, senders: Senders): Promise<Target[]> {
  const targets: Target[] = [];
  const { line, push } = senders;
  if (line) {
    const { rows } = await db.query(
      `SELECT s.ward_id, s.line_group_id, s.notify_expiry, s.notify_low FROM ward_line_settings s JOIN wards w ON w.id = s.ward_id
        WHERE s.enabled AND s.line_group_id IS NOT NULL AND w.deleted_at IS NULL ORDER BY s.ward_id`,
    );
    for (const r of rows) {
      targets.push({
        key: `line:${Number(r.ward_id)}`, wardId: Number(r.ward_id), expiry: r.notify_expiry === true, low: r.notify_low === true,
        send: async (n) => {
          await line.push(String(r.line_group_id), asText(n));
          return true;
        },
      });
    }
  }
  if (push) {
    const { rows } = await db.query(
      `SELECT p.id, p.ward_id, p.endpoint, p.p256dh, p.auth FROM push_subscriptions p
         JOIN wards w ON w.id = p.ward_id JOIN users u ON u.id = p.user_id
        WHERE p.active AND w.deleted_at IS NULL AND u.active AND u.deleted_at IS NULL AND u.role <> 'technician'
          AND (u.role = 'admin' OR u.ward_id = p.ward_id OR EXISTS (SELECT 1 FROM user_wards x WHERE x.user_id = u.id AND x.ward_id = p.ward_id))
        ORDER BY p.id`,
    );
    for (const r of rows) {
      targets.push({
        key: `push:${Number(r.id)}`, wardId: Number(r.ward_id), expiry: true, low: true,
        send: async (n) => {
          const to = { endpoint: String(r.endpoint), p256dh: String(r.p256dh), auth: String(r.auth) };
          if ((await push.push(to, { ...n, url: "/dashboard" })) === "sent") return true;
          await db.query("UPDATE push_subscriptions SET active = false, updated_at = now() WHERE id = $1", [r.id]);
          return false;
        },
      });
    }
  }
  return targets;
}

// ส่งครั้งเดียวต่อ (ปลายทาง, เรื่อง, ref) · บันทึกหลังส่งสำเร็จ ส่งไม่สำเร็จรอบหน้าลองใหม่
async function sendOnce(db: Db, t: Target, kind: Kind, ref: string, notice: Notice, result: RunResult): Promise<void> {
  const seen = await db.query("SELECT 1 FROM notify_sent WHERE target = $1 AND kind = $2 AND ref = $3", [t.key, kind, ref]);
  if (seen.rows.length > 0) return;
  try {
    if (!(await t.send(notice))) return;
    await db.query("INSERT INTO notify_sent (target, kind, ref) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [t.key, kind, ref]);
    result.sent += 1;
  } catch {
    result.failed += 1;
    console.error("[notify] send failed");
  }
}

// รอบ 08:00: สรุปวันละครั้งต่อหอ + ข้อความ QC เพิ่มเมื่อเหลือ 0–7 วัน
export async function runDaily(db: Db, senders: Senders, now = new Date()): Promise<RunResult> {
  const result: RunResult = { sent: 0, failed: 0 };
  const today = bangkokToday(now);
  const days = await getWarnDaysOrDefault(db, { role: "system" } as unknown as SessionUser);
  for (const t of await loadTargets(db, senders)) {
    const { rows } = await db.query(
      `SELECT btrim(w.name) AS ward, s.reagent_pct::float8 AS reagent_pct, s.wash_pct::float8 AS wash_pct, s.qc_pct::float8 AS qc_pct,
              to_char(s.reagent_expiry,'YYYY-MM-DD') AS reagent_expiry, to_char(s.wash_expiry,'YYYY-MM-DD') AS wash_expiry, to_char(s.qc_expiry,'YYYY-MM-DD') AS qc_expiry
         FROM reagent_status s JOIN wards w ON w.id = s.ward_id WHERE s.ward_id = $1`,
      [t.wardId],
    );
    const s = rows[0];
    if (!s) continue;
    const ward = String(s.ward);
    const lines: string[] = [];
    let qc: { expiry: string; left: number } | null = null;
    for (const item of ITEMS) {
      const expiry = s[`${item}_expiry`] ? String(s[`${item}_expiry`]) : "";
      if (t.expiry && expiry) {
        const left = dayNumber(expiry) - dayNumber(today);
        if (left <= days[item]) lines.push(expiryLine(item, expiry, left));
        if (item === "qc" && left >= 0 && left <= QC_EXTRA_DAYS) qc = { expiry, left };
      }
      const pct = s[`${item}_pct`];
      if (t.low && pct !== null && pct !== undefined && Number(pct) < LOW_BELOW) lines.push(lowLine(item, Number(pct)));
    }
    if (lines.length > 0) await sendOnce(db, t, "summary", today, summaryNotice(ward, lines), result);
    if (qc) await sendOnce(db, t, "qc7", qc.expiry, qcNotice(ward, qc.expiry, qc.left), result);
  }
  return result;
}

// รอบ 12:00: หอที่มีนัดบำรุงรักษาวันนี้และยังไม่ทำ
export async function runMaintenance(db: Db, senders: Senders, now = new Date()): Promise<RunResult> {
  const result: RunResult = { sent: 0, failed: 0 };
  const { rows } = await db.query("SELECT id, btrim(name) AS name FROM wards WHERE deleted_at IS NULL");
  const all = { wards: rows.map((r) => String(r.name)) } as unknown as SessionUser;
  const week = await getMaintenanceWeekForUser(db, all, now);
  const due = new Set(week.days.find((d) => d.date === week.today)?.wards.filter((w) => w.status === "due").map((w) => w.ward));
  const names = new Map(rows.map((r) => [Number(r.id), String(r.name)]));
  for (const t of await loadTargets(db, senders)) {
    const ward = names.get(t.wardId);
    if (ward && due.has(ward)) await sendOnce(db, t, "maintenance", week.today, maintenanceNotice(ward), result);
  }
  return result;
}
