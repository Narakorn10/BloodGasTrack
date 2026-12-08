// ทดสอบในเบราว์เซอร์จริง (Chromium) กับแอปที่ build แบบ mock แล้ว: CSP + Web Worker + WASM + ถ่ายรูป→วางกรอบ→อ่าน→หน้ายืนยัน
// ใช้รูปสังเคราะห์ที่วาดเอง (src/test/synth-screen.ts) เท่านั้น — ไม่มีรูปจริง ไม่มีข้อมูลจริง
// วิธีรัน (ทีละอย่าง บนเครื่อง 2 คอร์):
//   NEXT_PUBLIC_MOCK=1 npx next build && npx next start -p 4320 &
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core/index.mjs E2E_BASE_URL=http://127.0.0.1:4320 E2E_SHOTS=/tmp/shots npx tsx scripts/e2e-browser.mts
// (ไม่เพิ่ม playwright เป็น dependency ของ repo — ชี้ไปที่ที่ติดตั้งไว้เอง)
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { OCR_LAYOUT } from "../src/lib/ocr/layout";
import { encodeJpeg, photographScreen, renderScreen, rotateCcw } from "../src/test/synth-screen";

const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:4320";
const SHOTS = process.env.E2E_SHOTS ?? "";
const core = process.env.PLAYWRIGHT_CORE;
if (!core) throw new Error("ตั้ง PLAYWRIGHT_CORE ให้ชี้ไปที่ playwright-core/index.mjs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = (await import(core)) as any;

const dd = (daysAhead: number) => {
  const t = new Date(Date.now() + daysAhead * 86400000 + 7 * 3600000); // Asia/Bangkok
  return `${String(t.getUTCDate()).padStart(2, "0")}.${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
};
const iso = (daysAhead: number) => new Date(Date.now() + daysAhead * 86400000 + 7 * 3600000).toISOString().slice(0, 10);
const EXPECT = { washPct: "57", reagentPct: "78", qcPct: "40", washDate: dd(14), reagentDate: dd(20), qcDate: dd(40) };
const EXPECT_VALUES = { wash: "57", reagent: "78", qc: "40", washExpiry: iso(14), reagentExpiry: iso(20), qcExpiry: iso(40) };
const screen = renderScreen(EXPECT);
// รูปแนวตั้งใช้ wash=81 (ค่าที่ Tesseract อ่านนิ่งกว่า "57" บนฟอนต์สังเคราะห์) — จุดประสงค์คือพิสูจน์การหมุนตาม EXIF ไม่ใช่วัดความแม่น
const screenPortrait = renderScreen({ ...EXPECT, washPct: "81" });
const landscape = photographScreen(screen, [{ x: 250, y: 190 }, { x: 1340, y: 140 }, { x: 1380, y: 990 }, { x: 210, y: 1020 }], 1600, 1200);
const portraitUpright = photographScreen(screenPortrait, [{ x: 120, y: 360 }, { x: 1080, y: 330 }, { x: 1100, y: 1010 }, { x: 100, y: 1040 }], 1200, 1600);
const photos = {
  landscape: encodeJpeg(landscape),
  // เก็บตะแคงแล้วบอกด้วย EXIF ว่าต้องหมุน 90° ตามเข็ม → แอปต้องเห็นเป็นรูปแนวตั้งตรง
  portraitExif: encodeJpeg(rotateCcw(portraitUpright), 6),
  // ตัวควบคุม: พิกเซลเดียวกันแต่ไม่มีแท็ก EXIF → ต้องอ่านไม่ได้ค่าเดิม (พิสูจน์ว่าเทสต์ EXIF แยกถูก/ผิดได้จริง)
  portraitNoExif: encodeJpeg(rotateCcw(portraitUpright)),
};

const results: string[] = [];
const ok = (cond: boolean, name: string, extra = "") => {
  results.push(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`);
  if (!cond) process.exitCode = 1;
};
const shot = async (page: { screenshot: (o: object) => Promise<unknown> }, name: string, o: object = {}) => {
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${name}.png`), ...o }); }
};

const browser = await chromium.launch({ args: ["--no-sandbox"] });
const session = { token: "mock", user: { username: "admin", fullName: "ผู้ใช้ทดสอบ (Mock)", role: "admin", company: "", wards: ["หอทดสอบ A"] } };

async function newPage(opts: { blockWorker?: boolean; wasm404?: boolean } = {}) {
  const ctx = await browser.newContext({ viewport: { width: Number(process.env.E2E_WIDTH ?? 390), height: 844 }, deviceScaleFactor: 2, locale: "th-TH", timezoneId: "Asia/Bangkok" });
  await ctx.addInitScript((s: unknown) => localStorage.setItem("bgt_session", JSON.stringify(s)), session);
  if (opts.blockWorker) await ctx.route("**/ocr/worker.min.js", (r: { abort: () => void }) => r.abort());
  if (opts.wasm404) await ctx.route("**/*.wasm", (r: { fulfill: (o: object) => void }) => r.fulfill({ status: 404, body: "not found" }));
  const page = await ctx.newPage();
  const log = { violations: [] as string[], requests: [] as { url: string; method: string; bytes: number; type: string }[], workers: [] as string[], consoleTexts: [] as string[] };
  page.on("console", (m: { text: () => string }) => {
    const t = m.text();
    log.consoleTexts.push(t);
    if (/Content Security Policy|violates|Refused/i.test(t)) log.violations.push(t.slice(0, 160));
  });
  page.on("pageerror", (e: Error) => log.violations.push("pageerror: " + e.message.slice(0, 120)));
  page.on("worker", (w: { url: () => string }) => log.workers.push(w.url()));
  page.on("request", (r: { url: () => string; method: () => string; postDataBuffer: () => Buffer | null; headers: () => Record<string, string> }) =>
    log.requests.push({ url: r.url(), method: r.method(), bytes: r.postDataBuffer()?.length ?? 0, type: r.headers()["content-type"] ?? "" }));
  return { ctx, page, log };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readPhoto(page: any, bytes: Uint8Array, tag: string) {
  await page.goto(`${BASE}/dashboard/record`);
  await page.waitForSelector("text=ถ่ายรูปหน้าจอ");
  await page.setInputFiles('section input[type="file"]:not([capture])', { name: "synthetic.jpg", mimeType: "image/jpeg", buffer: Buffer.from(bytes) });
  await page.waitForSelector('button:has-text("ใช้กรอบนี้")');
  const guessedMsg = await page.locator("text=/ระบบเดากรอบหน้าจอให้แล้ว|ลากมุมให้ตรงขอบจอ/").first().textContent();
  await shot(page, `${tag}-1-picker`);
  const t0 = Date.now();
  await page.click('button:has-text("ใช้กรอบนี้")');
  await shot(page, `${tag}-2-reading`);
  await page.waitForSelector('[role="dialog"]', { state: "detached", timeout: 60000 });
  const ms = Date.now() - t0;
  const val = async (label: string) => page.getByLabel(label, { exact: true }).inputValue();
  const values = {
    wash: await val("Wash เหลือ (%)"), reagent: await val("Reagent เหลือ (%)"), qc: await val("QC เหลือ (%)"),
    washExpiry: await val("Wash วันหมดอายุ"), reagentExpiry: await val("Reagent วันหมดอายุ"), qcExpiry: await val("QC วันหมดอายุ"),
  };
  return { guessedMsg, ms, values };
}

// ---- 1) ภาพแนวนอน ----
{
  const { page, log, ctx } = await newPage();
  const r = await readPhoto(page, photos.landscape, "landscape");
  ok(log.workers.some((u) => u.endsWith("/ocr/worker.min.js")), "Web Worker โหลดจาก /ocr/worker.min.js ของเว็บเอง", log.workers.join(","));
  ok(log.violations.length === 0, "ไม่มี CSP violation / page error ตลอดการอ่าน", log.violations.join(" | "));
  ok(/ระบบเดากรอบ/.test(r.guessedMsg ?? ""), "ระบบเดากรอบจอได้จากรูปสังเคราะห์", r.guessedMsg ?? "");
  ok(JSON.stringify(r.values) === JSON.stringify(EXPECT_VALUES), "อ่านครบ 6 ช่อง (% และวันหมดอายุ ×3) ตรงกับที่วาดในรูปสังเคราะห์", JSON.stringify(r.values));
  console.log(`อ่านค่า (ภาพแนวนอน): ${JSON.stringify(r.values)} ใช้เวลา ${r.ms} ms (เครื่องนี้ Chromium headless, รวมโหลด engine)`);
  await shot(page, "landscape-3-form", { fullPage: false });
  await page.click('button:has-text("ตรวจและบันทึก")');
  await page.waitForSelector('[role="dialog"] >> text=ตรวจก่อนบันทึก');
  await page.waitForTimeout(600); // รอแอนิเมชันเลื่อนขึ้นของแผ่นยืนยัน
  ok((await page.locator('[role="dialog"] canvas[role="img"]').count()) === 1, "หน้ายืนยันแสดงภาพครอปแถบสถานะ");
  ok((await page.locator('[role="dialog"] >> text=อ่านจากรูป').count()) >= 3, "หน้ายืนยันมีป้าย 'อ่านจากรูป'");
  await shot(page, "landscape-4-review");

  // ภายนอก/รูปรั่ว
  const origin = new URL(BASE).origin;
  const external = log.requests.filter((q) => !q.url.startsWith(origin) && !q.url.startsWith("data:") && !q.url.startsWith("blob:"));
  ok(external.length === 0, "ไม่มีคำขอไปโดเมนอื่นเลย", external.map((e) => e.url).join(","));
  const bodies = log.requests.filter((q) => q.bytes > 2000 || /image|octet/.test(q.type));
  ok(bodies.length === 0, "ไม่มีคำขอที่ส่งตัวข้อมูลก้อนใหญ่/รูป (POST > 2 KB หรือ image/octet-stream)", bodies.map((b) => `${b.method} ${b.url} ${b.bytes}`).join(","));
  const leaked = log.consoleTexts.filter((t) => /\b(57|78)\b|2026-|synthetic/.test(t) && !/Download the React DevTools/.test(t));
  ok(leaked.length === 0, "ไม่มีการ log ค่าที่อ่านได้ใน console", leaked.join("|").slice(0, 100));
  const storage = await page.evaluate(async () => ({
    local: Object.entries(localStorage).map(([k, v]) => [k, v.length]),
    session: Object.keys(sessionStorage),
    idb: ((await (indexedDB as unknown as { databases?: () => Promise<{ name: string }[]> }).databases?.()) ?? []).map((d) => d.name),
    caches: await caches.keys(),
  }));
  const bigLocal = (storage.local as [string, number][]).filter(([, n]) => n > 4000);
  ok(bigLocal.length === 0 && storage.idb.length === 0 && storage.caches.length === 0 && storage.session.length === 0, "ไม่มีรูปใน storage ใด ๆ (localStorage ทุกคีย์ < 4 KB, ไม่มี IndexedDB/Cache/sessionStorage)", JSON.stringify(storage));

  // CSP บล็อกการส่งออกจริงในหน้านี้ (พิสูจน์ว่าถ้ามีโค้ดพยายามส่ง จะถูกบล็อก)
  const probe = await page.evaluate(async () => {
    const out: Record<string, string> = {};
    try { await fetch("http://127.0.0.1:4399/leak", { method: "POST", body: new Blob(["x"]), mode: "no-cors" }); out.fetch = "ALLOWED"; } catch { out.fetch = "blocked"; }
    try { const w = new Worker(URL.createObjectURL(new Blob(["1"]))); await new Promise((res) => { w.onerror = () => { out.blobWorker = "blocked"; res(0); }; setTimeout(() => { out.blobWorker ??= "ALLOWED"; res(0); }, 800); }); } catch { out.blobWorker = "blocked"; }
    return out;
  });
  ok(probe.fetch === "blocked" && probe.blobWorker === "blocked", "CSP บล็อก fetch ไปโดเมนอื่น และ Worker แบบ blob: ในหน้าจริง", JSON.stringify(probe));
  await ctx.close();
}

// ---- 2) ภาพแนวตั้ง + EXIF Orientation=6 ----
{
  const { page, log, ctx } = await newPage();
  const r = await readPhoto(page, photos.portraitExif, "portrait");
  ok(JSON.stringify(r.values) === JSON.stringify({ ...EXPECT_VALUES, wash: "81" }), "รูปแนวตั้ง (EXIF หมุน 90°) อ่านได้ครบ 6 ช่องถูก เหมือนรูปที่หมุนแล้ว", JSON.stringify(r.values));
  ok(log.violations.length === 0, "ไม่มี CSP violation (รูปแนวตั้ง)");
  console.log(`อ่านค่า (แนวตั้ง+EXIF): ${JSON.stringify(r.values)} ใช้เวลา ${r.ms} ms`);
  await ctx.close();
}

{
  const { page, ctx } = await newPage();
  const r = await readPhoto(page, photos.portraitNoExif, "portrait-noexif");
  ok(JSON.stringify(r.values) !== JSON.stringify({ ...EXPECT_VALUES, wash: "81" }), "ตัวควบคุม: รูปตะแคงเดียวกันที่ไม่มี EXIF อ่านไม่ได้ค่าถูก (เทสต์ EXIF จึงแยกได้จริง)", JSON.stringify(r.values));
  await ctx.close();
}

// ---- 3) เครื่องไม่รองรับ/โหลด worker ไม่ได้ → ข้อความไทย และกรอกเองได้ ----
{
  const { page, ctx } = await newPage({ blockWorker: true });
  await page.goto(`${BASE}/dashboard/record`);
  await page.waitForSelector("text=ถ่ายรูปหน้าจอ");
  await page.setInputFiles('section input[type="file"]:not([capture])', { name: "synthetic.jpg", mimeType: "image/jpeg", buffer: Buffer.from(photos.landscape) });
  await page.click('button:has-text("ใช้กรอบนี้")');
  await page.waitForSelector('[role="dialog"]', { state: "detached", timeout: 45000 });
  const msg = (await page.locator('[role="alert"]').first().textContent()) ?? "";
  ok(/โหลดตัวอ่านรูปไม่สำเร็จ.*กรอกเองได้/.test(msg), "worker โหลดไม่ได้ (เช่น เน็ตหลุด/404) → ข้อความ “โหลดไม่สำเร็จ ลองใหม่ หรือกรอกเองได้” (แยกจากไม่รองรับ)", msg);
  await page.getByLabel("Wash เหลือ (%)", { exact: true }).fill("61");
  await page.click('button:has-text("ตรวจและบันทึก")');
  await page.waitForTimeout(600);
  ok((await page.locator('[role="dialog"] >> text=ตรวจก่อนบันทึก').count()) === 1, "กรอกเองและเปิดหน้ายืนยันได้ตามปกติหลังอ่านล้ม");
  await shot(page, "failure-1-manual-ok");
  await ctx.close();
}

// ---- 3b) ไฟล์ .wasm ได้ 404 (เน็ตหลุด/ไฟล์หาย) → ต้องบอกว่า "โหลดไม่สำเร็จ" ไม่ใช่ "เครื่องไม่รองรับ" ----
{
  const { page, ctx } = await newPage({ wasm404: true });
  await page.goto(`${BASE}/dashboard/record`);
  await page.waitForSelector("text=ถ่ายรูปหน้าจอ");
  await page.setInputFiles('section input[type="file"]:not([capture])', { name: "synthetic.jpg", mimeType: "image/jpeg", buffer: Buffer.from(photos.landscape) });
  await page.click('button:has-text("ใช้กรอบนี้")');
  await page.waitForSelector('[role="dialog"]', { state: "detached", timeout: 60000 });
  const msg = (await page.locator('[role="alert"]').first().textContent()) ?? "";
  ok(/โหลดตัวอ่านรูปไม่สำเร็จ/.test(msg) && !/ไม่รองรับ/.test(msg), ".wasm ได้ 404 → ผู้ใช้เห็น “โหลดไม่สำเร็จ” (ไม่ใช่ “ไม่รองรับ”)", msg);
  await shot(page, "wasm404-message");
  await ctx.close();
}

// ---- 3c) หน้าต่างวางกรอบ: Tab ไม่หลุดไปฟอร์มด้านหลัง (inert) ----
{
  const { page, ctx } = await newPage();
  await page.goto(`${BASE}/dashboard/record`);
  await page.waitForSelector("text=ถ่ายรูปหน้าจอ");
  await page.setInputFiles('section input[type="file"]:not([capture])', { name: "synthetic.jpg", mimeType: "image/jpeg", buffer: Buffer.from(photos.landscape) });
  await page.waitForSelector('button:has-text("ใช้กรอบนี้")');
  const outside: string[] = [];
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press("Tab");
    const inDialog = await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
    if (!inDialog) outside.push(await page.evaluate(() => document.activeElement?.tagName ?? "?"));
  }
  ok(outside.every((t) => t === "BODY"), "กด Tab 25 ครั้ง โฟกัสไม่หลุดไปฟอร์มด้านหลังหน้าต่างวางกรอบ", outside.join(","));
  await page.keyboard.press("Escape");
  await page.waitForSelector('[role="dialog"]', { state: "detached" });
  ok((await page.evaluate(() => !document.querySelector("[inert]"))), "ปิดหน้าต่างแล้ว inert ถูกปลด");
  await ctx.close();
}

// ---- 4) หน้าเดิมทั้งหมดยังทำงานภายใต้ CSP (hydrate, นำทางฝั่งไคลเอนต์, ฟอนต์) + หัว HTTP ของ /ocr/* ----
{
  const { page, log, ctx } = await newPage();
  const seen: string[] = [];
  for (const p of ["/dashboard", "/dashboard/record", "/dashboard/history", "/dashboard/settings", "/dashboard/help"]) {
    await page.goto(`${BASE}${p}`);
    await page.waitForTimeout(700);
    seen.push(`${p}→${new URL(page.url()).pathname}`);
  }
  await page.getByRole("link", { name: /บันทึก/ }).first().click();
  await page.waitForTimeout(700);
  ok(new URL(page.url()).pathname === "/dashboard/record", "นำทางฝั่งไคลเอนต์ (Link) ทำงานภายใต้ CSP", seen.join(" "));
  const anon = await browser.newContext({ viewport: { width: 390, height: 844 } }); // ไม่มี session → หน้าล็อกอินจริง
  const loginPage = await anon.newPage();
  loginPage.on("console", (m: { text: () => string }) => { if (/Content Security Policy|violates|Refused/i.test(m.text())) log.violations.push("login: " + m.text().slice(0, 120)); });
  await loginPage.goto(`${BASE}/login`);
  await loginPage.waitForSelector("form");
  ok((await loginPage.locator("input").count()) >= 2, "หน้าเข้าสู่ระบบ render ได้ (ไม่มี session)");
  await anon.close();
  ok(log.violations.length === 0, "หน้าเดิมทั้งหมด (แดชบอร์ด/บันทึก/ประวัติ/ตั้งค่า/วิธีใช้/ล็อกอิน) ไม่มี CSP violation หรือ page error", log.violations.join(" | "));
  const res = await fetch(`${BASE}/ocr/worker.min.js`);
  const csp = res.headers.get("content-security-policy") ?? "";
  ok(/connect-src 'self'/.test(csp) && /wasm-unsafe-eval/.test(csp), "หัว CSP ของ /ocr/worker.min.js", csp);
  ok(/max-age=86400/.test(res.headers.get("cache-control") ?? "") && !/immutable/.test(res.headers.get("cache-control") ?? ""), "Cache-Control ของ /ocr/*", res.headers.get("cache-control") ?? "");
  const page1 = await (await fetch(`${BASE}/login`)).headers.get("content-security-policy");
  ok(/frame-ancestors 'none'/.test(page1 ?? "") && /base-uri 'self'/.test(page1 ?? "") && /object-src 'none'/.test(page1 ?? ""), "หัว CSP ของหน้าเว็บมีคำสั่งปิดช่องครบ", page1 ?? "");
  await ctx.close();
}

await browser.close();
if (SHOTS) writeFileSync(path.join(SHOTS, "e2e-results.txt"), results.join("\n") + "\n"); // ไม่ตั้ง E2E_SHOTS = ไม่เขียนไฟล์ใด ๆ ลง cwd
console.log(results.join("\n"));
console.log(`OCR_LAYOUT ${OCR_LAYOUT.width}x${OCR_LAYOUT.height}`);
