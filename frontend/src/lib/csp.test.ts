import { describe, expect, it } from "vitest";
import { APP_CSP, OCR_ASSET_CSP } from "./csp";

const directives = (csp: string) => new Map(csp.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values] as const));

describe("CSP กันรูปรั่ว", () => {
  it("หน้าเว็บ: ต่อได้เฉพาะเว็บตัวเอง, worker ต้องมาจากเว็บตัวเอง (ไม่ต้องใช้ blob:)", () => {
    const d = directives(APP_CSP);
    expect(d.get("connect-src")).toEqual(["'self'"]);
    expect(d.get("worker-src")).toEqual(["'self'"]);
  });

  it("หน้าเว็บ: script-src มี wasm-unsafe-eval (ไม่งั้น WASM ของ OCR เงียบหาย) และมี unsafe-inline เพราะ Next ฝังสคริปต์เริ่มต้นหน้า", () => {
    const scripts = directives(APP_CSP).get("script-src") ?? [];
    expect(scripts).toContain("'self'");
    expect(scripts).toContain("'wasm-unsafe-eval'");
    expect(scripts).toContain("'unsafe-inline'");
    expect(scripts).not.toContain("'unsafe-eval'");
  });

  it("หน้าเว็บ: ปิดช่องส่งรูปทางรูปภาพ/ฟอร์ม (ไม่อนุญาตโดเมนอื่น)", () => {
    const d = directives(APP_CSP);
    expect(d.get("img-src")).toEqual(["'self'", "data:"]);
    expect(d.get("form-action")).toEqual(["'self'"]);
  });

  it("ไฟล์ใน /ocr/: Worker ใช้ CSP จากคำตอบของไฟล์ตัวเอง ไม่ใช่ของหน้า จึงต้องมีของตัวเองด้วย (connect-src 'self' + wasm)", () => {
    const d = directives(OCR_ASSET_CSP);
    expect(d.get("connect-src")).toEqual(["'self'"]);
    expect(d.get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
  });

  it("หน้าเว็บ: ปิดช่องทางอื่น (base-uri, object, frame, font, ไม่ให้ใครฝังหน้านี้)", () => {
    const d = directives(APP_CSP);
    expect(d.get("base-uri")).toEqual(["'self'"]);
    expect(d.get("object-src")).toEqual(["'none'"]);
    expect(d.get("frame-src")).toEqual(["'none'"]);
    expect(d.get("frame-ancestors")).toEqual(["'none'"]);
    expect(d.get("font-src")).toEqual(["'self'"]);
  });

  it("ไม่มีโดเมนภายนอกและไม่มี wildcard ในทั้งสองชุด", () => {
    for (const csp of [APP_CSP, OCR_ASSET_CSP]) expect(csp).not.toMatch(/https?:|\*/);
  });
});
