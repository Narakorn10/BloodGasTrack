import { afterEach, describe, expect, it, vi } from "vitest";
import { getLineSender } from "./client";

afterEach(() => vi.unstubAllGlobals());

describe("LINE sender", () => {
  it("ข้อความ → type text · การ์ด → type flex", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const sender = getLineSender("test-token")!;
    await sender.push("C1", "สวัสดี");
    await sender.push("C1", { altText: "หัวข้อ", contents: { type: "bubble" } });
    expect(fetch.mock.calls.map((c) => JSON.parse(String(c[1]?.body)).messages[0])).toEqual([
      { type: "text", text: "สวัสดี" },
      { type: "flex", altText: "หัวข้อ", contents: { type: "bubble" } },
    ]);
  });
});
