import { api } from "./api";
import { thaiError } from "./messages";
import { clearSession, setSession, type SessionUser } from "./session";

export type SignInResult = { ok: true; user: SessionUser } | { ok: false; message: string };

/** ล็อกอิน: เก็บ session เมื่อได้ทั้ง token และรายชื่อหอที่เข้าถึงได้เท่านั้น (ไม่เก็บรหัสผ่าน) */
export async function signIn(username: string, password: string): Promise<SignInResult> {
  const res = await api.post("login", { username, password });
  if (!res.success || typeof res.sessionToken !== "string") return { ok: false, message: thaiError(res.message) };
  const token = res.sessionToken;
  const u = (res.user ?? {}) as Record<string, unknown>;

  const wardsRes = await api.post("getWards", { sessionToken: token });
  if (!wardsRes.success || !Array.isArray(wardsRes.wards)) return { ok: false, message: thaiError(wardsRes.message) };

  const user: SessionUser = {
    username: String(u.username ?? ""),
    fullName: String(u.fullName ?? ""),
    role: String(u.role ?? ""),
    company: String(u.company ?? ""),
    wards: wardsRes.wards.map(String),
  };
  setSession({ token, user });
  return { ok: true, user };
}

/** ออกจากระบบ: สั่งเพิกถอน token ที่เซิร์ฟเวอร์ แต่ถึง API ล้มก็ล้าง session และร่างในเครื่อง */
export async function signOut(): Promise<void> {
  try {
    await api.post("logout");
  } catch {
    // ติดต่อไม่ได้: ล้างฝั่งเครื่องต่อ (token ยังหมดอายุเองตามเวลาของเซิร์ฟเวอร์)
  }
  clearSession();
}
