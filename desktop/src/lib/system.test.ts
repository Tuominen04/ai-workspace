import { describe, expect, it } from "vitest";

import { modelPlaces, trashWords } from "./system";

describe("trashWords", () => {
  it("names the Trash on Linux", () => {
    expect(trashWords("linux")).toEqual({ name: "Trash", restore: "Restore it from the Files app's Trash" });
  });

  it("names the Recycle Bin on Windows", () => {
    expect(trashWords("windows")).toEqual({ name: "Recycle Bin", restore: "Restore it from the Recycle Bin" });
  });
});

describe("modelPlaces", () => {
  it("lists the service, your own Ollama and Podman on Linux", () => {
    const linux = modelPlaces("linux");
    expect(linux.places.map((place) => place.where)).toEqual([
      "/usr/share/ollama/.ollama/models",
      "~/.ollama/models",
      "the ai-workspace-ollama volume",
    ]);
    expect(linux.useThem).toContain("sudo systemctl start ollama");
  });

  it("names one folder, no service and no Podman on Windows", () => {
    const windows = modelPlaces("windows");
    expect(windows.places.map((place) => place.where)).toEqual(["%USERPROFILE%\\.ollama\\models"]);
    const all = JSON.stringify(windows);
    expect(all).not.toMatch(/systemctl|sudo|Podman|\/usr\//);
  });
});
