import { describe, expect, it } from "vitest";

import { previewPieces } from "./draftPreview";

const joined = (draft: string) => previewPieces(draft).map((p) => p.text).join("");

describe("previewPieces", () => {
  it("splits bold, italic and code from their markers", () => {
    expect(previewPieces("**But** `**` bolds, _this_ and *that*")).toEqual([
      { kind: "marker", text: "**" },
      { kind: "bold", text: "But" },
      { kind: "marker", text: "**" },
      { kind: "text", text: " " },
      { kind: "marker", text: "`" },
      { kind: "code", text: "**" },
      { kind: "marker", text: "`" },
      { kind: "text", text: " bolds, " },
      { kind: "marker", text: "_" },
      { kind: "italic", text: "this" },
      { kind: "marker", text: "_" },
      { kind: "text", text: " and " },
      { kind: "marker", text: "*" },
      { kind: "italic", text: "that" },
      { kind: "marker", text: "*" },
    ]);
  });

  it("leaves unfinished or spaced markers and snake_case as text", () => {
    for (const draft of ["**not yet", "a * b * c", "snake_case_name", "`open", "** spaced **"]) {
      expect(previewPieces(draft)).toEqual([{ kind: "text", text: draft }]);
    }
  });

  it("keeps every character, so the layer lines up with the box", () => {
    for (const draft of ["**But** i think `**` should bold `_` _italic_.\nNext", "``a`b``", ""]) {
      expect(joined(draft)).toBe(draft);
    }
  });
});
