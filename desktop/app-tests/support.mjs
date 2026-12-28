// Shared by the checks: a check throws `Skip` when something it needs is missing (a model,
// the Ollama image), so the report says why instead of failing; and the steps several groups
// start with.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { WINDOWS, findCommand } from "./platform.mjs";
import { button, sleep, tab } from "./webdriver.mjs";

export class Skip extends Error {}

/** Waits until `test()` (which may be async) is true, or fails with `message()`. */
export async function until(test, message, timeout = 15_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await test()) return;
    await sleep(250);
  }
  throw new Error(await message());
}

// The sidebar shows a project's display name; its tooltip ends with the folder's path, so a
// project is found by its folder.
function byFolder(nav, parent, folder) {
  return `//nav[@aria-label='${nav}']//button[contains(@title, '${parent}/${folder})') or contains(@title, '${parent}\\${folder})')]`;
}

/** XPath for a project in the sidebar, by its folder name. */
export function projectItem(folder) {
  return byFolder("Projects", "Projects", folder);
}

/** XPath for an archived project in the sidebar, by its folder name. */
export function archivedItem(folder) {
  return byFolder("Archived projects", "Archive", folder);
}

/** Initializes the group's workspace (the app already points at it) and creates a project;
 * returns the project's folder. `name` is the project's folder name too (lowercase, no spaces). */
export async function workspaceWithProject(driver, run, workspace, name) {
  const folder = join(run.dir, workspace);
  await driver.click(button("Initialize the workspace"));
  await until(() => existsSync(join(folder, "Config", "workspace.toml")), () => `${folder} was not initialized`);
  await driver.click(button("+ New project"));
  await driver.type('[aria-label="Project name"]', name);
  await driver.click(button("Create"));
  const project = join(folder, "Projects", name);
  await until(() => existsSync(join(project, "project.toml")), () => `${project}/project.toml was not created`);
  await driver.waitFor(projectItem(name));
  return project;
}

/** Sets the selected project's model on Overview. */
export async function setModel(driver, project, model) {
  await driver.click(projectItem(project));
  await driver.click(tab("Overview"));
  await driver.click(button("Change"));
  await driver.type('[aria-label="Model name"]', model);
  await driver.click(button("Save"));
}

/** Whether something answers as Ollama on 127.0.0.1:11434. */
export async function ollamaAnswers() {
  try {
    const response = await fetch("http://127.0.0.1:11434/api/version", { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
}

/** Whether the `ollama` command is installed, so the app can start Ollama when none runs. */
export function ollamaInstalled() {
  return findCommand("ollama") !== null;
}

/**
 * Skips unless Ollama answers, or is installed so the app starts it for the session as it
 * does for anyone (`ollama serve`, as you); returns whether one was already answering.
 */
export async function needOllama() {
  if (await ollamaAnswers()) return true;
  if (ollamaInstalled()) return false;
  throw new Skip("Ollama is neither running on http://127.0.0.1:11434 nor installed");
}

/**
 * Once a session has started (and so Ollama runs), skips unless that Ollama has
 * `options.model`. `wasRunning` says whether it was already running or the app started it,
 * which decides where its models are.
 */
export async function needModelIn(options, wasRunning) {
  let names;
  try {
    const response = await fetch("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(3000) });
    names = (await response.json()).models.map((model) => model.name);
  } catch {
    throw new Skip("Ollama is not answering on http://127.0.0.1:11434 after the session started");
  }
  const wanted = options.model.includes(":") ? options.model : `${options.model}:latest`;
  if (names.includes(wanted)) return;
  if (wasRunning) throw new Skip(`the Ollama that answers does not have ${options.model}: \`ollama pull ${options.model}\``);
  throw new Skip(
    WINDOWS
      ? `the Ollama the app started (models in %USERPROFILE%\\.ollama\\models, the same as Ollama for Windows') does not have ${options.model}: start Ollama from the Start menu and run \`ollama pull ${options.model}\` once`
      : `the Ollama the app started (your own, with models in ~/.ollama/models, not the service's) does not have ${options.model}: start the service (\`sudo systemctl start ollama\`), or run \`ollama serve\` and then \`ollama pull ${options.model}\` once`,
  );
}

const REPLY = ".line.ai:not(.streaming):not(.thinking)";

/** Sends a message and returns the finished reply's text; waits as long as a small model on
 * a CPU needs, not a fixed time. */
export async function ask(driver, text) {
  const before = (await driver.findAll(REPLY)).length;
  await driver.type('[aria-label="Message"]', text);
  await driver.click(".composer button[type=submit]");
  await until(
    async () => (await driver.findAll(REPLY)).length > before,
    () => "no reply arrived within 5 minutes",
    300_000,
  );
  const replies = await driver.call("POST", driver.s("/execute/sync"), {
    script: `return [...document.querySelectorAll(${JSON.stringify(REPLY)})].map((e) => e.textContent);`,
    args: [],
  });
  return replies[replies.length - 1];
}

/**
 * Closes the app as its close button does, so it quits the normal way (ending an open session
 * and stopping what it started): through the app's own quit command, which closes the window.
 * WebDriver's window close is no use here: WebKitWebDriver then kills the app, so its normal
 * exit never runs. The WebDriver session ends with the app; start it again with
 * `driver.quit()` and `driver.start(app)`.
 */
export async function quitApp(driver) {
  await driver.execute("window.__TAURI_INTERNALS__.invoke('app_quit'); return true;").catch(() => {});
  await until(
    async () => !(await driver.execute("return true;").catch(() => false)),
    () => "the app did not quit",
    30_000,
  );
}
