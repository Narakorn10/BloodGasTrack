// ตรวจหลัง build: bundle ปกติต้องไม่มีโค้ด/ข้อมูลโหมด mock (ตัวบ่งชี้ "mock-session" และข้อความ "(Mock)")
// ข้ามเมื่อ build โหมด mock ตั้งใจ (NEXT_PUBLIC_MOCK=1)
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const MARKERS = ["mock-session", "(Mock)"];

export function findLeaks(dir, markers = MARKERS) {
  const leaks = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(js|mjs|cjs|html|json|txt|rsc)$/.test(name)) {
        const text = readFileSync(p, "utf8");
        for (const m of markers) if (text.includes(m)) leaks.push(`${p} มี "${m}"`);
      }
    }
  };
  if (existsSync(dir)) walk(dir);
  return leaks;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.env.NEXT_PUBLIC_MOCK === "1") {
    console.log("check-no-mock-bundle: ข้าม (build โหมด mock)");
  } else {
    const leaks = [".next/static", ".next/server"].flatMap((d) => findLeaks(d));
    if (leaks.length > 0) {
      console.error(`check-no-mock-bundle: พบโค้ด mock ใน bundle ปกติ\n${leaks.join("\n")}`);
      process.exit(1);
    }
    console.log("check-no-mock-bundle: ไม่พบโค้ด mock ใน bundle");
  }
}
