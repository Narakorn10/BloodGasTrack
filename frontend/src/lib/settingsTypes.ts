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

export interface AdminWard {
  id: number;
  name: string;
  active: boolean;
  wardUserCount: number;
  technicianCount: number;
  lastRecordAt: string | null;
}
