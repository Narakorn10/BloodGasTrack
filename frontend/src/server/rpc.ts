import type { Db } from "./db";
import { getSessionUser, type SessionUser } from "./auth";
import { RpcError } from "./errors";
import { login } from "./actions/login";
import { getWardsForUser } from "./actions/wards";
import { getLastRecordForUser, getWardDataBatchForUser, saveRecordForUser } from "./actions/records";
import { getLogsForUser } from "./actions/logs";
import { saveServiceReportForUser } from "./actions/service";
import { logoutSession } from "./actions/logout";
import { changePasswordForUser } from "./actions/change-password";
import { adminCreateWard, adminListWards, adminRenameWard, adminSetWardActive } from "./admin/wards";
import { adminGetLineSettings, adminSendLineTest, adminSetLineGroup, adminUnlinkLineGroup, adminUpdateLineSettings } from "./admin/line";
import { scheduleLineNotify } from "./line/schedule";
import { adminCreateUser, adminListUsers, adminResetPassword, adminSetUserActive, adminUpdateUser } from "./admin/users";

type Result = Record<string, unknown>;
type Handler = (db: Db, user: SessionUser, body: Record<string, unknown>) => Promise<Result>;

// action ที่ต้องล็อกอิน (authActions ใน Code.js:362 + logout ที่ระบบใหม่เพิ่ม)
const AUTH_ACTIONS = new Set(["saveRecord", "saveServiceReport", "getLogs", "getLastRecord", "getWardDataBatch", "getWards", "logout", "changePassword",
  "adminListUsers", "adminCreateUser", "adminUpdateUser", "adminSetUserActive", "adminResetPassword",
  "adminListWards", "adminCreateWard", "adminRenameWard", "adminSetWardActive",
  "adminGetLineSettings", "adminUpdateLineSettings", "adminSetLineGroup", "adminUnlinkLineGroup", "adminSendLineTest"]);

// session ที่ต้องเปลี่ยนรหัสก่อน (รหัสชั่วคราว) เรียกได้แค่ action เหล่านี้
const ALLOWED_WHEN_MUST_CHANGE = new Set(["changePassword", "logout"]);

// handler ของแต่ละ action — เติมทีละงาน
const handlers: Record<string, Handler> = {
  getWards: (_db, user) => Promise.resolve(getWardsForUser(user)),
  getLastRecord: (db, user, body) => getLastRecordForUser(db, user, body.ward),
  getWardDataBatch: (db, user, body) => getWardDataBatchForUser(db, user, body.ward),
  getLogs: (db, user, body) => getLogsForUser(db, user, body),
  saveRecord: async (db, user, body) => {
    const res = await saveRecordForUser(db, user, body.data);
    scheduleLineNotify(db, res.logId); // แจ้งไลน์หลังตอบผู้ใช้แล้ว ส่งไม่สำเร็จก็ไม่กระทบการบันทึก
    return res;
  },
  saveServiceReport: (db, user, body) => saveServiceReportForUser(db, user, body.data),
  logout: (db, _user, body) => logoutSession(db, body.sessionToken),
  changePassword: (db, user, body) => changePasswordForUser(db, user, body),
  // แต่ละตัวตรวจสิทธิ์แอดมินเองที่เริ่มฟังก์ชัน (requireAdmin) ก่อนอ่าน body
  adminListUsers: (db, user) => adminListUsers(db, user),
  adminCreateUser: (db, user, body) => adminCreateUser(db, user, body),
  adminUpdateUser: (db, user, body) => adminUpdateUser(db, user, body),
  adminSetUserActive: (db, user, body) => adminSetUserActive(db, user, body),
  adminResetPassword: (db, user, body) => adminResetPassword(db, user, body),
  adminListWards: (db, user) => adminListWards(db, user),
  adminCreateWard: (db, user, body) => adminCreateWard(db, user, body),
  adminRenameWard: (db, user, body) => adminRenameWard(db, user, body),
  adminSetWardActive: (db, user, body) => adminSetWardActive(db, user, body),
  adminGetLineSettings: (db, user) => adminGetLineSettings(db, user),
  adminUpdateLineSettings: (db, user, body) => adminUpdateLineSettings(db, user, body),
  adminSetLineGroup: (db, user, body) => adminSetLineGroup(db, user, body),
  adminUnlinkLineGroup: (db, user, body) => adminUnlinkLineGroup(db, user, body),
  adminSendLineTest: (db, user, body) => adminSendLineTest(db, user, body),
};

const fail = (message: string): Result => ({ success: false, message });

// ตอบ success:false แทนการโยน error เสมอ (HTTP 200 เหมือน Apps Script)
export async function dispatch(db: Db, body: unknown): Promise<Result> {
  try {
    if (typeof body !== "object" || body === null || Array.isArray(body)) return fail("Invalid request");
    const req = body as Record<string, unknown>;
    const action = typeof req.action === "string" ? req.action : "";

    if (action === "login") return await login(db, req.username, req.password);
    if (!AUTH_ACTIONS.has(action)) return fail("Invalid Action");

    const user = await getSessionUser(db, req.sessionToken);
    if (!user) return fail("Unauthorized");
    if (user.mustChangePassword && !ALLOWED_WHEN_MUST_CHANGE.has(action)) return fail("Password change required");
    const handler = Object.hasOwn(handlers, action) ? handlers[action] : undefined;
    if (!handler) return fail("Invalid Action");
    return await handler(db, user, req);
  } catch (err) {
    if (err instanceof RpcError) return fail(err.message);
    console.error("[rpc] unexpected error:", err instanceof Error ? err.name : typeof err);
    return fail("Internal error");
  }
}
