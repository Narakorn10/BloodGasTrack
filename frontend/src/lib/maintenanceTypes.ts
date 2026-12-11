/** done = มีบันทึก Deprotein/Conditioning ในวันนัด · due = นัดวันนี้ยังไม่ทำ · missed = เลยวันแล้วไม่ได้ทำ · upcoming = ยังไม่ถึงวัน */
export type MaintenanceStatus = "done" | "due" | "missed" | "upcoming";

export interface MaintenanceDay {
  date: string; // YYYY-MM-DD ตามเวลาไทย
  weekday: number; // 1 = จันทร์ … 7 = อาทิตย์
  wards: { ward: string; status: MaintenanceStatus }[];
}

export interface WardSchedule {
  id: number;
  name: string;
  weekdays: number[];
}

export const WEEKDAY_NAMES = ["จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์", "อาทิตย์"];
export const WEEKDAY_SHORT = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"];
