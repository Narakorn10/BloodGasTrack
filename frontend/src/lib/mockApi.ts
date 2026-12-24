// โหมดจำลอง (mock) สำหรับตอนพัฒนาเท่านั้น: เปิดด้วย NEXT_PUBLIC_MOCK=1 ห้ามเปิดใน Vercel
import { MOCK_DATA } from "./mockData";
import { AuditChange, AuditLogEntry, BloodGasRecord, LogEventType } from "./types";

import type { ApiResponse } from "./api";

type Payload = Record<string, unknown>;

export function mockPost(action: string, payload: Payload): ApiResponse {

    
    if (action === 'saveRecord' && payload.data) {
      const submitted = payload.data as Partial<BloodGasRecord> & {
        ward: string;
        reagentPackChanged?: boolean;
        washPackChanged?: boolean;
        qcPackChanged?: boolean;
      };
      const previous = MOCK_DATA.records[submitted.ward];
      const timestamp = new Date().toISOString();
      const newRec: BloodGasRecord = {
        ...previous,
        ...submitted,
        timestamp,
        ward: submitted.ward,
        worker: submitted.worker || previous?.worker || "ผู้ใช้งาน (Mock)",
        reagentChangedAt: submitted.reagentPackChanged ? timestamp : previous?.reagentChangedAt,
        washChangedAt: submitted.washPackChanged ? timestamp : previous?.washChangedAt,
        qcChangedAt: submitted.qcPackChanged ? timestamp : previous?.qcChangedAt,
        comment: submitted.comment?.trim() || "",
      } as BloodGasRecord;
      const trackedFields: Array<keyof BloodGasRecord> = [
        "reagent", "reagentLot", "reagentExpiry", "reagentChangedAt",
        "wash", "washLot", "washExpiry", "washChangedAt",
        "qc", "qcLot", "qcExpiry", "qcChangedAt",
        "deprotein", "condition", "waste",
      ];
      if (submitted.serviceVisit) {
        trackedFields.push("serviceVisit", "serviceCompany", "serviceTechnician", "serviceWork", "servicePmPerformed");
      }
      const changes: AuditChange[] = trackedFields
        .filter((field) => String(previous?.[field] ?? "") !== String(newRec[field] ?? ""))
        .map((field) => ({ field, before: previous?.[field] ?? "", after: newRec[field] ?? "" }));
      if (newRec.comment) changes.push({ field: "comment", before: "", after: newRec.comment });

      const eventTypes: LogEventType[] = [];
      if (submitted.reagentPackChanged || submitted.washPackChanged || submitted.qcPackChanged) {
        eventTypes.push("pack_change");
      }
      if (changes.some((change) => /^(reagent|wash|qc)/.test(change.field) && !change.field.endsWith("ChangedAt"))) {
        eventTypes.push("status_update");
      }
      if (submitted.deprotein || submitted.condition) eventTypes.push("maintenance");
      if (submitted.serviceVisit) eventTypes.push("service_visit");
      if (submitted.waste === "ทิ้ง Waste") eventTypes.push("waste");
      if (newRec.comment) eventTypes.push("comment");
      if (eventTypes.length === 0) eventTypes.push("status_update");

      const logEntry: AuditLogEntry = {
        ...newRec,
        id: `mock-${Date.now()}`,
        actor: { username: "mock-user", name: newRec.worker },
        eventTypes,
        changes,
        isLegacy: false,
        schemaVersion: 2,
      };
      MOCK_DATA.records[submitted.ward] = newRec;
      MOCK_DATA.logs.unshift(logEntry);
      return MOCK_DATA.saveRecord;
    }

    if (action === 'saveServiceReport' && payload.data) {
      const submitted = payload.data as Partial<BloodGasRecord> & { ward: string; serviceWork?: string };
      if (!submitted.serviceWork?.trim()) return { success: false, message: "โปรดระบุงานที่ดำเนินการ" };
      const timestamp = new Date().toISOString();
      const logEntry: AuditLogEntry = {
        timestamp,
        ward: submitted.ward,
        worker: "ช่างบริษัท (Mock)",
        reagent: 0,
        reagentExpiry: "",
        reagentLot: "",
        wash: 0,
        washExpiry: "",
        washLot: "",
        qc: 0,
        qcExpiry: "",
        qcLot: "",
        comment: submitted.comment?.trim() || "",
        deprotein: false,
        condition: false,
        waste: "ไม่ได้ทิ้ง Waste",
        serviceVisit: true,
        serviceCompany: "บริษัทตัวอย่าง (Mock)",
        serviceTechnician: "ช่างทดสอบ (Mock)",
        serviceWork: submitted.serviceWork.trim(),
        servicePmPerformed: Boolean(submitted.servicePmPerformed),
        serviceReagentChanged: Boolean(submitted.serviceReagentChanged),
        serviceWashChanged: Boolean(submitted.serviceWashChanged),
        serviceQcChanged: Boolean(submitted.serviceQcChanged),
        id: `mock-service-${Date.now()}`,
        actor: { username: "mock-technician", name: "ช่างทดสอบ (Mock)" },
        eventTypes: submitted.comment?.trim() ? ["service_visit", "comment"] : ["service_visit"],
        changes: [],
        isLegacy: false,
        schemaVersion: 2,
      };
      MOCK_DATA.logs.unshift(logEntry);
      return { success: true, message: "บันทึกรายงานงานช่างสำเร็จ (Mock Mode)" };
    }

    if (action === 'login' && String(payload.username || "").toLowerCase() === "technician") {
      return {
        success: true,
        user: {
          username: "technician",
          fullName: "ช่างทดสอบ (Mock)",
          role: "technician",
          ward: "หอทดสอบ A",
          company: "บริษัทตัวอย่าง (Mock)",
        },
        sessionToken: "mock-technician-session",
      };
    }
    if (action === 'login') return { ...MOCK_DATA.login, sessionToken: "mock-session" };
    if (action === 'getWards') return MOCK_DATA.getWards;
    if (action === 'getWardDataBatch') {
      const ward = String(payload.ward || "");
      return { success: true, record: MOCK_DATA.records[ward] || null, logs: MOCK_DATA.logs.filter((l) => l.ward === ward).slice(0, 20), wards: MOCK_DATA.getWards.wards };
    }
    if (action === 'getLastRecord') {
      const ward = String(payload.ward || "");
      return { success: true, record: MOCK_DATA.records[ward] || null };
    }
    if (action === 'getLogs') {
      const ward = String(payload.ward || "");
      const query = String(payload.query || "").trim().toLowerCase();
      const eventTypes = Array.isArray(payload.eventTypes) ? payload.eventTypes.map(String) : [];
      const dateFrom = payload.dateFrom ? new Date(`${payload.dateFrom}T00:00:00`).getTime() : null;
      const dateTo = payload.dateTo ? new Date(`${payload.dateTo}T23:59:59.999`).getTime() : null;
      const onlyWithComment = payload.onlyWithComment === true;
      const filteredLogs = MOCK_DATA.logs.filter((log) => {
        const timestamp = new Date(log.timestamp).getTime();
        if (ward && log.ward !== ward) return false;
        if (dateFrom && timestamp < dateFrom) return false;
        if (dateTo && timestamp > dateTo) return false;
        if (eventTypes.length > 0 && !eventTypes.some((type) => log.eventTypes.includes(type as LogEventType))) {
          return false;
        }
        if (onlyWithComment && !log.comment.trim()) return false;
        if (query) {
          const searchable = [
            log.worker,
            log.actor.name,
            log.actor.username,
            log.reagentLot,
            log.washLot,
            log.qcLot,
            log.comment,
          ].join(" ").toLowerCase();
          if (!searchable.includes(query)) return false;
        }
        return true;
      });
      const offset = Math.max(0, Number(payload.cursor) || 0);
      const limit = Math.min(50, Math.max(1, Number(payload.limit) || 20));
      const nextOffset = offset + limit;
      return {
        success: true,
        logs: filteredLogs.slice(offset, nextOffset),
        nextCursor: nextOffset < filteredLogs.length ? String(nextOffset) : null,
        hasMore: nextOffset < filteredLogs.length,
      };
    }
    

    // หน้าตั้งค่าของแอดมิน (อ่านอย่างเดียว) — ชื่อสมมติทั้งหมด ใช้ตอน dev และถ่ายภาพสอนใช้งาน
    if (action === 'adminListUsers') {
      const user = (id: number, username: string, fullName: string, role: string, wards: string[]) =>
        ({ id, username, fullName, role, ward: wards[0] ?? "", wards, company: "", active: true, passwordStatus: "ok", lastLoginAt: null });
      return { success: true, users: [user(1, "admin", "ผู้ดูแลทดสอบ", "admin", []), user(2, "nurse.a", "พยาบาลทดสอบ หนึ่ง", "user", ["หอทดสอบ A"])] };
    }
    if (action === 'getMaintenanceWeek') {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;
      return { success: true, today, days: [{ date: today, weekday, wards: [{ ward: "หอทดสอบ A", status: "due" }, { ward: "หอทดสอบ B", status: "done" }] }] };
    }
    if (action === 'adminListMaintenanceSchedule') {
      return { success: true, wards: [{ id: 1, name: "หอทดสอบ A", weekdays: [1, 4] }, { id: 2, name: "หอทดสอบ B", weekdays: [2] }, { id: 3, name: "หอทดสอบ C", weekdays: [] }] };
    }
    if (action === 'getExpiryWarnDays') {
      return { success: true, days: { reagent: 7, wash: 7, qc: 7 }, updatedBy: "", updatedAt: "" };
    }
    if (action === 'getPushState') {
      return { success: true, publicKey: "", wards: [] };
    }
    if (action === 'adminListWards') {
      return { success: true, wards: ["หอทดสอบ A", "หอทดสอบ B", "หอทดสอบ C"].map((name, i) => ({ id: i + 1, name, active: true, wardUserCount: 1, technicianCount: 0, lastRecordAt: null })) };
    }

  return { success: false, message: "No Mock Data for: " + action };
}
