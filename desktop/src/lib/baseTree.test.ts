import { describe, expect, it } from "vitest";

import { buildTree, entriesFor, filesUnder, isExcluded } from "./baseTree";

const files = [
  "Common/a.md",
  "Fedora/dnf.md",
  "Fedora/old/x.md",
  "Fedora/old/y.md",
  "top.md",
];

describe("buildTree", () => {
  it("nests folders and keeps every file", () => {
    const root = buildTree(files);
    expect(root.folders.map((f) => f.name)).toEqual(["Common", "Fedora"]);
    expect(root.files).toEqual(["top.md"]);
    const fedora = root.folders[1]!;
    expect(fedora.folders[0]?.path).toBe("Fedora/old");
    expect(filesUnder(fedora)).toEqual([
      "Fedora/dnf.md",
      "Fedora/old/x.md",
      "Fedora/old/y.md",
    ]);
  });
});

describe("isExcluded", () => {
  it("matches a file or anything under a folder, not a name that only starts the same", () => {
    expect(isExcluded("Fedora/dnf.md", ["Fedora"])).toBe(true);
    expect(isExcluded("Fedora/dnf.md", ["Fedora/dnf.md"])).toBe(true);
    expect(isExcluded("Fedora2/a.md", ["Fedora"])).toBe(false);
  });
});

describe("entriesFor", () => {
  const root = buildTree(files);

  it("saves a whole folder as one entry", () => {
    const excluded = new Set([
      "Fedora/dnf.md",
      "Fedora/old/x.md",
      "Fedora/old/y.md",
    ]);
    expect(entriesFor(root, excluded, [])).toEqual(["Fedora"]);
  });

  it("saves a fully left-out subfolder and single files", () => {
    const excluded = new Set(["Fedora/old/x.md", "Fedora/old/y.md", "top.md"]);
    expect(entriesFor(root, excluded, [])).toEqual(["Fedora/old", "top.md"]);
  });

  it("keeps entries that name nothing in Base", () => {
    expect(entriesFor(root, new Set(), ["Fedora/dnf.md", "Gone"])).toEqual([
      "Gone",
    ]);
  });
});
