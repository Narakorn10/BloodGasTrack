// ตำแหน่งช่องบนรูปที่แปลงให้ตรงแล้ว (1000×750) เป็นสัดส่วน 0–1 ของรูป
// หมายเหตุ: ค่าตัวเลขด้านล่างเล็งจากรูปตัวอย่าง 3 รูป (ดูเฉพาะตำแหน่ง — ตัวเลขชิดขวาของแต่ละคอลัมน์) ยังไม่ใช่ผลวัดความแม่น — งาน O4 ปรับจากรูปทดสอบ 30 รูป
export const CELL_KEYS = [
  "washPct", "reagentPct", "qcPct", "wastePct",
  "washDate", "reagentDate", "qcDate",
  "washTime", "reagentTime", "qcTime",
] as const;
export type CellKey = (typeof CELL_KEYS)[number];

export interface CellBox { x: number; y: number; w: number; h: number }

const COLS = { wash: { x: 0.135, w: 0.1 }, reagent: { x: 0.3, w: 0.12 }, qc: { x: 0.44, w: 0.115 }, waste: { x: 0.6, w: 0.09 } } as const;
const ROWS = { pct: { y: 0.32, h: 0.04 }, date: { y: 0.363, h: 0.04 }, time: { y: 0.41, h: 0.04 } } as const;

const box = (col: keyof typeof COLS, row: keyof typeof ROWS): CellBox => ({ ...COLS[col], ...ROWS[row] });

export const OCR_LAYOUT: { width: 1000; height: 750; cells: Record<CellKey, CellBox> } = {
  width: 1000,
  height: 750,
  cells: {
    washPct: box("wash", "pct"), reagentPct: box("reagent", "pct"), qcPct: box("qc", "pct"), wastePct: box("waste", "pct"),
    washDate: box("wash", "date"), reagentDate: box("reagent", "date"), qcDate: box("qc", "date"),
    washTime: box("wash", "time"), reagentTime: box("reagent", "time"), qcTime: box("qc", "time"),
  },
};

/** แถบสถานะที่ใช้เป็นภาพประกอบให้คนตรวจ (หัวคอลัมน์ + 3 แถวของค่า) — ครอปเท่านี้เท่านั้น ส่วนอื่นของจอห้ามเก็บ/แสดง */
export const STRIP_BOX: CellBox = { x: 0.05, y: 0.27, w: 0.68, h: 0.2 };
