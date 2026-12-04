// Shared by the checks: a check throws `Skip` when something it needs is missing (a model,
// the Ollama image), so the report says why instead of failing; and the steps several groups
// start with.

import { existsSync } from "node:fs";
import { join } from "node:path";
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

/** XPath for a project in the sidebar. */
export function projectItem(name) {
  return `//nav[@aria-label='Projects']//button[normalize-space()='${name}']`;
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

/** Skips unless Ollama answers and has `options.model`; returns the model's name. */
export async function needModel(options) {
  if (!options.model) throw new Skip("no --model given");
  let names;
  try {
    const response = await fetch("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(3000) });
    names = (await response.json()).models.map((model) => model.name);
  } catch {
    throw new Skip("Ollama is not answering on http://127.0.0.1:11434: start it (or install it) and run again");
  }
  const wanted = options.model.includes(":") ? options.model : `${options.model}:latest`;
  if (!names.includes(wanted)) throw new Skip(`Ollama does not have ${options.model}: \`ollama pull ${options.model}\``);
  return options.model;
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
