import { createHash, randomBytes } from "node:crypto";
import type { Db } from "./db";

export type SessionUser = {
  id: number;
  username: string;
  fullName: string;
  role: "admin" | "technician" | "ward";
  ward: string;
  // ชื่อหอที่เข้าถึงได้: admin = ทุกหอในชีต Wards · ward = หอเดียวของตัวเอง · technician = หอใน user_wards เท่านั้น
  wards: string[];
  company: string;
  // รหัสชั่วคราว (0003): session นี้เรียกได้แค่ changePassword กับ logout จนกว่าจะเปลี่ยนรหัส
  mustChangePassword: boolean;
};

// อายุ session เท่า SESSION_TTL_SECONDS ใน Code.js (8 ชั่วโมง)
export const SESSION_TTL_SECONDS = 60 * 60 * 8;

export const sha256Hex = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

// token 32 byte สุ่ม ส่งให้ผู้ใช้ครั้งเดียว; ในฐานเก็บเฉพาะแฮช
export async function createSession(db: Db, userId: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    "INSERT INTO sessions (token_sha256, user_id, expires_at) VALUES ($1, $2, now() + ($3::int * interval '1 second'))",
    [sha256Hex(token), userId, SESSION_TTL_SECONDS],
  );
  return token;
}

// token ที่ใช้ไม่ได้ (ไม่ใช่ string / ไม่มี / หมดอายุ / ถูก revoke / ผู้ใช้ถูกปิดหรือลบ) -> null
export async function getSessionUser(db: Db, token: unknown): Promise<SessionUser | null> {
  if (typeof token !== "string" || token === "" || token.length > 200) return null;
  const { rows } = await db.query(
    `SELECT u.id, u.username, u.full_name, u.role, u.company, u.password_must_change, COALESCE(w.name, '') AS ward,
            CASE u.role
              WHEN 'admin' THEN ARRAY(SELECT btrim(x.name) FROM wards x WHERE x.in_wards_sheet AND x.deleted_at IS NULL ORDER BY x.id)
              WHEN 'technician' THEN ARRAY(SELECT btrim(x.name) FROM user_wards uw JOIN wards x ON x.id = uw.ward_id
                                            WHERE uw.user_id = u.id AND x.deleted_at IS NULL ORDER BY x.id)
            END AS wards
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN wards w ON w.id = u.ward_id
      WHERE s.token_sha256 = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
        AND u.active AND u.deleted_at IS NULL`,
    [sha256Hex(token)],
  );
  const r = rows[0];
  if (!r) return null;
  const ward = String(r.ward).trim();
  return {
    id: Number(r.id),
    username: String(r.username),
    fullName: String(r.full_name),
    role: r.role as SessionUser["role"],
    ward: String(r.ward),
    // role ward: หอเดียวจาก users.ward_id (ไม่มีหอ = ว่าง); admin/technician มาจากคำสั่งด้านบน
    wards: Array.isArray(r.wards) ? r.wards.map(String).filter(Boolean) : ward ? [ward] : [],
    company: String(r.company),
    mustChangePassword: r.password_must_change === true,
  };
}
