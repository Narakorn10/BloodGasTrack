export interface ExpiryWarnDays {
  reagent: number;
  wash: number;
  qc: number;
}

/** ค่าเมื่อยังไม่เคยตั้ง หรือโหลดค่าไม่ได้ (ผู้ดูแลปรับได้ที่เมนูตั้งค่า) */
export const DEFAULT_WARN_DAYS: ExpiryWarnDays = { reagent: 7, wash: 7, qc: 7 };
export const WARN_DAYS_MIN = 1;
export const WARN_DAYS_MAX = 90;

export const isWarnDay = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= WARN_DAYS_MIN && (v as number) <= WARN_DAYS_MAX;
