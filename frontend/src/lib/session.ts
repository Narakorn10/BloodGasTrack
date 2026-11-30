// session ฝั่งเบราว์เซอร์: เก็บเฉพาะ token + ข้อมูลผู้ใช้ใต้คีย์ bgt_session (ห้ามมีรหัสผ่าน)

export interface SessionUser {
  username: string;
  fullName: string;
  role: string;
  company: string;
  /** ชื่อหอที่เข้าถึงได้ (admin = ทุกหอ) มาจาก action getWards */
  wards: string[];
  /** true = ล็อกอินด้วยรหัสชั่วคราว ต้องเปลี่ยนรหัสก่อนใช้หน้าอื่น (เซิร์ฟเวอร์บังคับอีกชั้น) */
  mustChangePassword?: boolean;
}

export interface Session {
  token: string;
  user: SessionUser;
}

export const SESSION_KEY = "bgt_session";
export const DRAFT_PREFIX = "bgt_draft:";
const RETURN_KEY = "bgt_return_to";
const LEGACY_KEYS = ["cred", "user", "sessionToken"];

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

export function parseSession(raw: string | null): Session | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null) return null;
    const { token, user } = v as { token?: unknown; user?: Record<string, unknown> };
    if (typeof token !== "string" || token === "" || typeof user !== "object" || user === null) return null;
    const { username, fullName, role, company, wards, mustChangePassword } = user;
    if (typeof username !== "string" || username === "" || typeof fullName !== "string" || typeof role !== "string" || typeof company !== "string" || !isStringArray(wards)) {
      return null;
    }
    return { token, user: { username, fullName, role, company, wards, ...(mustChangePassword === true ? { mustChangePassword: true } : {}) } };
  } catch {
    return null;
  }
}

// เบราว์เซอร์อาจบล็อก storage (โหมดส่วนตัว ฯลฯ): ทุกฟังก์ชันต้องไม่ throw
function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export function getSession(): Session | null {
  return safe(() => parseSession(localStorage.getItem(SESSION_KEY)), null);
}

export function setSession(s: Session): void {
  safe(() => localStorage.setItem(SESSION_KEY, JSON.stringify(s)), undefined);
}

function removeDraftsOf(username: string): void {
  const prefix = `${DRAFT_PREFIX}${username}:`;
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(prefix)) keys.push(k);
  }
  keys.forEach((k) => localStorage.removeItem(k));
}

/** ออกจากระบบ: ลบ session และร่างของผู้ใช้นี้ (เครื่องในหอใช้ร่วมกัน คนถัดไปต้องไม่เห็นร่างของคนก่อน) */
export function clearSession(): void {
  safe(() => {
    const s = getSession();
    if (s) removeDraftsOf(s.user.username);
    localStorage.removeItem(SESSION_KEY);
  }, undefined);
}

/** session หมดอายุ: ลบแค่ session เก็บร่างไว้ แล้วจำหน้าที่จะกลับมาหลังล็อกอินใหม่ */
export function expireSession(returnTo?: string): void {
  safe(() => {
    localStorage.removeItem(SESSION_KEY);
    if (returnTo) sessionStorage.setItem(RETURN_KEY, returnTo);
  }, undefined);
}

/** อ่านแล้วลบทันที; รับเฉพาะพาธภายในเว็บ */
export function takeReturnTo(): string | null {
  return safe(() => {
    const v = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return v && v.startsWith("/") && !v.startsWith("//") ? v : null;
  }, null);
}

/** ลบคีย์เก่าของหน้าเว็บเวอร์ชันก่อน (เคยเก็บรหัสผ่านใน cred) */
export function purgeLegacyKeys(): void {
  safe(() => LEGACY_KEYS.forEach((k) => localStorage.removeItem(k)), undefined);
}
