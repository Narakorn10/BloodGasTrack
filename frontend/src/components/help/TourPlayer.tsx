"use client";

import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "../ui/Button";
import type { Lesson } from "./tourLessons";
import shots from "./tourShots.json";

export const TOUR_STEP_MS = 5000;
const REDUCED = "(prefers-reduced-motion: reduce)";

function subscribeMotion(onChange: () => void) {
  const mq = window.matchMedia?.(REDUCED);
  mq?.addEventListener("change", onChange);
  return () => mq?.removeEventListener("change", onChange);
}
const prefersReduced = () => window.matchMedia?.(REDUCED).matches ?? false;

/** วางคำบรรยายชิดกรอบ ฝั่งที่มีที่ว่างมากกว่า; กรอบเกือบเต็มจอ = วางไว้ด้านบนไม่มีลูกศร */
export function placeBubble(box: { y: number; h: number }): { style: { top?: string; bottom?: string }; arrow: "up" | "down" | null } {
  const above = box.y, below = 100 - box.y - box.h;
  if (Math.max(above, below) < 15) return { style: { top: "2%" }, arrow: null };
  return below >= above
    ? { style: { top: `${box.y + box.h + 2}%` }, arrow: "up" }
    : { style: { bottom: `${100 - box.y + 2}%` }, arrow: "down" };
}

/** เล่นทีละขั้น: ภาพหน้าจอ (ข้อมูลสมมติ) + กรอบเลื่อนไปจุดที่ต้องกด; ตั้งลดการเคลื่อนไหว = ไม่เล่นเอง */
export function TourPlayer({ lesson }: { lesson: Lesson }) {
  const [step, setStep] = useState(0);
  const reduced = useSyncExternalStore(subscribeMotion, prefersReduced, () => false);
  const [paused, setPaused] = useState(false);
  const last = lesson.steps.length - 1;
  const playing = !paused && !reduced && step < last;

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setStep((s) => s + 1), TOUR_STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, step]);

  const current = lesson.steps[step];
  const box = shots[current.shot];
  const bubble = placeBubble(box);
  // ลูกศรชี้กลางกรอบ (กล่องคำบรรยายกว้าง 94% เริ่มที่ 3%)
  const arrowLeft = Math.min(95, Math.max(5, ((box.x + box.w / 2 - 3) / 94) * 100));
  const go = (i: number) => {
    setStep(i);
    setPaused(true);
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-semibold text-muted-foreground">
        ขั้นที่ {step + 1} จาก {lesson.steps.length}
      </p>
      <div className="relative mx-auto w-full max-w-80 overflow-hidden rounded-card border border-border">
        {/* eslint-disable-next-line @next/next/no-img-element -- ภาพนิ่งใน public ไม่ต้องย่อขยาย */}
        <img src={`/guide/tour/${current.shot}.png`} alt="" width={585} height={1050} className="block h-auto w-full" />
        <span
          aria-hidden
          className="tour-spot pointer-events-none absolute rounded-lg border-[3px] border-[#e8590c]"
          style={{ left: `${box.x}%`, top: `${box.y}%`, width: `${box.w}%`, height: `${box.h}%` }}
        />
        <div aria-live="polite" className="pointer-events-none absolute inset-x-[3%]" style={bubble.style}>
          {bubble.arrow && (
            <span
              aria-hidden
              className={`absolute size-3 -translate-x-1/2 rotate-45 bg-[#10303f] ${bubble.arrow === "up" ? "-top-1.5" : "-bottom-1.5"}`}
              style={{ left: `${arrowLeft}%` }}
            />
          )}
          <p className="relative rounded-lg bg-[#10303f] px-3 py-2 text-sm font-semibold leading-snug text-white shadow-lg">{current.text}</p>
        </div>
      </div>
      <div className="flex gap-2">
        <Button variant="secondary" aria-label="ขั้นก่อนหน้า" disabled={step === 0} className="flex-1 px-0" onClick={() => go(step - 1)}>
          <ChevronLeft aria-hidden size={20} />
        </Button>
        {!reduced && (
          <Button
            variant="secondary"
            aria-label={playing ? "หยุดชั่วคราว" : "เล่น"}
            className="flex-1 px-0"
            onClick={() => {
              if (playing) return setPaused(true);
              if (step === last) setStep(0);
              setPaused(false);
            }}
          >
            {playing ? <Pause aria-hidden size={20} /> : <Play aria-hidden size={20} />}
          </Button>
        )}
        <Button variant="secondary" aria-label="ขั้นถัดไป" disabled={step === last} className="flex-1 px-0" onClick={() => go(step + 1)}>
          <ChevronRight aria-hidden size={20} />
        </Button>
      </div>
    </div>
  );
}
