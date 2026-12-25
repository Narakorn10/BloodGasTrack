// ข้อความแจ้งเตือนภาษาไทย (ใช้ทั้งไลน์และ PWA) · ห้ามใส่หมายเหตุหรือข้อความอิสระของผู้ใช้
import { LOW_BELOW } from "@/lib/status";
import type { LineCard } from "../line/client";

export type ItemKey = "reagent" | "wash" | "qc";
export const ITEM_LABEL: Record<ItemKey, string> = { reagent: "Reagent", wash: "Wash", qc: "QC" };
export const ITEMS: readonly ItemKey[] = ["reagent", "wash", "qc"];

export interface Notice {
  title: string;
  body: string;
  /** การ์ดสำหรับ LINE (ถ้ามี ใช้แทนข้อความ) */
  card?: LineCard;
}

const MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

export function thaiDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${+m[1] + 543}` : ymd;
}

const remaining = (days: number) => (days < 0 ? `หมดอายุแล้ว ${-days} วัน` : days === 0 ? "หมดอายุวันนี้" : `หมดอายุอีก ${days} วัน`);

const shortDate = (ymd: string) => thaiDate(ymd).replace(/ \d{4}$/, "");

export interface WardReport {
  ward: string;
  /** % ที่บันทึกล่าสุด ตามลำดับ ITEMS · null ทั้งแถว = ยังไม่เคยบันทึก */
  levels: Record<ItemKey, number | null>;
  todo: string[];
}

export const todoLine = (item: ItemKey, replace: boolean, reasons: string[]) => `→ ${replace ? "เปลี่ยน" : "เตรียม"} ${ITEM_LABEL[item]} (${reasons.join(", ")})`;
export const expiryReason = remaining;
export const MAINTENANCE_LINE = "→ บำรุงรักษา: Deprotein/Conditioning";

const levelLine = (levels: WardReport["levels"]) =>
  ITEMS.every((i) => levels[i] === null)
    ? "เหลือ: ยังไม่มีข้อมูล"
    : `เหลือ: ${ITEMS.map((i) => `${ITEM_LABEL[i]} ${levels[i] === null ? "-" : `${levels[i]}%`}`).join(" · ")}`;
const wardBlock = (r: WardReport) => [levelLine(r.levels), ...r.todo].join("\n");

// มือถือ = หอเดียว
export const dailyNotice = (r: WardReport): Notice => ({ title: `📋 งานวันนี้ — ${r.ward}`, body: wardBlock(r) });
// การ์ด LINE: ข้อความธรรมดาจัดคอลัมน์ไม่ได้ (ฟอนต์กว้างไม่เท่ากัน) จึงใช้ Flex
const text = (value: string, style: Record<string, unknown> = {}) => ({ type: "text", text: value, wrap: true, ...style });
const box = (layout: "vertical" | "horizontal", contents: unknown[], style: Record<string, unknown> = {}) => ({ type: "box", layout, contents, ...style });
const levelColumns = (levels: WardReport["levels"]) =>
  ITEMS.every((i) => levels[i] === null)
    ? text("ยังไม่มีข้อมูล", { size: "sm", color: "#777777" })
    : box("horizontal", ITEMS.map((i) => {
        const pct = levels[i];
        return box("vertical", [
          text(ITEM_LABEL[i], { size: "xs", color: "#777777", align: "center" }),
          text(pct === null ? "-" : `${pct}%`, { size: "xl", weight: "bold", align: "center", color: pct !== null && pct < LOW_BELOW ? "#C62828" : "#222222" }),
        ], { flex: 1 });
      }));
const wardSection = (r: WardReport) =>
  box("vertical", [
    text(r.ward, { weight: "bold", size: "md" }),
    levelColumns(r.levels),
    ...r.todo.map((t) => text(t.replace("→", "•"), { size: "sm" })),
  ], { spacing: "sm" });
const labCard = (title: string, reports: WardReport[]): LineCard => ({
  altText: title,
  contents: {
    type: "bubble",
    size: "mega",
    header: box("vertical", [text(title, { weight: "bold", size: "lg" })], { backgroundColor: "#E8F1FB" }),
    body: box("vertical", reports.flatMap((r, i) => (i ? [{ type: "separator" }, wardSection(r)] : [wardSection(r)])), { spacing: "lg" }),
  },
});

// กลุ่มไลน์ Lab = ทุกหอในข้อความเดียว
export const labDailyNotice = (today: string, reports: WardReport[]): Notice => ({
  title: `📋 งานวันนี้ ${shortDate(today)}`,
  body: reports.map((r) => `\n▪️ ${r.ward}\n${wardBlock(r)}`).join("\n"),
  card: labCard(`📋 งานวันนี้ ${shortDate(today)}`, reports),
});
export const qcNotice = (ward: string, expiry: string, days: number): Notice => ({
  title: `🔴 QC ${remaining(days)} — ${ward}`,
  body: `วันหมดอายุ ${thaiDate(expiry)} กรุณาเตรียมขวดใหม่`,
});
export const labQcNotice = (items: Array<{ ward: string; expiry: string; days: number }>): Notice => ({
  title: "🔴 QC ใกล้หมดอายุ",
  body: [...items.map((i) => `• ${i.ward}: ${remaining(i.days)} (${thaiDate(i.expiry)})`), "กรุณาเตรียมขวดใหม่"].join("\n"),
});

export const asText = (n: Notice) => `${n.title}\n${n.body}`;
export const TEST_MESSAGE = (ward: string) => `✅ ทดสอบการแจ้งเตือนของ ${ward} — ถ้าเห็นข้อความนี้ แปลว่าตั้งค่าสำเร็จ`;
