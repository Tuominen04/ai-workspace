// On Windows the interface names Windows' places (spec 012): Ollama for Windows' one model
// folder, the settings file the engine reports, and the Recycle Bin when deleting.

import { check, FIXTURE, finish, launch, stubEngine, URL } from "../support.mjs";

const SETTINGS = "C:\\Users\\me\\AppData\\Roaming\\ai-workspace\\config.toml";
const fixture = structuredClone(FIXTURE);
fixture.status.platform = "windows";
fixture.config.settings_file = SETTINGS;

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 750 } });
// An Ollama with no models, so "Where are my models?" is offered.
await stubEngine(page, { fixture, failures: { models_installed: { kind: "Bridge", message: "nothing listed" } } });
await page.goto(URL);

const projectsNav = page.getByRole("navigation", { name: "Projects", exact: true });
await projectsNav.getByRole("button", { name: "Security", exact: true }).click();
await page.getByRole("tab", { name: "Overview" }).click();
await page.getByRole("heading", { name: "Security" }).waitFor();

await page.getByRole("button", { name: "Change" }).click();
await page.getByRole("button", { name: "Where are my models?" }).click();
const note = await page.getByRole("note", { name: "Where your models are" }).textContent();
check("the models note names %USERPROFILE%\\.ollama\\models", note.includes("%USERPROFILE%\\.ollama\\models"));
check("and the Start menu", note.includes("Start menu"));
check("and no service, sudo or Podman", !/systemctl|sudo|Podman|\/usr\//.test(note));
await page.getByRole("button", { name: "Cancel" }).click();

// Deleting names the Recycle Bin, and the notice says how to get the project back.
await page.getByRole("button", { name: "Delete", exact: true }).click();
const dialog = page.getByRole("alertdialog");
await dialog.waitFor();
const asked = await dialog.textContent();
check("Delete names the Recycle Bin, not the Trash", asked.includes("Recycle Bin") && !asked.includes("Trash"));
await page.getByRole("button", { name: "Move to Recycle Bin" }).click();
const notice = page.getByRole("status").filter({ hasText: "Moved security to the Recycle Bin. Restore it from the Recycle Bin" });
await notice.waitFor();
check("the notice after deleting names the Recycle Bin", await notice.isVisible());

// Configuration names the settings file the engine reports.
await page.getByRole("tab", { name: "Configuration" }).click();
const named = page.getByText(SETTINGS);
await named.first().waitFor();
check("Configuration names the Windows settings file", await named.first().isVisible());

await finish(browser);
