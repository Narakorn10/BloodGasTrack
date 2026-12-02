import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import { APP_CSP, OCR_ASSET_CSP } from "@/lib/csp";

async function rules() {
  return (await nextConfig.headers?.()) ?? [];
}
const csp = (r: { headers: { key: string; value: string }[] }) => r.headers.find((h) => h.key === "Content-Security-Policy")?.value;

describe("next.config headers: CSP", () => {
  it("ทุกหน้า (ยกเว้น /ocr/) ได้ CSP ของเว็บ — เพราะ CSP ใช้ตามหน้าที่โหลดครั้งแรก ไม่ใช่หน้าที่ client navigation ไปต่อ", async () => {
    const r = (await rules()).find((x) => csp(x) === APP_CSP);
    expect(r).toBeDefined();
    const re = new RegExp(`^${r!.source}$`);
    expect(re.test("/dashboard")).toBe(true);
    expect(re.test("/dashboard/record")).toBe(true);
    expect(re.test("/login")).toBe(true);
    expect(re.test("/ocr/worker.min.js")).toBe(false);
  });

  it("ไฟล์ /ocr/* ได้ CSP ของ Worker (Worker ใช้ CSP ของไฟล์ตัวเอง)", async () => {
    const r = (await rules()).find((x) => csp(x) === OCR_ASSET_CSP);
    expect(r?.source).toBe("/ocr/:path*");
  });

  it("/ocr/* แคชได้สั้น ๆ (ไฟล์ ~5 MB ไม่มี hash ในชื่อ จึงไม่ใช้ immutable เพื่อให้อัปเดตไฟล์ในอนาคตถึงผู้ใช้ภายใน 1 วัน)", async () => {
    const cache = (await rules()).filter((r) => r.source === "/ocr/:path*").flatMap((r) => r.headers).find((h) => h.key === "Cache-Control")?.value ?? "";
    expect(cache).toMatch(/^public, max-age=86400/);
    expect(cache).not.toMatch(/immutable/);
  });
});
