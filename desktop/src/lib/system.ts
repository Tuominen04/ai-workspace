// The places the interface names that differ between Linux and Windows (spec 012): where a
// deleted project goes, and where Ollama keeps its models. Pure, so it is tested directly.

import type { Platform } from "./engine";

/** Where deleted projects go, and how to get one back. */
export function trashWords(platform: Platform): { name: string; restore: string } {
  return platform === "windows"
    ? { name: "Recycle Bin", restore: "Restore it from the Recycle Bin" }
    : { name: "Trash", restore: "Restore it from the Files app's Trash" };
}

/** Why the list of installed models can be empty, for this system: where each Ollama keeps
 * its models, and how to use the ones already downloaded. */
export function modelPlaces(platform: Platform): { places: { who: string; where: string }[]; useThem: string } {
  if (platform === "windows") {
    return {
      places: [
        {
          who: "Ollama for Windows (its icon in the notification area) and the Ollama AI Workspace starts when it is not running",
          where: "%USERPROFILE%\\.ollama\\models",
        },
      ],
      useThem: "Start Ollama from the Start menu and start the chat session again.",
    };
  }
  return {
    places: [
      { who: "Ollama's installer runs it as a system service", where: "/usr/share/ollama/.ollama/models" },
      { who: "When nothing is running, AI Workspace starts Ollama as you", where: "~/.ollama/models" },
      { who: "Ollama in Podman", where: "the ai-workspace-ollama volume" },
    ],
    useThem: "To use the models you downloaded through the service, start it (sudo systemctl start ollama) and start the chat session again.",
  };
}
