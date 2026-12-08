// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaptureGuide, GUIDE_STEPS, STEP_MS } from "./CaptureGuide";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const title = (i: number) => screen.queryByText(`${i + 1}. ${GUIDE_STEPS[i].title}`);
const tick = () => act(() => void vi.advanceTimersByTime(STEP_MS));

describe("วิธีถ่ายรูป", () => {
  it("ปิดไว้ก่อน เปิดแล้วเล่นทีละขั้นและวนกลับ", () => {
    vi.useFakeTimers();
    render(<CaptureGuide />);
    expect(title(0)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "ดูวิธีถ่ายรูป" }));
    expect(title(0)).toBeTruthy();
    tick();
    expect(title(1)).toBeTruthy();
    tick();
    tick();
    expect(title(0)).toBeTruthy();
  });

  it("เลือกขั้นเองแล้วหยุดเล่น", () => {
    vi.useFakeTimers();
    render(<CaptureGuide />);
    fireEvent.click(screen.getByRole("button", { name: "ดูวิธีถ่ายรูป" }));
    fireEvent.click(screen.getByRole("button", { name: /ขั้นที่ 3/ }));
    tick();
    expect(title(2)).toBeTruthy();
  });
});
