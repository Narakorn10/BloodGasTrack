// วัดผล OCR กับรูปในเครื่อง (นอก repo) — รันทีละรูปด้วย pipeline เดียวกับหน้าเว็บ แล้วพิมพ์ "ตัวเลขสรุป" เท่านั้น
//   npx tsx scripts/ocr-eval.ts --dir ~/ocr-samples [--today yyyy-mm-dd] [--verbose]
// โฟลเดอร์ต้องมีรูป .jpg และ labels.json:
//   { "ชื่อรูป.jpg": { "corners": [[x,y],[x,y],[x,y],[x,y]] /* ไม่ใส่ = ให้ระบบเดา */,
//                      "values": { "wash": 57, "washExpiry": "2026-12-15", "reagent": 80, ... } } }
// ห้ามพิมพ์ค่าที่อ่านได้รายรูป เว้นแต่ --verbose (ใช้ในเครื่องเท่านั้น) · ไม่ส่งรูปออกนอกเครื่อง · ไม่เขียนรูปลงดิสก์
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import jpeg from "jpeg-js";
import { createOcrEngine, OcrEngineError } from "../src/lib/ocr/engine";
import { guessScreenCorners, type Quad } from "../src/lib/ocr/image";
import { readCellsFromImage } from "../src/lib/ocr/pipeline";
import { toReadings, type FieldReading } from "../src/lib/ocr/parse";

type Truth = Partial<Record<"wash" | "reagent" | "qc" | "washExpiry" | "reagentExpiry" | "qcExpiry", string | number>>;
interface Label { corners?: [number, number][]; values: Truth }
const FIELDS = ["wash", "reagent", "qc", "washExpiry", "reagentExpiry", "qcExpiry"] as const;
const isDate = (f: string) => f.endsWith("Expiry");

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function bangkokToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
}

/** รหัสของ OcrEngineError หรือชื่อชนิดข้อผิดพลาด (เช่น SyntaxError) / Node error code (เช่น ENOENT) — ไม่มี message */
function safeErrorLabel(e: unknown): string {
  if (e instanceof OcrEngineError) return `ocr_error:${e.code}`;
  if (e instanceof UsageError) return `usage_error:${e.code}`;
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code)) return `error:${code}`;
  return `error:${e instanceof Error ? e.name : "unknown"}`;
}

class UsageError extends Error {
  constructor(readonly code: "missing_dir" | "no_images") { super(code); }
}

async function main() {
  const dir = arg("--dir");
  if (!dir) throw new UsageError("missing_dir");
  const verbose = process.argv.includes("--verbose");
  const today = arg("--today") ?? bangkokToday();
  const labels = JSON.parse(readFileSync(join(dir, "labels.json"), "utf8")) as Record<string, Label>;
  const files = readdirSync(dir).filter((f) => /\.jpe?g$/i.test(f) && labels[f]).sort();
  if (files.length === 0) throw new UsageError("no_images");

  const engine = await createOcrEngine({ nodeLangDir: resolve(__dirname, "../public/ocr") });

  const stat = { total: 0, correct: 0, confident: 0, confidentWrong: 0, confidentRight: 0, flagged: 0, unread: 0 };
  const byKind = { pct: { n: 0, ok: 0 }, date: { n: 0, ok: 0 } };
  let guessed = 0, guessFailed = 0;
  const times: number[] = [];
  try {
    for (const file of files) {
      const decoded = jpeg.decode(readFileSync(join(dir, file)), { useTArray: true, formatAsRGBA: true });
      const raw = { width: decoded.width, height: decoded.height, data: new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.length) };
      const label = labels[file];
      let corners: Quad | null = null;
      if (label.corners) corners = label.corners.map(([x, y]) => ({ x, y })) as Quad;
      else { corners = guessScreenCorners(raw); if (corners) guessed++; else guessFailed++; }
      if (!corners) { // เดาไม่ได้ = ใช้กรอบกลางภาพ เหมือนหน้าเว็บ
        const mx = raw.width * 0.1, my = raw.height * 0.1;
        corners = [{ x: mx, y: my }, { x: raw.width - mx, y: my }, { x: raw.width - mx, y: raw.height - my }, { x: mx, y: raw.height - my }];
      }
      const t0 = performance.now();
      const cells = await readCellsFromImage(raw, corners, engine);
      times.push(performance.now() - t0);
      const readings = toReadings(cells, { today, previous: null, packChanged: { reagent: false, wash: false, qc: false } });
      for (const f of FIELDS) {
        const truth = label.values[f];
        if (truth === undefined) continue;
        const r: FieldReading | undefined = readings[f];
        const ok = !!r && r.value === truth;
        const kind = isDate(f) ? byKind.date : byKind.pct;
        kind.n++; if (ok) kind.ok++;
        stat.total++; if (ok) stat.correct++;
        if (r?.confident) { stat.confident++; if (ok) stat.confidentRight++; else stat.confidentWrong++; } else stat.flagged++;
        if (!r || r.value === null) stat.unread++;
        if (verbose) console.log(`${file} ${f}: อ่านได้=${JSON.stringify(r?.value ?? null)} จริง=${JSON.stringify(truth)} มั่นใจ=${!!r?.confident}${r && !r.confident ? ` (${r.reason})` : ""}`);
      }
    }
  } finally {
    await engine.dispose();
  }

  const pct = (a: number, b: number) => (b === 0 ? "-" : `${((100 * a) / b).toFixed(1)}%`);
  const sorted = [...times].sort((a, b) => a - b);
  console.log(`รูป ${files.length} · ช่องที่วัด ${stat.total} (เดามุมจอสำเร็จ ${guessed} · เดาไม่ได้ ${guessFailed} · ใช้มุมจาก labels ${files.length - guessed - guessFailed})`);
  console.log(`ถูกต่อชนิดช่อง: % ${byKind.pct.ok}/${byKind.pct.n} (${pct(byKind.pct.ok, byKind.pct.n)}) · วันหมดอายุ ${byKind.date.ok}/${byKind.date.n} (${pct(byKind.date.ok, byKind.date.n)})`);
  console.log(`ถูกและมั่นใจ ${stat.confidentRight}/${stat.total} (${pct(stat.confidentRight, stat.total)}) ← เกณฑ์ ≥ 85%`);
  console.log(`มั่นใจแต่ผิด ${stat.confidentWrong}/${stat.confident} ช่องที่มั่นใจ (${pct(stat.confidentWrong, stat.confident)}) — รายงานให้ดู ไม่ใช่เกณฑ์ตก`);
  console.log(`ถูกทำเครื่องหมายให้คนตรวจ ${stat.flagged}/${stat.total} · อ่านไม่ได้/ว่าง ${stat.unread}`);
  console.log(`เวลาต่อรูป (Node บนเครื่องนี้ ไม่ใช่มือถือ): เฉลี่ย ${(times.reduce((a, b) => a + b, 0) / times.length / 1000).toFixed(2)} วิ · สูงสุด ${(sorted[sorted.length - 1] / 1000).toFixed(2)} วิ`);
}

main().catch((e: unknown) => {
  console.error(safeErrorLabel(e)); // พิมพ์แค่รหัส/ชนิด ไม่พิมพ์ message/stack (อาจมีพาธหรือชื่อไฟล์รูป)
  process.exitCode = 1;
});
