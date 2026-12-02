import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(fileURLToPath(new URL("../app/globals.css", import.meta.url)), "utf8");
const token = (name: string) => {
  const m = new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css);
  if (!m) throw new Error(`ไม่พบโทเคน ${name}`);
  return m[1];
};
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(token(a)), lum(token(b))];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

// ตัวอักษร (fg) บนพื้น (bg) ที่หน้าจอใช้จริง ต้อง ≥ 4.5:1 (WCAG AA ตัวอักษรปกติ)
const PAIRS: Array<[string, string]> = [
  ["foreground", "background"], ["foreground", "card"], ["muted-foreground", "card"], ["muted-foreground", "background"], ["muted-foreground", "muted"],
  ["primary-foreground", "primary"], ["primary", "primary-soft"], ["primary", "card"],
  ["ok-text", "ok-soft"], ["ok-text", "card"], ["warn", "warn-soft"], ["warn", "card"],
  ["danger-text", "danger-soft"], ["danger-text", "card"], ["primary-foreground", "danger"],
];

describe("คอนทราสต์ตัวอักษรของโทเคนสี", () => {
  it.each(PAIRS)("%s บน %s ≥ 4.5:1", (fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });
  it("สีแดงเดิม (danger) บนพื้นแดงอ่อนไม่พอ จึงต้องใช้ danger-text กับตัวหนังสือ", () => {
    expect(ratio("danger", "danger-soft")).toBeLessThan(4.5);
  });
});
