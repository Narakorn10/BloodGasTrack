import type { Queryable } from "@/server/db";

// ต้องตรงกับ CHECK ของ admin_audit.action ใน 0003_settings.sql (ขยายใน 0005_line_notify.sql) (เทสต์ audit.test.ts ตรวจให้)
export const ADMIN_AUDIT_ACTIONS = [
  "user_create",
  "user_update",
  "user_deactivate",
  "user_activate",
  "user_reset_password",
  "ward_create",
  "ward_rename",
  "ward_close",
  "ward_reopen",
  "self_change_password",
  "line_settings_update",
  "line_group_set",
  "line_unlink",
] as const;
export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];

// ค่าก่อน/หลังของหนึ่งฟิลด์ · ห้ามใส่รหัสหรือแฮช (ฐานข้อมูลปฏิเสธคีย์ที่ชื่อมี password/hash/token ด้วย)
export type AdminAuditChange = { field: string; before: string | number | boolean | null; after: string | number | boolean | null };

export type AdminAuditEntry = {
  id: string; // = requestId
  actorUserId: number;
  action: AdminAuditAction;
  targetUserId?: number;
  targetWardId?: number;
  changes: readonly AdminAuditChange[];
};

// เรียกใน withAdminTx เสมอ และต้องใช้ id = requestId เดิม ไม่งั้นการตรวจคำขอซ้ำไม่ทำงาน
export async function writeAdminAudit(tx: Queryable, entry: AdminAuditEntry): Promise<void> {
  await tx.query(
    "INSERT INTO admin_audit (id, actor_user_id, action, target_user_id, target_ward_id, changes) VALUES ($1, $2, $3, $4, $5, $6::jsonb)",
    [entry.id, entry.actorUserId, entry.action, entry.targetUserId ?? null, entry.targetWardId ?? null, JSON.stringify(entry.changes)],
  );
}
