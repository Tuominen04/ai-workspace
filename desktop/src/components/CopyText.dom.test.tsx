// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CopyText } from "./CopyText";

describe("CopyText", () => {
  let root: Root;
  let box: HTMLElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    box = document.createElement("div");
    root = createRoot(box);
    act(() => root.render(<CopyText text="1.3.0 (aa620c4)" label="version" />));
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  /** Clicks the text with a clipboard that answers as `writeText` does. */
  async function click(writeText: (text: string) => Promise<void>) {
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await act(async () => box.querySelector("button")?.click());
  }

  it("copies the text and says so", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    await click(writeText);
    expect(writeText).toHaveBeenCalledWith("1.3.0 (aa620c4)");
    expect(box.querySelector('[role="status"]')?.textContent).toBe("Copied");
  });

  it("shows why when the clipboard refuses, and does not say it was copied", async () => {
    await click(() => Promise.reject(new Error("clipboard refused")));
    expect(box.textContent).toContain("clipboard refused");
    expect(box.querySelector('[role="status"]')?.textContent).toBe("");
  });
});
