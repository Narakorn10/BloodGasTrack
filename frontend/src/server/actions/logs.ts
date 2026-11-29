import type { Queryable } from "../db";
import type { SessionUser } from "../auth";
import { assertWardAccess, isTechnician } from "../access";
import { recordColumns, toLogRecord } from "../mapping";
import { findWard } from "./wards";

const MAX_LIMIT = 50;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CURSOR_KEY = `to_char(a.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([\s\S]+)$/;

const encodeCursor = (key: string, id: string) => Buffer.from(`${key}|${id}`, "utf8").toString("base64url");

// cursor ที่อ่านไม่ได้ = เริ่มหน้าแรก (เหมือน decodeCursor_ ใน Code.js)
function decodeCursor(cursor: unknown): { key: string; id: string } | null {
  if (typeof cursor !== "string" || cursor === "" || cursor.length > 1000) return null;
  const m = CURSOR.exec(Buffer.from(cursor, "base64url").toString("utf8"));
  return m ? { key: m[1], id: m[2] } : null;
}

const asList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String) : String(v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

// Code.js:498 — technician เห็นเฉพาะรายการของตัวเอง
export async function getLogsForUser(q: Queryable, user: SessionUser, params: Record<string, unknown>) {
  const options = params ?? {};
  const wardName = assertWardAccess(user, options.ward);
  const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(String(options.limit), 10) || 20));
  const empty = { success: true, logs: [], nextCursor: null, hasMore: false };

  const ward = await findWard(q, wardName);
  if (!ward) return empty;

  const args: unknown[] = [ward.id];
  const where = ["a.ward_id = $1"];
  const arg = (v: unknown) => `$${args.push(v)}`;

  // วันที่ตีความเป็นเวลาไทย (รวมทั้งวันของ dateTo); ค่าที่ไม่ใช่วันที่ถูกข้าม เหมือน Code.js
  if (typeof options.dateFrom === "string" && DAY.test(options.dateFrom)) {
    where.push(`a.occurred_at >= (${arg(options.dateFrom)}::date)::timestamp AT TIME ZONE 'Asia/Bangkok'`);
  }
  if (typeof options.dateTo === "string" && DAY.test(options.dateTo)) {
    where.push(`a.occurred_at < ((${arg(options.dateTo)}::date) + 1)::timestamp AT TIME ZONE 'Asia/Bangkok'`);
  }
  const types = asList(options.eventTypes);
  if (types.length > 0) where.push(`a.event_types && ${arg(types)}::text[]`);
  if (options.onlyWithComment === true || String(options.onlyWithComment) === "true") where.push("btrim(a.comment) <> ''");
  if (isTechnician(user)) where.push(`lower(btrim(a.actor_username)) = lower(btrim(${arg(user.username)}))`);

  const query = String(options.query ?? "").trim().toLowerCase();
  if (query) {
    where.push(`position(${arg(query)} in lower(concat_ws(' ', a.worker, COALESCE(NULLIF(a.actor_name, ''), a.worker), a.actor_username,
      a.reagent_lot, a.wash_lot, a.qc_lot, a.service_company, a.service_technician, a.service_work, a.comment))) > 0`);
  }

  // cursor ชี้ที่แถวแรกของหน้าถัดไป (รวมแถวนั้น) เรียงตาม (เวลา, id) จากใหม่ไปเก่า
  const cur = decodeCursor(options.cursor);
  if (cur) where.push(`(a.occurred_at, a.id) <= (${arg(cur.key)}::timestamptz, ${arg(cur.id)}::text)`);

  const limitArg = arg(limit + 1);
  const { rows } = await q.query(
    `SELECT a.id, a.actor_username, a.actor_name, a.event_types, a.changes, a.schema_version,
            ${CURSOR_KEY} AS cursor_key, ${recordColumns("a", "occurred_at")}
       FROM audit_log a WHERE ${where.join(" AND ")}
      ORDER BY a.occurred_at DESC, a.id DESC LIMIT ${limitArg}`,
    args,
  );

  const hasMore = rows.length > limit;
  return {
    success: true,
    logs: rows.slice(0, limit).map((r) => toLogRecord(r, ward.name)),
    nextCursor: hasMore ? encodeCursor(String(rows[limit].cursor_key), String(rows[limit].id)) : null,
    hasMore,
  };
}
