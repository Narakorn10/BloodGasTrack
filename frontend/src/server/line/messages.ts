// ข้อความแจ้งเตือนภาษาไทย · ห้ามใส่หมายเหตุ (comment) หรือข้อความอิสระของผู้ใช้ เพราะอาจมีข้อมูลที่ไม่ควรออกนอกระบบ
export type ItemKey = "reagent" | "wash" | "qc";
export const ITEM_LABEL: Record<ItemKey, string> = { reagent: "Reagent", wash: "Wash", qc: "QC" };
export const ITEMS: readonly ItemKey[] = ["reagent", "wash", "qc"];

const MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

// 2026-12-20 → 20 ธ.ค. 2569 (วันที่ปฏิทินล้วน ไม่แปลงเขตเวลา)
export function thaiDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return `${+m[3]} ${MONTHS[+m[2] - 1]} ${+m[1] + 543}`;
}

export function thaiDateTime(iso: string): string {
  const t = new Date(iso);
  if (isNaN(t.getTime())) return "";
  const bkk = new Date(t.getTime() + 7 * 3_600_000);
  const hh = String(bkk.getUTCHours()).padStart(2, "0");
  const mm = String(bkk.getUTCMinutes()).padStart(2, "0");
  return `${thaiDate(bkk.toISOString().slice(0, 10))} ${hh}:${mm} น.`;
}

export function expiryMessage(ward: string, lines: Array<{ item: ItemKey; expiry: string; daysLeft: number }>): string {
  const body = lines.map(({ item, expiry, daysLeft }) => {
    const when = daysLeft < 0 ? `หมดอายุแล้ว ${-daysLeft} วัน` : daysLeft === 0 ? "หมดอายุวันนี้" : `เหลืออีก ${daysLeft} วัน`;
    return `• ${ITEM_LABEL[item]}: ${thaiDate(expiry)} (${when})`;
  });
  return `⚠️ น้ำยาใกล้หมดอายุ — ${ward}\n${body.join("\n")}`;
}

export function lowMessage(ward: string, item: ItemKey, pct: number, threshold: number): string {
  return `📉 ${ITEM_LABEL[item]} เหลือ ${pct}% (ต่ำกว่าเกณฑ์ ${threshold}%) — ${ward}`;
}

export function recordMessage(p: { ward: string; who: string; at: string; values: Partial<Record<ItemKey, number | null>>; changed: string[] }): string {
  const vals = ITEMS.map((k) => `${ITEM_LABEL[k]} ${p.values[k] === null || p.values[k] === undefined ? "-" : `${p.values[k]}%`}`).join(" · ");
  const head = `📝 มีการบันทึกใหม่ — ${p.ward}`;
  const who = p.who ? `โดย ${p.who} ` : "";
  return `${head}\n${who}${thaiDateTime(p.at)}\n${vals}${p.changed.length ? `\nเปลี่ยน: ${p.changed.join(", ")}` : ""}`;
}

export const TEST_MESSAGE = (ward: string) => `✅ ทดสอบการแจ้งเตือนของ ${ward} — ถ้าเห็นข้อความนี้ แปลว่าตั้งค่าสำเร็จ`;
