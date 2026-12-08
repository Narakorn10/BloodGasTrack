// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CATEGORIES, helpHref } from "./categories";
import { LessonCard } from "./LessonCard";
import { LESSONS } from "./tourLessons";
import { TOUR_STEP_MS } from "./TourPlayer";
import shots from "./tourShots.json";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("สอนใช้งาน", () => {
  it("ทุกขั้นมีภาพและตำแหน่งจุดชี้", () => {
    for (const step of LESSONS.flatMap((l) => l.steps)) {
      expect(shots[step.shot]).toBeTruthy();
      expect(existsSync(`public/guide/tour/${step.shot}.png`)).toBe(true);
    }
  });

  it("ทุกบทอยู่ในหมวดเดียว และบทของแอดมินอยู่ในหมวดแอดมิน", () => {
    expect(CATEGORIES.flatMap((c) => c.lessons).sort()).toEqual(LESSONS.map((l) => l.id).sort());
    for (const l of LESSONS.filter((x) => x.adminOnly)) expect(CATEGORIES.find((c) => c.lessons.includes(l.id))?.adminOnly).toBe(true);
  });

  it("ปุ่มวิธีใช้พาไปหมวดของหน้าที่เปิดอยู่", () => {
    expect(helpHref("/dashboard")).toBe("/dashboard/help#cat-overview");
    expect(helpHref("/dashboard/record")).toBe("/dashboard/help#cat-record");
    expect(helpHref("/dashboard/settings/users")).toBe("/dashboard/help#cat-admin");
    expect(helpHref("/dashboard/settings")).toBe("/dashboard/help");
  });

  it("เล่นไปทีละขั้นและหยุดที่ขั้นสุดท้าย", () => {
    vi.useFakeTimers();
    const lesson = LESSONS[0];
    render(<LessonCard lesson={lesson} />);
    fireEvent.click(screen.getByRole("button", { name: `ดูวิธีทำ: ${lesson.title}` }));
    for (let i = 0; i < lesson.steps.length + 2; i++) act(() => void vi.advanceTimersByTime(TOUR_STEP_MS));
    expect(screen.getByText(lesson.steps.at(-1)!.text)).toBeTruthy();
    expect(screen.getByRole("button", { name: "เล่น" })).toBeTruthy();
  });
});
