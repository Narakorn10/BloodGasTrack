// แสดงวันเวลาตามเวลาไทยเสมอ (ไม่ขึ้นกับเขตเวลาของเครื่อง)
const dateFmt = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});

/** "2027-01-31" → "31 ม.ค. 2570" */
export function formatDay(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day || "—";
  return dateFmt.format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)));
}

/** ISO → "30 พ.ย. 2569 10:00" */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso || "—" : dateTimeFmt.format(d);
}

/** วันที่ตามเวลาไทย (yyyy-mm-dd) */
export function bangkokDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** ค่าที่เป็นวันที่ yyyy-mm-dd แสดงเป็นวันที่ไทย อย่างอื่นแสดงตามเดิม */
export function prettyValue(v: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDay(v) : v;
}
