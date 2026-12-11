import type { Db } from "../db";
import type { SessionUser } from "../auth";
import type { MaintenanceDay, MaintenanceStatus } from "@/lib/maintenanceTypes";

// ตารางบำรุงรักษาของสัปดาห์นี้ (จันทร์–อาทิตย์ เวลาไทย) เฉพาะหอที่ผู้ใช้เข้าถึงได้
// ตารางของแต่ละวัน = แถวล่าสุดที่บันทึกก่อนสิ้นวันนั้น การแก้ตารางวันนี้จึงไม่ย้อนไปเปลี่ยนวันที่ผ่านมาแล้ว
// "ทำแล้ว" = มีบันทึกของหอในวันนั้นที่ติ๊ก Deprotein หรือ Conditioning
export async function getMaintenanceWeekForUser(db: Db, user: SessionUser, now: Date = new Date()) {
  const { rows } = await db.query(
    `WITH t AS (SELECT ($1::timestamptz AT TIME ZONE 'Asia/Bangkok')::date AS today),
          days AS (SELECT date_trunc('week', t.today)::date + i AS d, i + 1 AS weekday FROM t, generate_series(0, 6) AS i)
     SELECT to_char(days.d, 'YYYY-MM-DD') AS date, days.weekday, btrim(w.name) AS ward,
            EXISTS (SELECT 1 FROM audit_log a WHERE a.ward_id = w.id AND (a.deprotein OR a.condition)
                      AND a.occurred_at >= days.d::timestamp AT TIME ZONE 'Asia/Bangkok'
                      AND a.occurred_at < (days.d + 1)::timestamp AT TIME ZONE 'Asia/Bangkok') AS done
       FROM days
       CROSS JOIN wards w
       CROSS JOIN LATERAL (SELECT s.weekdays FROM maintenance_schedule s
                            WHERE s.ward_id = w.id AND s.created_at < (days.d + 1)::timestamp AT TIME ZONE 'Asia/Bangkok'
                            ORDER BY s.seq DESC LIMIT 1) s
      WHERE w.deleted_at IS NULL AND w.name_key = ANY (SELECT lower(btrim(n)) FROM unnest($2::text[]) AS n)
        AND days.weekday = ANY (s.weekdays)
      ORDER BY days.d, w.id`,
    [now.toISOString(), [...user.wards]],
  );
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const days: MaintenanceDay[] = [];
  for (const r of rows) {
    const date = String(r.date);
    const status: MaintenanceStatus = r.done === true ? "done" : date === today ? "due" : date < today ? "missed" : "upcoming";
    let day = days.at(-1);
    if (day?.date !== date) days.push((day = { date, weekday: Number(r.weekday), wards: [] }));
    day.wards.push({ ward: String(r.ward), status });
  }
  return { success: true as const, today, days };
}
