// คำบรรยายของ "สอนใช้งาน" — ภาพและตำแหน่งจุดชี้สร้างโดย scripts/make-tour.mts (id ต้องตรงกัน)
import { DEFAULT_WARN_DAYS, type ExpiryWarnDays } from "@/lib/expiryWarn";
import { LOW_BELOW, REPLACE_BELOW } from "@/lib/status";
import shots from "./tourShots.json";

export type ShotId = keyof typeof shots;
export interface Lesson {
  id: string;
  title: string;
  adminOnly?: boolean;
  steps: { shot: ShotId; text: string }[];
}

export const buildLessons = (days: ExpiryWarnDays): Lesson[] => [
  {
    id: "overview",
    title: "ดูภาพรวมและป้ายสถานะ",
    steps: [
      { shot: "overview-ward", text: "ดูแลหลายหอ ให้เลือกหอก่อน" },
      { shot: "overview-card", text: "การ์ดบอก % ที่เหลือ วันหมดอายุ และ Lot" },
      { shot: "overview-badge", text: `ใกล้หมด = ต่ำกว่า ${LOW_BELOW}% · ต้องเปลี่ยน = ต่ำกว่า ${REPLACE_BELOW}% หรือใกล้หมดอายุ (Reagent ${days.reagent} · Wash ${days.wash} · QC ${days.qc} วัน)` },
      { shot: "overview-new", text: "จะบันทึกใหม่ กด “บันทึกสถานะใหม่”" },
    ],
  },
  {
    id: "record",
    title: "บันทึกประจำเวร",
    steps: [
      { shot: "record-tab", text: "ไปแท็บ “บันทึก”" },
      { shot: "record-percent", text: "พิมพ์ % ตามจอเครื่อง ช่องจางคือค่าเดิม" },
      { shot: "record-extra", text: "มีเปลี่ยนแพ็ก บำรุงรักษา หรือหมายเหตุ เปิด “รายการอื่น ๆ”" },
      { shot: "record-review", text: "กด “ตรวจและบันทึก”" },
      { shot: "record-confirm", text: "อ่านทวน แล้วกด “ยืนยันบันทึก”" },
    ],
  },
  {
    id: "photo",
    title: "บันทึกด้วยการถ่ายรูป",
    steps: [
      { shot: "photo-start", text: "กด “ถ่ายรูปหน้าจอ”" },
      { shot: "photo-aim", text: "ให้เห็นขอบจอครบ 4 มุมพอดีกรอบ แล้วกด “ถ่าย”" },
      { shot: "photo-corners", text: "ลากมุมให้ตรงจอ แล้วกด “ใช้กรอบนี้”" },
      { shot: "photo-values", text: "เทียบกับจอเครื่องทุกช่อง ผิดหรืออ่านไม่ได้ให้พิมพ์แก้" },
      { shot: "photo-tick", text: "ติ๊ก “ตรวจแล้ว” ให้ครบ จึงยืนยันได้" },
    ],
  },
  {
    id: "history",
    title: "ดูประวัติและส่งออก",
    steps: [
      { shot: "history-tab", text: "ไปแท็บ “ประวัติ”" },
      { shot: "history-filter", text: "เปิด “ตัวกรอง” เลือกประเภทหรือคำค้น แล้วกด “ใช้ตัวกรอง”" },
      { shot: "history-detail", text: "กด “ดูรายละเอียด” ของรายการ" },
      { shot: "history-dialog", text: "เห็นค่าตอนบันทึกและสิ่งที่เปลี่ยน" },
      { shot: "history-export", text: "ต้องการไฟล์ กด “ส่งออกประวัติ (CSV)”" },
      { shot: "history-export-dialog", text: "ตรวจหอและตัวกรอง แล้วกด “ส่งออก”" },
    ],
  },
  {
    id: "admin",
    title: "แอดมิน: ผู้ใช้ หอ รหัสผ่าน",
    adminOnly: true,
    steps: [
      { shot: "admin-gear", text: "กดปุ่มตั้งค่า (รูปเฟือง)" },
      { shot: "admin-menu", text: "เลือก “จัดการผู้ใช้”" },
      { shot: "admin-add-user", text: "เพิ่มคนใหม่ กด “เพิ่มผู้ใช้”" },
      { shot: "admin-reset", text: "ลืมรหัส กด “รีเซ็ตรหัส” จะได้รหัสชั่วคราว แสดงครั้งเดียว" },
      { shot: "admin-add-ward", text: "ที่ “จัดการหอ” พิมพ์ชื่อ แล้วกด “เพิ่มหอ”" },
      { shot: "admin-password", text: "เปลี่ยนรหัสของตัวเองที่ “บัญชีของฉัน”" },
    ],
  },
];

export const LESSONS = buildLessons(DEFAULT_WARN_DAYS);
