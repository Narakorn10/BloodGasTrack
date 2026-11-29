import type { SessionUser } from "./auth";
import { RpcError } from "./errors";

const roleOf = (user: Pick<SessionUser, "role"> | null | undefined) => String(user?.role ?? "").trim().toLowerCase();

export const isAdmin = (user: SessionUser | null | undefined) => roleOf(user) === "admin";
export const isTechnician = (user: SessionUser | null | undefined) => roleOf(user) === "technician";

// Code.js:185-203 — คืนชื่อหอที่ตัดช่องว่างแล้ว (ward ใช้ชื่อหอที่ลงทะเบียนของผู้ใช้)
export function assertWardAccess(user: SessionUser, requestedWard: unknown): string {
  const ward = String(requestedWard ?? "").trim();
  if (!ward) throw new RpcError("Ward is required");
  if (isAdmin(user)) return ward;

  const assigned = String(user.ward ?? "").trim();
  if (!assigned || assigned.toLowerCase() !== ward.toLowerCase()) throw new RpcError("Forbidden ward");
  return assigned;
}
