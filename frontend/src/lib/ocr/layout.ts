// ตำแหน่งช่องบนรูปที่แปลงให้ตรงแล้ว (1000×750) เป็นสัดส่วน 0–1 ของรูป
// หมายเหตุ: ค่าตัวเลขด้านล่างเป็นค่าตั้งต้นชั่วคราว (ยังไม่เคยวัดกับรูปจริง) — งาน O4 ปรับจากรูปทดสอบ
export const CELL_KEYS = [
  "washPct", "reagentPct", "qcPct", "wastePct",
  "washDate", "reagentDate", "qcDate",
  "washTime", "reagentTime", "qcTime",
] as const;
export type CellKey = (typeof CELL_KEYS)[number];

export interface CellBox { x: number; y: number; w: number; h: number }

const COLS = { wash: 0.06, reagent: 0.28, qc: 0.5, waste: 0.72 } as const;
const COL_W = 0.2;
const ROWS = { pct: { y: 0.58, h: 0.09 }, date: { y: 0.69, h: 0.07 }, time: { y: 0.78, h: 0.07 } } as const;

const box = (col: keyof typeof COLS, row: keyof typeof ROWS): CellBox => ({ x: COLS[col], w: COL_W, ...ROWS[row] });

export const OCR_LAYOUT: { width: 1000; height: 750; cells: Record<CellKey, CellBox> } = {
  width: 1000,
  height: 750,
  cells: {
    washPct: box("wash", "pct"), reagentPct: box("reagent", "pct"), qcPct: box("qc", "pct"), wastePct: box("waste", "pct"),
    washDate: box("wash", "date"), reagentDate: box("reagent", "date"), qcDate: box("qc", "date"),
    washTime: box("wash", "time"), reagentTime: box("reagent", "time"), qcTime: box("qc", "time"),
  },
};
