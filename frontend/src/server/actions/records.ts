import type { Queryable } from "../db";
import type { SessionUser } from "../auth";
import { assertWardAccess, isTechnician } from "../access";
import { RpcError } from "../errors";
import { recordColumns, toRecord } from "../mapping";
import { findWard, getWardsForUser } from "./wards";
import { getLogsForUser } from "./logs";

const NO_VIEW = "Technician users cannot view reagent records";

async function readLastRecord(q: Queryable, ward: string) {
  const w = await findWard(q, ward);
  if (!w) return { success: true as const, record: null };
  const { rows } = await q.query(`SELECT ${recordColumns("rs", "updated_at")} FROM reagent_status rs WHERE rs.ward_id = $1`, [w.id]);
  return { success: true as const, record: rows[0] ? toRecord(rows[0], w.name) : null };
}

// Code.js:465
export async function getLastRecordForUser(q: Queryable, user: SessionUser, ward: unknown) {
  if (isTechnician(user)) throw new RpcError(NO_VIEW);
  return readLastRecord(q, assertWardAccess(user, ward));
}

// Code.js:209
export async function getWardDataBatchForUser(q: Queryable, user: SessionUser, ward: unknown) {
  if (isTechnician(user)) throw new RpcError(NO_VIEW);
  const name = assertWardAccess(user, ward);
  const last = await readLastRecord(q, name);
  const logs = (await getLogsForUser(q, user, { ward: name, limit: 20 })) as { logs: unknown[] };
  const wards = await getWardsForUser(q, user);
  return { success: true, record: last.record, logs: logs.logs, wards: wards.wards };
}
