import type { Db } from "./db";

export type SessionUser = {
  id: number;
  username: string;
  fullName: string;
  role: "admin" | "technician" | "ward";
  ward: string;
  company: string;
};

// งาน 2.2 จะเติมตัวจริง (ตรวจ token จากตาราง sessions)
export async function getSessionUser(_db: Db, _token: unknown): Promise<SessionUser | null> {
  return null;
}
