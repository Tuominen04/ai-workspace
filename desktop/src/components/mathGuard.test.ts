import { describe, expect, it } from "vitest";

import { looksLikeMoney } from "./mathGuard";

describe("looksLikeMoney", () => {
  it("keeps real inline math", () => {
    expect(looksLikeMoney("\\rightarrow", " ")).toBe(false);
    expect(looksLikeMoney("x^2", undefined)).toBe(false);
  });

  it("treats spaces inside the dollars or a digit after them as money", () => {
    expect(looksLikeMoney("5 and ", "1")).toBe(true);
    expect(looksLikeMoney(" x", " ")).toBe(true);
    expect(looksLikeMoney("5", "0")).toBe(true);
    expect(looksLikeMoney("", " ")).toBe(true);
  });
});
