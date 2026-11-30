import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

it("jsdom + testing-library ทำงานได้", () => {
  render(<button type="button">ทดสอบ</button>);
  expect(screen.getByRole("button", { name: "ทดสอบ" })).toBeTruthy();
  expect(typeof window).toBe("object");
});
