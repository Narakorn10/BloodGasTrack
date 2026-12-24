import type { Db } from "../db";
import type { SessionUser } from "../auth";
import { RpcError } from "../errors";
import { getPushSender, vapidPublicKey, type PushSender } from "../push/client";

type Body = Record<string, unknown>;

// รับเฉพาะบริการ push ของเบราว์เซอร์ (กันให้เซิร์ฟเวอร์ยิงไปที่อยู่ตามใจผู้ใช้)
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
const KEY = /^[A-Za-z0-9_=-]{8,200}$/;

function parseEndpoint(raw: unknown): string {
  try {
    const url = new URL(String(raw));
    if (url.protocol === "https:" && !url.port && String(raw).length <= 1000 && PUSH_HOSTS.some((h) => h.test(url.hostname))) return String(raw);
  } catch {
    // ตกไปโยน error ด้านล่าง
  }
  throw new RpcError("Invalid subscription");
}

function parseKey(raw: unknown): string {
  if (typeof raw !== "string" || !KEY.test(raw)) throw new RpcError("Invalid subscription");
  return raw;
}

function requireReader(user: SessionUser): void {
  if (user.role.trim().toLowerCase() === "technician") throw new RpcError("Forbidden");
}

async function wardId(db: Db, user: SessionUser, raw: unknown): Promise<number> {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!user.wards.some((w) => w === name)) throw new RpcError("Forbidden ward");
  const { rows } = await db.query("SELECT id FROM wards WHERE btrim(name) = $1 AND deleted_at IS NULL", [name]);
  if (!rows[0]) throw new RpcError("Ward not found");
  return Number(rows[0].id);
}

// หอที่เครื่องนี้รับอยู่ (ส่ง endpoint มาเมื่อเบราว์เซอร์ลงทะเบียนไว้แล้ว)
export async function getPushState(db: Db, user: SessionUser, body: Body) {
  requireReader(user);
  let wards: string[] = [];
  if (body.endpoint) {
    const { rows } = await db.query(
      "SELECT btrim(w.name) AS name FROM push_subscriptions p JOIN wards w ON w.id = p.ward_id WHERE p.endpoint = $1 AND p.active AND w.deleted_at IS NULL ORDER BY w.id",
      [String(body.endpoint)],
    );
    wards = rows.map((r) => String(r.name)).filter((w) => user.wards.includes(w));
  }
  return { success: true as const, publicKey: vapidPublicKey(), wards };
}

export async function savePushSubscription(db: Db, user: SessionUser, body: Body) {
  requireReader(user);
  const endpoint = parseEndpoint(body.endpoint);
  const p256dh = parseKey(body.p256dh);
  const auth = parseKey(body.auth);
  const ward = await wardId(db, user, body.ward);
  await db.query(
    `INSERT INTO push_subscriptions (endpoint, p256dh, auth, ward_id, user_id) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (endpoint, ward_id) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_id = EXCLUDED.user_id, active = true, updated_at = now()`,
    [endpoint, p256dh, auth, ward, user.id],
  );
  return { success: true as const };
}

export async function removePushSubscription(db: Db, user: SessionUser, body: Body) {
  requireReader(user);
  const ward = await wardId(db, user, body.ward);
  await db.query("UPDATE push_subscriptions SET active = false, updated_at = now() WHERE endpoint = $1 AND ward_id = $2", [String(body.endpoint ?? ""), ward]);
  return { success: true as const };
}

export async function sendPushTest(db: Db, user: SessionUser, body: Body, sender: PushSender | null = getPushSender()) {
  requireReader(user);
  const ward = await wardId(db, user, body.ward);
  const { rows } = await db.query("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE endpoint = $1 AND ward_id = $2 AND active", [String(body.endpoint ?? ""), ward]);
  if (!rows[0]) throw new RpcError("Push not enabled");
  if (!sender) throw new RpcError("Push is not configured");
  const to = { endpoint: String(rows[0].endpoint), p256dh: String(rows[0].p256dh), auth: String(rows[0].auth) };
  const result = await sender.push(to, { title: "✅ ทดสอบการแจ้งเตือน", body: `${String(body.ward)} — ถ้าเห็นข้อความนี้ แปลว่าตั้งค่าสำเร็จ`, url: "/dashboard" }).catch(() => "failed" as const);
  if (result !== "sent") throw new RpcError("Push send failed");
  return { success: true as const };
}
