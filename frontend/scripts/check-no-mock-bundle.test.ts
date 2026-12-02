import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findLeaks } from "./check-no-mock-bundle.mjs";

const make = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), "bundle-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
};

describe("check-no-mock-bundle: findLeaks", () => {
  it("bundle สะอาด → ไม่พบ", () => {
    expect(findLeaks(make({ "a.js": "console.log(1)", "chunks/b.js": "x" }))).toEqual([]);
  });
  it("พบ mock-session ในไฟล์ย่อย → รายงานไฟล์นั้น", () => {
    const leaks = findLeaks(make({ "chunks/b.js": 'return{sessionToken:"mock-session"}' }));
    expect(leaks).toHaveLength(1);
    expect(leaks[0]).toContain("b.js");
  });
  it("พบชื่อข้อมูลจำลอง (Mock) ด้วย; โฟลเดอร์ไม่มีอยู่ → ว่าง", () => {
    expect(findLeaks(make({ "c.js": "ผู้ใช้ทดสอบ (Mock)" }))).toHaveLength(1);
    expect(findLeaks("/tmp/ไม่มีโฟลเดอร์นี้")).toEqual([]);
  });
});
