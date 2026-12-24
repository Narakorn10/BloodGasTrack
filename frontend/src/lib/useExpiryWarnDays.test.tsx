import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { useExpiryWarnDays } from "./useExpiryWarnDays";

vi.mock("./api", () => ({ api: { post: vi.fn() } }));
const post = vi.mocked(api.post);
beforeEach(() => post.mockReset());

describe("useExpiryWarnDays", () => {
  it("ใช้ค่าจากเซิร์ฟเวอร์", async () => {
    post.mockResolvedValue({ success: true, days: { reagent: 3, wash: 4, qc: 30 } });
    const { result } = renderHook(() => useExpiryWarnDays());
    await waitFor(() => expect(result.current).toEqual({ reagent: 3, wash: 4, qc: 30 }));
  });

  it("โหลดไม่ได้หรือค่าผิดรูป = ค่าเริ่มต้น", async () => {
    for (const res of [{ success: false, message: "Internal error" }, { success: true, days: { reagent: 0 } }]) {
      post.mockResolvedValue(res);
      const { result } = renderHook(() => useExpiryWarnDays());
      await waitFor(() => expect(post).toHaveBeenCalled());
      expect(result.current).toEqual({ reagent: 7, wash: 7, qc: 7 });
    }
  });
});
