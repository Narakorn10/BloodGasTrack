"use client";

import { CircleHelp, Pause, Play } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "../ui/Button";

export const GUIDE_STEPS = [
  { title: "เล็งจอให้พอดีกรอบ", points: ["เปิดหน้า Cartridge Status", "ต้องเห็นขอบจอครบทั้ง 4 มุม", "ถือตรง เลี่ยงแสงสะท้อน", "กด “ถ่าย”"] },
  { title: "ลากมุมให้ตรงจอ", points: ["ให้ตรงทั้ง 4 มุม (คลาดนิดเดียวอาจอ่านผิด)", "กด “ใช้กรอบนี้”"] },
  { title: "ตรวจค่าแล้วบันทึก", points: ["เทียบกับจอทุกช่อง ผิดให้แก้", "อ่านไม่ได้และเลข Lot ให้ตรวจ/กรอกเอง", "กด “ตรวจและบันทึก” → ติ๊ก → ยืนยัน"] },
] as const;

export const STEP_MS = 6000;
const REDUCED = "(prefers-reduced-motion: reduce)";

function subscribeMotion(onChange: () => void) {
  const mq = window.matchMedia?.(REDUCED);
  mq?.addEventListener("change", onChange);
  return () => mq?.removeEventListener("change", onChange);
}
const prefersReduced = () => window.matchMedia?.(REDUCED).matches ?? false;

// รูปจอเครื่องจริง (ปรับให้ตรง ตัดป้าย/สติกเกอร์แล้ว) ขนาดตรงกับ viewBox 320×220; จอคือสี่เหลี่ยม 40,14 → 280,194
const PHOTO = "/guide/screen.jpg";
const Device = () => <image href={PHOTO} width="320" height="220" />;

const CORNERS = "M40 38V14h24 M256 14h24v24 M280 170v24h-24 M64 194H40v-24";
const CHECKS = [
  { name: "Wash", value: "98%", date: "22.12" },
  { name: "Reagent", value: "90%", date: "30.12" },
  { name: "QC", value: "96%", date: "30.12" },
];

/** จุดมุมล่างขวาเริ่มจากตำแหน่งผิด แล้วเลื่อนไปตรงมุมจอ (เส้นกรอบขยับตาม) */
const DRAG = { dur: "3s", fill: "freeze", keyTimes: "0;0.15;0.75;1", calcMode: "linear" } as const;

const OFF = "M40 14H280L232 154L40 194Z";
const FIXED = "M40 14H280L280 194L40 194Z";

function Scene({ step, paused, still }: { step: number; paused: boolean; still: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (paused) ref.current?.pauseAnimations?.();
    else ref.current?.unpauseAnimations?.();
  }, [paused]);

  return (
    <svg ref={ref} viewBox="0 0 320 220" aria-hidden className="w-full rounded-control bg-[#232426]">
      {step === 0 && (
        <>
          <g className="guide-aim">
            <Device />
          </g>
          <path d={CORNERS} fill="none" stroke="#fff" strokeWidth="6" />
          <path className="guide-ok" d={CORNERS} fill="none" stroke="#22c55e" strokeWidth="6" />
          <circle className="guide-shutter" cx="160" cy="207" r="9" fill="#fff" />
        </>
      )}
      {step === 1 && (
        <>
          <Device />
          <path d={still ? FIXED : OFF} fill="none" stroke="#e8590c" strokeWidth="3">
            {!still && <animate attributeName="d" {...DRAG} values={`${OFF};${OFF};${FIXED};${FIXED}`} />}
          </path>
          {[[40, 14], [280, 14], [40, 194]].map(([x, y]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r="8" fill="#e8590c" stroke="#fff" strokeWidth="2.5" />
          ))}
          <g transform={still ? "translate(280 194)" : "translate(232 154)"}>
            {!still && <animateTransform attributeName="transform" type="translate" {...DRAG} values="232 154;232 154;280 194;280 194" />}
            <circle r="19" fill="#e8590c" fillOpacity="0.3" />
            <circle r="8" fill="#e8590c" stroke="#fff" strokeWidth="2.5" />
          </g>
        </>
      )}
      {step === 2 && (
        <>
          <text x="10" y="15" fontSize="12" fill="#fff">จอเครื่อง</text>
          {/* ครอปเฉพาะแถบสถานะจากรูปเดียวกัน */}
          <svg x="10" y="20" width="300" height="90" viewBox="44 46 170 51">
            <Device />
          </svg>
          <text x="10" y="126" fontSize="12" fill="#fff">ในแอป</text>
          {CHECKS.map((c, i) => {
            const y = 132 + i * 29;
            return (
              <g key={c.name}>
                <rect x="10" y={y} width="300" height="25" rx="5" fill="#fff" />
                <g fill="#0b2230" fontSize="14">
                  <text x="20" y={y + 17}>{c.name}</text>
                  <text x="130" y={y + 17} fontWeight="700">{c.value}</text>
                  <text x="196" y={y + 17} fontWeight="700">{c.date}</text>
                </g>
                <rect x="278" y={y + 3} width="19" height="19" rx="4" fill="none" stroke="#31505f" strokeWidth="2" />
                <path className="guide-tick" style={{ animationDelay: `${0.6 + i}s` }} d={`M282 ${y + 13}l4 5 8-10`} pathLength="1" fill="none" stroke="#15803d" strokeWidth="3.5" />
              </g>
            );
          })}
        </>
      )}
    </svg>
  );
}

/** วิธีถ่ายรูปแบบภาพเคลื่อนไหว 3 ขั้น — ปิดไว้ก่อน ไม่บังฟอร์ม; ตั้งเครื่องให้ลดการเคลื่อนไหว = ไม่เล่นเอง */
export function CaptureGuide() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(false); // หยุดภาพค้าง
  const [held, setHeld] = useState(false); // เลือกขั้นเอง: เล่นภาพขั้นนั้น แต่ไม่ข้ามไปขั้นอื่น
  const reduced = useSyncExternalStore(subscribeMotion, prefersReduced, () => false);
  const panelId = useId();
  const playing = open && !paused && !held && !reduced;

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setStep((s) => (s + 1) % GUIDE_STEPS.length), STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, step]);

  return (
    <div className="flex flex-col gap-2">
      <Button
        variant="ghost"
        block
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen(!open);
          setStep(0);
          setPaused(false);
          setHeld(false);
        }}
      >
        <CircleHelp aria-hidden size={20} />
        {open ? "ซ่อนวิธีถ่ายรูป" : "ดูวิธีถ่ายรูป"}
      </Button>
      {open && (
        <div id={panelId} data-paused={paused || undefined} className="guide flex flex-col gap-3 rounded-control border border-border bg-card p-3">
          <Scene key={step} step={step} paused={paused} still={reduced} />
          <div>
            <p className="font-semibold">
              {step + 1}. {GUIDE_STEPS[step].title}
            </p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {GUIDE_STEPS[step].points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </div>
          <div className="flex gap-2">
            {GUIDE_STEPS.map((s, i) => (
              <Button
                key={s.title}
                variant={i === step ? "primary" : "secondary"}
                aria-label={`ขั้นที่ ${i + 1} ${s.title}`}
                aria-current={i === step ? "step" : undefined}
                className="flex-1 px-0"
                onClick={() => {
                  setStep(i);
                  setHeld(true);
                  setPaused(false);
                }}
              >
                {i + 1}
              </Button>
            ))}
            {!reduced && (
              <Button variant="secondary" aria-label={paused || held ? "เล่นต่อ" : "หยุดชั่วคราว"} className="flex-1 px-0" onClick={() => { setPaused(!(paused || held)); setHeld(false); }}>
                {paused || held ? <Play aria-hidden size={18} /> : <Pause aria-hidden size={18} />}
              </Button>
            )}
          </div>
          <p className="text-sm text-muted-foreground">ไม่เก็บรูป · อ่านไม่ได้ก็กรอกเองได้</p>
        </div>
      )}
    </div>
  );
}
