// ตัวช่วยวัดความเร็ว (งาน 2.3) — ไม่ deploy ไม่ถูก import โดยแอป
// ใช้: BGT_TOKEN=<sessionToken ของผู้ใช้ทดสอบ ไม่ใช่ช่าง> node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON frontend/scripts/measure-latency.ts --url <URL ของ preview> --ward <ชื่อหอ> [-n 20]
// token รับจาก environment เท่านั้น (ไม่รับทาง argv กันค้างใน history) · พิมพ์แค่ p50/p95/max (ms) กับจำนวนที่ล้ม ไม่พิมพ์ token หรือข้อมูลที่ได้
// ทำงานกับ preview/ระบบทดสอบเท่านั้น: ผู้รันเป็นคนเลือก URL และเป็นเจ้าของ token
import { pathToFileURL } from "node:url";

export interface Args { url: string; ward: string; n: number; token: string }

export function parseArgs(argv: string[], env: Record<string, string | undefined>): Args {
  if (argv.includes("--token")) throw new Error("ห้ามส่ง --token ทาง argv: ตั้ง environment BGT_TOKEN แทน");
  const get = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const url = get("--url");
  const ward = get("--ward");
  const token = env.BGT_TOKEN;
  if (!url) throw new Error("ต้องระบุ --url <URL ของ preview>");
  if (!ward) throw new Error("ต้องระบุ --ward <ชื่อหอ>");
  if (!token) throw new Error("ต้องตั้ง environment BGT_TOKEN (sessionToken ของผู้ใช้ทดสอบ)");
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error("--url ไม่ใช่ URL ที่ถูกต้อง"); }
  const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) throw new Error("--url ต้องเป็น https (http ใช้ได้เฉพาะ localhost)");
  const raw = get("-n");
  const n = raw === undefined ? 20 : Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 200) throw new Error("-n ต้องเป็นจำนวนเต็ม 1–200");
  return { url, ward, n, token };
}

// nearest-rank บนข้อมูลที่เรียงแล้ว
export function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

export function summarize(ms: number[]): { n: number; p50: number; p95: number; max: number } {
  if (ms.length === 0) throw new Error("ไม่มีตัวอย่างให้สรุป");
  const sorted = [...ms].sort((a, b) => a - b);
  return { n: sorted.length, p50: percentile(sorted, 50), p95: percentile(sorted, 95), max: sorted[sorted.length - 1] };
}

export async function measure(a: Args, fetchFn: typeof fetch = fetch, now: () => number = () => performance.now()): Promise<{ times: number[]; failures: number }> {
  const endpoint = `${a.url.replace(/\/+$/, "")}/api/rpc`;
  const times: number[] = [];
  let failures = 0;
  for (let i = 0; i < a.n; i++) {
    const start = now();
    try {
      const res = await fetchFn(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "getWardDataBatch", ward: a.ward, sessionToken: a.token }),
      });
      const body = (await res.json()) as { success?: unknown };
      if (!res.ok || body.success !== true) failures++;
    } catch {
      failures++;
    }
    times.push(Math.round(now() - start));
  }
  return { times, failures };
}

export function renderSummary(s: { n: number; p50: number; p95: number; max: number }, failures: number): string {
  return `getWardDataBatch ${s.n} ครั้ง: p50 ${s.p50} ms · p95 ${s.p95} ms · max ${s.max} ms · ล้มเหลว ${failures} ครั้ง${failures > 0 ? " (ตัวเลขนี้ใช้เทียบไม่ได้ ตรวจ URL/token/หอก่อน)" : ""}`;
}

async function main(): Promise<number> {
  try {
    const args = parseArgs(process.argv.slice(2), process.env);
    const { times, failures } = await measure(args);
    console.log(renderSummary(summarize(times), failures));
    return failures > 0 ? 1 : 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : "ผิดพลาด");
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
