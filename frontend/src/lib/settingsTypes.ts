// ข้อมูลที่ action แอดมินตอบ (รูปแบบตาม server/admin/users.ts และ wards.ts) ไม่มีแฮชหรือรหัส

export interface AdminUser {
  id: number;
  username: string;
  fullName: string;
  role: string;
  ward: string;
  wards: string[];
  company: string;
  active: boolean;
  passwordStatus: "ok" | "temporary" | "needs_reset";
  lastLoginAt: string | null;
}

export interface LineGroupSettings {
  linked: boolean;
  /** ท้าย 4 ตัวของ Group ID (ไม่ส่ง id เต็ม) */
  groupHint: string | null;
  enabled: boolean;
  notifyExpiry: boolean;
  notifyLow: boolean;
  /** กลุ่มที่ webhook พบและยังไม่ได้ผูก */
  detected: { hint: string; at: string | null } | null;
}

/** ตั้งค่า env บนเซิร์ฟเวอร์ครบหรือยัง (ไม่มีค่าลับ) */
export interface LineConfigured {
  push: boolean;
  cron: boolean;
  webhook: boolean;
}

export interface AdminWard {
  id: number;
  name: string;
  active: boolean;
  wardUserCount: number;
  technicianCount: number;
  lastRecordAt: string | null;
}
