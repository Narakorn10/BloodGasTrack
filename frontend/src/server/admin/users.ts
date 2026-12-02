import type { Db, Queryable } from "../db";
import type { SessionUser } from "../auth";
import { RpcError } from "../errors";
import { BCRYPT_COST } from "../actions/login";
import { hashNewPassword } from "../credentials";
import { findWard } from "../actions/wards";
import { assertNotLastAdmin, normalizeRequestId, requireAdmin, withAdminTx } from "./guard";
import { writeAdminAudit, type AdminAuditChange } from "./audit";
import { generateTempPassword } from "./temp-password";
import { CONTROL_CHARS, TEMP_PASSWORD_TTL_HOURS, USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH, USERNAME_PATTERN } from "./policy";

type Role = "admin" | "technician" | "ward";
type Body = Record<string, unknown>;
type Opts = { bcryptCost?: number };
type Ward = { id: number; name: string };

const ROLES: readonly Role[] = ["admin", "technician", "ward"];
const MAX_NAME_LENGTH = 100;
const OWN_ACCOUNT = "Cannot change your own role or status";

// ---------- parse ข้อมูลเข้า (ตรวจที่ขอบเขต แล้วใช้ชนิดที่ถูกต้องภายใน) ----------

function parseUserId(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw <= 0) throw new RpcError("Invalid userId");
  return raw;
}

function parseUsername(raw: unknown): string {
  if (typeof raw !== "string" || raw.length < USERNAME_MIN_LENGTH || raw.length > USERNAME_MAX_LENGTH || !USERNAME_PATTERN.test(raw)) {
    throw new RpcError(`Username must be ${USERNAME_MIN_LENGTH}-${USERNAME_MAX_LENGTH} characters: a-z 0-9 . _ -`);
  }
  return raw;
}

function parseRole(raw: unknown): Role {
  const role = ROLES.find((r) => r === raw);
  if (!role) throw new RpcError("Invalid role");
  return role;
}

function parseFullName(raw: unknown): string {
  if (typeof raw === "string" && CONTROL_CHARS.test(raw)) throw new RpcError("Full name contains invalid characters");
  const name = typeof raw === "string" ? raw.trim() : "";
  if (name === "") throw new RpcError("Full name is required");
  if ([...name].length > MAX_NAME_LENGTH) throw new RpcError("Full name is too long");
  return name;
}

function parseCompany(raw: unknown): string {
  if (typeof raw === "string" && CONTROL_CHARS.test(raw)) throw new RpcError("Company contains invalid characters");
  const company = typeof raw === "string" ? raw.trim() : "";
  if ([...company].length > MAX_NAME_LENGTH) throw new RpcError("Company is too long");
  return company;
}

// ---------- การผูกหอตาม role ----------

// ward: หอเดียวใน users.ward_id · technician: หลายหอใน user_wards · admin: ไม่ผูก
type Placement = { role: "ward"; ward: Ward } | { role: "technician"; wards: Ward[] } | { role: "admin" };

const wardLabel = (p: Placement): string | null => (p.role === "ward" ? p.ward.name : null);
const wardsLabel = (p: Placement): string | null => (p.role === "technician" ? p.wards.map((w) => w.name).join(", ") : null);

const given = (v: unknown) => v !== undefined && v !== null;
const givenWard = (v: unknown) => given(v) && !(typeof v === "string" && v.trim() === "");

async function openWard(q: Queryable, name: unknown): Promise<Ward> {
  if (typeof name !== "string") throw new RpcError("Invalid ward");
  const w = await findWard(q, name);
  if (!w) throw new RpcError("Ward not found");
  return w;
}

// ใช้เมื่อกำหนดหอใหม่ทั้งหมด (สร้างผู้ใช้ หรือเปลี่ยน role) — ฟิลด์ที่ role นั้นต้องใช้ต้องมี ฟิลด์ของ role อื่นห้ามมี
async function resolvePlacement(q: Queryable, role: Role, input: { ward: unknown; wards: unknown }): Promise<Placement> {
  if (role === "admin") {
    if (givenWard(input.ward) || given(input.wards)) throw new RpcError("Admins are not assigned to wards");
    return { role };
  }
  if (role === "ward") {
    if (given(input.wards)) throw new RpcError("Ward users have exactly one ward");
    if (!givenWard(input.ward)) throw new RpcError("Ward is required");
    return { role, ward: await openWard(q, input.ward) };
  }
  if (givenWard(input.ward)) throw new RpcError("Technicians use wards, not ward");
  if (!Array.isArray(input.wards) || input.wards.length === 0) throw new RpcError("Technicians need at least one ward");
  const found = new Map<number, Ward>();
  for (const name of input.wards) {
    const w = await openWard(q, name);
    found.set(w.id, w);
  }
  return { role, wards: [...found.values()].sort((a, b) => a.id - b.id) };
}

async function currentPlacement(q: Queryable, u: { id: number; role: Role; ward_id: number | null }): Promise<Placement> {
  if (u.role === "ward") {
    const r = await q.query("SELECT id, btrim(name) AS name FROM wards WHERE id = $1", [u.ward_id]);
    return r.rows[0] ? { role: "ward", ward: { id: Number(r.rows[0].id), name: String(r.rows[0].name) } } : { role: "ward", ward: { id: 0, name: "" } };
  }
  if (u.role === "technician") {
    const r = await q.query("SELECT w.id, btrim(w.name) AS name FROM user_wards uw JOIN wards w ON w.id = uw.ward_id WHERE uw.user_id = $1 ORDER BY w.id", [u.id]);
    return { role: "technician", wards: r.rows.map((x) => ({ id: Number(x.id), name: String(x.name) })) };
  }
  return { role: "admin" };
}

const wardIdOf = (p: Placement): number | null => (p.role === "ward" ? p.ward.id : null);

async function replaceUserWards(tx: Queryable, userId: number, p: Placement): Promise<void> {
  await tx.query("DELETE FROM user_wards WHERE user_id = $1", [userId]);
  if (p.role === "technician") for (const w of p.wards) await tx.query("INSERT INTO user_wards (user_id, ward_id) VALUES ($1, $2)", [userId, w.id]);
}

// ---------- ตัวช่วยร่วม ----------

type Target = { id: number; username: string; role: Role; active: boolean; ward_id: number | null; full_name: string; company: string; password_state: string; password_must_change: boolean };

async function loadTarget(tx: Queryable, userId: number): Promise<Target> {
  const { rows } = await tx.query(
    `SELECT id, username, role, active, ward_id, full_name, company, password_state, password_must_change
       FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
    [userId],
  );
  const r = rows[0];
  if (!r) throw new RpcError("User not found");
  return {
    id: Number(r.id), username: String(r.username), role: parseRole(r.role), active: r.active === true,
    ward_id: r.ward_id === null ? null : Number(r.ward_id), full_name: String(r.full_name), company: String(r.company),
    password_state: String(r.password_state), password_must_change: r.password_must_change === true,
  };
}

const revokeAllSessions = (tx: Queryable, userId: number) => tx.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);

const credentialKind = (t: Target) => (t.password_state === "must_reset" ? "needs_reset" : t.password_must_change ? "temporary" : t.password_state === "legacy_sha256" ? "legacy" : "bcrypt");

// รหัสชั่วคราว: เก็บเฉพาะ bcrypt + ตั้งให้ต้องเปลี่ยนและหมดอายุใน TEMP_PASSWORD_TTL_HOURS ชั่วโมง (ค่าที่ส่งกลับให้แอดมินครั้งเดียว)
async function issueTempPassword(tx: Queryable, userId: number, cost: number): Promise<string> {
  const temporaryPassword = generateTempPassword();
  const hash = await hashNewPassword(temporaryPassword, cost);
  await tx.query(
    `UPDATE users SET password_hash = $2, legacy_sha256 = NULL, password_state = 'bcrypt', password_prehash = true, password_must_change = true,
                      password_temp_expires_at = now() + ($3::int * interval '1 hour'), updated_at = now()
      WHERE id = $1`,
    [userId, hash, TEMP_PASSWORD_TTL_HOURS],
  );
  return temporaryPassword;
}

const diff = (field: string, before: string | boolean | null, after: string | boolean | null): AdminAuditChange[] => (before === after ? [] : [{ field, before, after }]);

// ---------- action ----------

export type AdminUserRow = {
  id: number; username: string; fullName: string; role: Role; ward: string; wards: string[]; company: string; active: boolean;
  passwordStatus: "ok" | "temporary" | "needs_reset"; lastLoginAt: string | null;
};

export async function adminListUsers(db: Db, actor: SessionUser) {
  requireAdmin(actor);
  const { rows } = await db.query(
    `SELECT u.id, u.username, u.full_name, u.role, u.company, u.active, u.password_state, u.password_must_change,
            COALESCE(btrim(w.name), '') AS ward,
            ARRAY(SELECT btrim(x.name) FROM user_wards uw JOIN wards x ON x.id = uw.ward_id
                   WHERE uw.user_id = u.id AND x.deleted_at IS NULL ORDER BY x.id) AS tech_wards,
            (SELECT max(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_login
       FROM users u LEFT JOIN wards w ON w.id = u.ward_id
      WHERE u.deleted_at IS NULL ORDER BY u.username_key, u.id`,
  );
  const users: AdminUserRow[] = rows.map((r) => {
    const role = parseRole(r.role);
    const ward = String(r.ward);
    return {
      id: Number(r.id), username: String(r.username), fullName: String(r.full_name), role, ward,
      wards: role === "technician" ? (r.tech_wards as unknown[]).map(String) : role === "ward" && ward ? [ward] : [],
      company: String(r.company), active: r.active === true,
      passwordStatus: r.password_state === "must_reset" ? "needs_reset" : r.password_must_change === true ? "temporary" : "ok",
      lastLoginAt: r.last_login instanceof Date ? r.last_login.toISOString() : r.last_login ? new Date(String(r.last_login)).toISOString() : null,
    };
  });
  return { success: true as const, users };
}

export async function adminCreateUser(db: Db, actor: SessionUser, body: Body, opts: Opts = {}) {
  requireAdmin(actor);
  const username = parseUsername(body.username);
  const fullName = parseFullName(body.fullName);
  const role = parseRole(body.role);
  const company = parseCompany(body.company);
  const requestId = normalizeRequestId(body.requestId);

  const result = await withAdminTx(db, requestId, { actorUserId: actor.id, actions: ["user_create"] }, async (tx) => {
    const placement = await resolvePlacement(tx, role, { ward: body.ward, wards: body.wards });
    const dup = await tx.query("SELECT 1 FROM users WHERE username_key = lower(btrim($1)) AND deleted_at IS NULL", [username]);
    if (dup.rows.length > 0) throw new RpcError("Username already exists");

    const inserted = await tx.query(
      `INSERT INTO users (username, password_state, full_name, role, role_raw, ward_id, company, active)
       VALUES ($1, 'must_reset', $2, $3, $3, $4, $5, true) RETURNING id`,
      [username, fullName, role, wardIdOf(placement), company],
    );
    const userId = Number(inserted.rows[0].id);
    await replaceUserWards(tx, userId, placement);
    const temporaryPassword = await issueTempPassword(tx, userId, opts.bcryptCost ?? BCRYPT_COST);

    await writeAdminAudit(tx, {
      id: requestId, actorUserId: actor.id, action: "user_create", targetUserId: userId,
      changes: [
        ...diff("username", null, username), ...diff("fullName", null, fullName), ...diff("role", null, role),
        ...diff("ward", null, wardLabel(placement)), ...diff("wards", null, wardsLabel(placement)), ...diff("company", null, company || null),
      ],
    });
    return { success: true as const, userId, temporaryPassword: temporaryPassword as string | null };
  });

  if (!("alreadyDone" in result)) return result;
  const prior = await db.query("SELECT target_user_id FROM admin_audit WHERE id = $1", [requestId]);
  return { success: true as const, userId: Number(prior.rows[0]?.target_user_id ?? 0), temporaryPassword: null, alreadyDone: true as const };
}

export async function adminUpdateUser(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  const userId = parseUserId(body.userId);
  const fullName = body.fullName === undefined ? undefined : parseFullName(body.fullName);
  const company = body.company === undefined ? undefined : parseCompany(body.company);
  const role = body.role === undefined ? undefined : parseRole(body.role);
  const requestId = normalizeRequestId(body.requestId);

  const result = await withAdminTx(db, requestId, { actorUserId: actor.id, actions: ["user_update"] }, async (tx) => {
    const cur = await loadTarget(tx, userId);
    const nextRole = role ?? cur.role;
    const roleChanged = nextRole !== cur.role;
    if (roleChanged && cur.id === actor.id) throw new RpcError(OWN_ACCOUNT);

    const before = await currentPlacement(tx, cur);
    let after: Placement = before;
    if (roleChanged) {
      after = await resolvePlacement(tx, nextRole, { ward: body.ward, wards: body.wards });
    } else if (cur.role === "ward" && given(body.wards)) {
      throw new RpcError("Ward users have exactly one ward");
    } else if (cur.role === "technician" && givenWard(body.ward)) {
      throw new RpcError("Technicians use wards, not ward");
    } else if (cur.role === "admin" && (givenWard(body.ward) || given(body.wards))) {
      throw new RpcError("Admins are not assigned to wards");
    } else if (givenWard(body.ward) || given(body.wards)) {
      after = await resolvePlacement(tx, cur.role, { ward: body.ward, wards: body.wards });
    }
    if (roleChanged) await assertNotLastAdmin(tx, cur.id, { role: nextRole });

    const nextName = fullName ?? cur.full_name;
    const nextCompany = company ?? cur.company;
    const changes = [
      ...diff("fullName", cur.full_name, nextName), ...diff("company", cur.company, nextCompany), ...diff("role", cur.role, nextRole),
      ...diff("ward", wardLabel(before), wardLabel(after)), ...diff("wards", wardsLabel(before), wardsLabel(after)),
    ];
    if (changes.length === 0) return { success: true as const };

    await tx.query("UPDATE users SET full_name = $2, company = $3, role = $4, role_raw = $4, ward_id = $5, updated_at = now() WHERE id = $1", [cur.id, nextName, nextCompany, nextRole, wardIdOf(after)]);
    if (wardsLabel(before) !== wardsLabel(after)) await replaceUserWards(tx, cur.id, after);
    await writeAdminAudit(tx, { id: requestId, actorUserId: actor.id, action: "user_update", targetUserId: cur.id, changes });
    return { success: true as const };
  });
  return "alreadyDone" in result ? { success: true as const, alreadyDone: true as const } : result;
}

export async function adminSetUserActive(db: Db, actor: SessionUser, body: Body) {
  requireAdmin(actor);
  const userId = parseUserId(body.userId);
  if (typeof body.active !== "boolean") throw new RpcError("Invalid active value");
  const active = body.active;
  const requestId = normalizeRequestId(body.requestId);

  const result = await withAdminTx(db, requestId, { actorUserId: actor.id, actions: ["user_activate", "user_deactivate"] }, async (tx) => {
    const cur = await loadTarget(tx, userId);
    if (cur.id === actor.id) throw new RpcError(OWN_ACCOUNT);
    if (cur.active === active) return { success: true as const };
    if (!active) await assertNotLastAdmin(tx, cur.id, { active: false });

    await tx.query("UPDATE users SET active = $2, updated_at = now() WHERE id = $1", [cur.id, active]);
    // ปิดแล้วเปิดกลับ token เก่าต้องไม่กลับมาใช้ได้: revoke ทุกครั้งที่เปลี่ยนสถานะ
    await revokeAllSessions(tx, cur.id);
    await writeAdminAudit(tx, {
      id: requestId, actorUserId: actor.id, action: active ? "user_activate" : "user_deactivate", targetUserId: cur.id,
      changes: diff("active", cur.active, active),
    });
    return { success: true as const };
  });
  return "alreadyDone" in result ? { success: true as const, alreadyDone: true as const } : result;
}

export async function adminResetPassword(db: Db, actor: SessionUser, body: Body, opts: Opts = {}) {
  requireAdmin(actor);
  const userId = parseUserId(body.userId);
  const requestId = normalizeRequestId(body.requestId);

  const result = await withAdminTx(db, requestId, { actorUserId: actor.id, actions: ["user_reset_password"] }, async (tx) => {
    const cur = await loadTarget(tx, userId);
    const temporaryPassword = await issueTempPassword(tx, cur.id, opts.bcryptCost ?? BCRYPT_COST);
    await revokeAllSessions(tx, cur.id);
    await writeAdminAudit(tx, {
      id: requestId, actorUserId: actor.id, action: "user_reset_password", targetUserId: cur.id,
      changes: diff("credential_kind", credentialKind(cur), "temporary"),
    });
    return { success: true as const, temporaryPassword: temporaryPassword as string | null };
  });
  // ส่งซ้ำ: ไม่สร้างรหัสใหม่และไม่แสดงรหัสเดิมซ้ำ
  return "alreadyDone" in result ? { success: true as const, temporaryPassword: null, alreadyDone: true as const } : result;
}
