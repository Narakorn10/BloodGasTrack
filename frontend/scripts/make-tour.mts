// สร้างภาพ "สอนใช้งาน" จากแอปจริงในโหมดจำลอง (ข้อมูลสมมติเท่านั้น) + ตำแหน่งจุดที่ต้องกด
// รันใหม่เมื่อหน้าจอเปลี่ยน:
//   NEXT_PUBLIC_MOCK=1 npx next build && npx next start -p 4320 &
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core/index.mjs npx tsx scripts/make-tour.mts
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { decode } from "jpeg-js";

const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:4320";
const core = process.env.PLAYWRIGHT_CORE;
if (!core) throw new Error("ตั้ง PLAYWRIGHT_CORE ให้ชี้ไปที่ playwright-core/index.mjs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = (await import(core)) as any;

const OUT = "public/guide/tour";
const VIEW = { width: 390, height: 700 };

// กล้องจำลองจากรูปจอเครื่องในวิธีถ่ายรูป: ขยายให้จอพอดีกรอบเล็งของภาพ 1080×1440
function fakeCamera(file: string) {
  const src = decode(readFileSync("public/guide/screen.jpg"), { useTArray: true });
  const W = 1080, H = 1440, k = 972 / 720;
  const Y = Buffer.alloc(W * H, 40), U = Buffer.alloc((W * H) / 4, 128), V = Buffer.alloc((W * H) / 4, 128);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = Math.round((x - W / 2) / k + 480), sy = Math.round((y - H / 2) / k + 312);
    if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) continue;
    const i = (sy * src.width + sx) * 4, r = src.data[i], g = src.data[i + 1], b = src.data[i + 2];
    Y[y * W + x] = 16 + 0.257 * r + 0.504 * g + 0.098 * b;
    if (!(x & 1) && !(y & 1)) { const j = (y / 2) * (W / 2) + x / 2; U[j] = 128 - 0.148 * r - 0.291 * g + 0.439 * b; V[j] = 128 + 0.439 * r - 0.368 * g - 0.071 * b; }
  }
  const frame = Buffer.concat([Buffer.from("FRAME\n"), Y, U, V]);
  writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), frame, frame]));
}

const camFile = path.join(tmpdir(), `bgt-tour-${process.pid}.y4m`);
fakeCamera(camFile);
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${camFile}`] });
const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1.5, locale: "th-TH", timezoneId: "Asia/Bangkok", permissions: ["camera"] });
const session = { token: "mock", user: { username: "admin", fullName: "ผู้ดูแลทดสอบ", role: "admin", company: "", wards: ["หอทดสอบ A", "หอทดสอบ B", "หอทดสอบ C"] } };
await ctx.addInitScript((s: unknown) => localStorage.setItem("bgt_session", JSON.stringify(s)), session);
const page = await ctx.newPage();

type Box = { x: number; y: number; w: number; h: number };
const boxes: Record<string, Box> = {};

/** ถ่ายภาพจอ และจำกรอบของจุดที่ต้องชี้ (เป็น % ของภาพ) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function shot(id: string, target: any) {
  await target.evaluate((el: HTMLElement) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(500);
  const b = await target.boundingBox();
  const pct = (v: number, total: number) => Math.round((v / total) * 1000) / 10;
  const x = Math.max(0, b.x - 4), y = Math.max(0, b.y - 4);
  boxes[id] = { x: pct(x, VIEW.width), y: pct(y, VIEW.height), w: pct(Math.min(VIEW.width - x, b.width + 8), VIEW.width), h: pct(Math.min(VIEW.height - y, b.height + 8), VIEW.height) };
  await page.screenshot({ path: `${OUT}/${id}.png` });
  console.log(id);
}
const go = async (p: string) => {
  await page.goto(`${BASE}${p}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
};
const button = (name: string | RegExp) => page.getByRole("button", { name }).first();
const link = (name: string | RegExp) => page.getByRole("link", { name }).first();

// 2 ภาพรวมและป้ายสถานะ
await go("/dashboard");
await shot("overview-ward", page.locator("main select").first());
const card = page.locator("main").getByText("Reagent", { exact: true }).first().locator("xpath=ancestor::*[contains(@class,'rounded-card')][1]");
await shot("overview-card", card);
await shot("overview-badge", card.getByText(/ปกติ|ใกล้หมด|ต้องเปลี่ยน/).first());
await shot("overview-new", link("บันทึกสถานะใหม่"));

// 3 บันทึกประจำเวร
await go("/dashboard/record");
await shot("record-tab", link("บันทึก"));
const reagent = page.getByLabel("Reagent เหลือ (%)");
await reagent.fill("72");
await shot("record-percent", reagent);
await page.locator("summary", { hasText: "รายการอื่น ๆ" }).click();
await shot("record-extra", page.locator("summary", { hasText: "รายการอื่น ๆ" }));
await shot("record-review", button("ตรวจและบันทึก"));
await button("ตรวจและบันทึก").click();
await shot("record-confirm", button("ยืนยันบันทึก"));

// 4 บันทึกด้วยรูป
await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("bgt_draft")).forEach((k) => localStorage.removeItem(k)));
await go("/dashboard/record");
await shot("photo-start", button("ถ่ายรูปหน้าจอ"));
await button("ถ่ายรูปหน้าจอ").click();
await page.getByTestId("aim-frame").waitFor();
await page.waitForTimeout(800);
await shot("photo-aim", page.getByRole("button", { name: "ถ่าย", exact: true }));
await page.getByRole("button", { name: "ถ่าย", exact: true }).click();
await shot("photo-corners", button("ใช้กรอบนี้"));
await button("ใช้กรอบนี้").click();
await page.getByRole("dialog", { name: "อ่านค่าจากรูป" }).waitFor({ state: "detached", timeout: 90000 });
console.log("read", await page.getByLabel("Reagent เหลือ (%)").inputValue(), await page.getByLabel("Wash เหลือ (%)").inputValue(), await page.getByLabel("QC เหลือ (%)").inputValue());
await shot("photo-values", page.getByLabel("Reagent เหลือ (%)"));
await button("ตรวจและบันทึก").click();
await shot("photo-tick", page.getByRole("checkbox", { name: /ตรวจแล้ว/ }).first().locator("xpath=ancestor::label[1]"));

// 5 ประวัติและส่งออก
await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("bgt_draft")).forEach((k) => localStorage.removeItem(k)));
await go("/dashboard/history");
await shot("history-tab", link("ประวัติ"));
await page.locator("summary", { hasText: "ตัวกรอง" }).click();
await shot("history-filter", button("ใช้ตัวกรอง"));
await page.locator("summary", { hasText: "ตัวกรอง" }).click();
await shot("history-detail", button(/ดูรายละเอียด/));
await button(/ดูรายละเอียด/).click();
await shot("history-dialog", page.getByRole("dialog"));
await go("/dashboard/history");
await shot("history-export", button("ส่งออกประวัติ (CSV)"));
await button("ส่งออกประวัติ (CSV)").click();
await shot("history-export-dialog", page.getByRole("dialog"));

// 6 แอดมิน
await go("/dashboard");
await shot("admin-gear", page.locator('header a[href="/dashboard/settings"]'));
await go("/dashboard/settings");
await shot("admin-menu", link(/จัดการผู้ใช้/));
await go("/dashboard/settings/users");
await shot("admin-add-user", button(/เพิ่มผู้ใช้/));
await shot("admin-reset", button(/^รีเซ็ตรหัสผ่าน พยาบาล/));
await go("/dashboard/settings/wards");
await shot("admin-add-ward", button(/เพิ่มหอ/));
await go("/dashboard/settings/account");
await shot("admin-password", button("เปลี่ยนรหัสผ่าน"));

await browser.close();
rmSync(camFile, { force: true });
writeFileSync("src/components/help/tourShots.json", JSON.stringify(boxes, null, 2) + "\n");
