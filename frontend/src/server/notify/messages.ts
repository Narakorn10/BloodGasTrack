// ข้อความแจ้งเตือนภาษาไทย (ใช้ทั้งไลน์และ PWA) · ห้ามใส่หมายเหตุหรือข้อความอิสระของผู้ใช้
export type ItemKey = "reagent" | "wash" | "qc";
export const ITEM_LABEL: Record<ItemKey, string> = { reagent: "Reagent", wash: "Wash", qc: "QC" };
export const ITEMS: readonly ItemKey[] = ["reagent", "wash", "qc"];

export interface Notice {
  title: string;
  body: string;
}

const MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

export function thaiDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${+m[1] + 543}` : ymd;
}

const remaining = (days: number) => (days < 0 ? `หมดอายุแล้ว ${-days} วัน` : days === 0 ? "หมดอายุวันนี้" : `หมดอายุอีก ${days} วัน`);

export const expiryLine = (item: ItemKey, expiry: string, days: number) => `• ${ITEM_LABEL[item]} ${remaining(days)} (${thaiDate(expiry)})`;
export const lowLine = (item: ItemKey, pct: number) => `• ${ITEM_LABEL[item]} เหลือ ${pct}%`;

export const summaryNotice = (ward: string, lines: string[]): Notice => ({ title: `⚠️ สรุปน้ำยา — ${ward}`, body: lines.join("\n") });
export const qcNotice = (ward: string, expiry: string, days: number): Notice => ({
  title: `🔴 QC ${remaining(days)} — ${ward}`,
  body: `วันหมดอายุ ${thaiDate(expiry)} กรุณาเตรียมขวดใหม่`,
});
export const maintenanceNotice = (ward: string): Notice => ({
  title: `🔧 วันนี้มีนัดบำรุงรักษา — ${ward}`,
  body: "กรุณาทำ Deprotein / Conditioning แล้วบันทึกในระบบ",
});

// ข้อความรวมทุกหอสำหรับกลุ่มไลน์ Lab
export const labSummaryNotice = (sections: Array<{ ward: string; lines: string[] }>): Notice => ({
  title: "⚠️ สรุปน้ำยา",
  body: sections.map((s) => `${s.ward}\n${s.lines.join("\n")}`).join("\n"),
});
export const labQcNotice = (items: Array<{ ward: string; expiry: string; days: number }>): Notice => ({
  title: "🔴 QC ใกล้หมดอายุ",
  body: [...items.map((i) => `• ${i.ward}: ${remaining(i.days)} (${thaiDate(i.expiry)})`), "กรุณาเตรียมขวดใหม่"].join("\n"),
});
export const labMaintenanceNotice = (wards: string[]): Notice => ({
  title: "🔧 วันนี้มีนัดบำรุงรักษา",
  body: [...wards.map((w) => `• ${w}`), "กรุณาทำ Deprotein / Conditioning แล้วบันทึกในระบบ"].join("\n"),
});

export const asText = (n: Notice) => `${n.title}\n${n.body}`;
export const TEST_MESSAGE = (ward: string) => `✅ ทดสอบการแจ้งเตือนของ ${ward} — ถ้าเห็นข้อความนี้ แปลว่าตั้งค่าสำเร็จ`;
