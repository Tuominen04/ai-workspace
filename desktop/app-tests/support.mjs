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
