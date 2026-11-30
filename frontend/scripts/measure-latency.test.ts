import { describe, expect, it } from "vitest";
import { measure, parseArgs, percentile, renderSummary, summarize } from "./measure-latency";
import { poolConfig } from "../src/server/db";

describe("percentile / summarize (nearest-rank)", () => {
  it("ค่าที่รู้คำตอบ: 1..20 ms -> p50=10, p95=19, max=20", () => {
    const ms = Array.from({ length: 20 }, (_, i) => i + 1).reverse();
    expect(summarize(ms)).toEqual({ n: 20, p50: 10, p95: 19, max: 20 });
  });
  it("ตัวอย่างเดียว / ไม่มีตัวอย่าง", () => {
    expect(summarize([7])).toEqual({ n: 1, p50: 7, p95: 7, max: 7 });
    expect(() => summarize([])).toThrow();
    expect(percentile([1, 2, 3], 100)).toBe(3);
  });
});

describe("parseArgs: token รับจาก env เท่านั้น", () => {
  const env = { BGT_TOKEN: "tok-สมมติ" };
  it("อ่าน --url --ward -n และ token จาก env", () => {
    expect(parseArgs(["--url", "https://preview.example.test", "--ward", "WardA", "-n", "5"], env)).toEqual({ url: "https://preview.example.test", ward: "WardA", n: 5, token: "tok-สมมติ" });
    expect(parseArgs(["--url", "http://localhost:3000", "--ward", "W"], env).n).toBe(20);
  });
  it("--token ใน argv ถูกปฏิเสธ (จะค้างใน history) และข้อความไม่มีค่าที่ส่งมา", () => {
    expect(() => parseArgs(["--url", "https://x.test", "--ward", "W", "--token", "SECRET-VALUE"], env)).toThrow(/BGT_TOKEN/);
    try { parseArgs(["--url", "https://x.test", "--ward", "W", "--token", "SECRET-VALUE"], env); } catch (e) { expect(String(e)).not.toContain("SECRET-VALUE"); }
  });
  it("ขาด url/ward/token, url ไม่ใช่ https (ยกเว้น localhost), n ไม่ใช่จำนวนเต็ม 1-200 -> error", () => {
    expect(() => parseArgs(["--ward", "W"], env)).toThrow(/--url/);
    expect(() => parseArgs(["--url", "https://x.test"], env)).toThrow(/--ward/);
    expect(() => parseArgs(["--url", "https://x.test", "--ward", "W"], {})).toThrow(/BGT_TOKEN/);
    expect(() => parseArgs(["--url", "http://x.test", "--ward", "W"], env)).toThrow(/https/);
    for (const n of ["0", "201", "x", "1.5"]) expect(() => parseArgs(["--url", "https://x.test", "--ward", "W", "-n", n], env)).toThrow(/-n/);
  });
});

describe("measure: เรียก getWardDataBatch N ครั้งที่ /api/rpc", () => {
  it("ส่ง action/ward/sessionToken ถูกต้อง นับเวลาแต่ละครั้ง และนับครั้งที่ล้ม", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    let t = 0;
    const fetchFn = (async (url: string, init: { body: string }) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return { ok: true, json: async () => ({ success: calls.length !== 2, record: { secret: "ห้ามพิมพ์" } }) };
    }) as unknown as typeof fetch;
    const now = () => (t += 10);
    const r = await measure({ url: "https://x.test/", ward: "WardA", n: 3, token: "T" }, fetchFn, now);
    expect(calls.map((c) => c.url)).toEqual(Array(3).fill("https://x.test/api/rpc"));
    expect(calls[0].body).toEqual({ action: "getWardDataBatch", ward: "WardA", sessionToken: "T" });
    expect(r.times).toEqual([10, 10, 10]);
    expect(r.failures).toBe(1);
  });
  it("ผลที่พิมพ์มีแค่ p50/p95/max และจำนวน ไม่มี token หรือข้อมูลที่ได้", () => {
    const text = renderSummary({ n: 3, p50: 10, p95: 12, max: 12 }, 1);
    expect(text).toMatch(/p50 10 ms/);
    expect(text).toMatch(/p95 12 ms/);
    expect(text).toMatch(/max 12 ms/);
    expect(text).not.toMatch(/tok-สมมติ|SECRET|ห้ามพิมพ์/);
  });
});

describe("ตั้งค่า pool สำหรับ serverless (งาน 2.3)", () => {
  it("max 1 ต่อ function instance, ปิด connection ที่ว่างหลัง 10 วินาที", () => {
    expect(poolConfig("postgres://u@h/db")).toMatchObject({ max: 1, idleTimeoutMillis: 10_000, connectionString: "postgres://u@h/db" });
  });
});
