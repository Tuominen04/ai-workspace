// The checklist's Search and Theme steps: Search finds a distinctive word in a Base note and
// in a project's note (and only where it looks), and the theme (System, Light, Dark) applies
// at once and survives a restart. With the run's own data folder, so the theme choice is kept
// in the run's webview storage, never in the person's.

import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { projectItem, until, workspaceWithProject } from "../support.mjs";
import { tab } from "../webdriver.mjs";

const WORKSPACE = "screens-workspace";
const PROJECT = "notes";
const BASE_WORD = "ZEPHYRQUARTZ";
const PROJECT_WORD = "MARMALADEFJORD";
const THEME = "label.theme select";

/** Searches the open Search tab for `word`; returns the names of the files hit, or [] when nothing matched. */
async function search(driver, word) {
  await driver.type('[aria-label="Search terms"]', word);
  await driver.click("form.search button[type=submit]");
  await until(
    async () => {
      const text = (await driver.pageText()).toLowerCase();
      const query = word.toLowerCase();
      return text.includes(`for “${query}”`) || text.includes(`nothing matched “${query}”`);
    },
    async () => `no search result for ${word}:\n${await driver.pageText()}`,
  );
  return driver.execute("return [...document.querySelectorAll('.hits .hit-name')].map((e) => e.textContent);");
}

/** The fixed theme on the page (null for System) and the page's background colour. */
function shown(driver) {
  return driver.execute(
    "return { theme: document.documentElement.getAttribute('data-theme'), background: getComputedStyle(document.body).backgroundColor, chosen: document.querySelector(arguments[0])?.value };",
    THEME,
  );
}

export const group = {
  name: "Search and theme",
  workspace: WORKSPACE,
  ownData: true,
  checks: [
    {
      name: "Search finds a word in a Base note and in a project's note, each only where it looks",
      async run({ driver, run }) {
        const project = await workspaceWithProject(driver, run, WORKSPACE, PROJECT);
        const base = join(run.dir, WORKSPACE, "Base");
        if (!existsSync(base)) throw new Error(`${base} was not created`);
        writeFileSync(join(base, "search-base.md"), `# Base note\n\nThe base search word is ${BASE_WORD}.\n`);
        writeFileSync(join(project, "Knowledge", "search-note.md"), `# Project note\n\nThe project search word is ${PROJECT_WORD}.\n`);

        await driver.click(projectItem(PROJECT));
        await driver.click(tab("Search"));
        const inProject = await search(driver, PROJECT_WORD);
        if (!inProject.includes("search-note.md")) {
          throw new Error(`searching ${PROJECT} for ${PROJECT_WORD} did not find search-note.md (hits: ${inProject.join(", ") || "none"})`);
        }
        const baseFromProject = await search(driver, BASE_WORD);
        if (!baseFromProject.includes("search-base.md")) {
          throw new Error(`searching ${PROJECT} for ${BASE_WORD} did not find Base's search-base.md (hits: ${baseFromProject.join(", ") || "none"})`);
        }

        await driver.click("//nav//*[normalize-space()='Whole workspace']");
        await driver.click(tab("Search"));
        const inBase = await search(driver, BASE_WORD);
        if (!inBase.includes("search-base.md")) {
          throw new Error(`searching the whole workspace for ${BASE_WORD} did not find search-base.md (hits: ${inBase.join(", ") || "none"})`);
        }
        const projectFromBase = await search(driver, PROJECT_WORD);
        if (projectFromBase.length > 0) {
          throw new Error(`the whole workspace's search (Base only) found the project's note: ${projectFromBase.join(", ")}`);
        }
      },
    },
    {
      name: "Theme Light and Dark apply at once, each with its own colours",
      async run({ driver }) {
        await driver.select(THEME, "light");
        await until(async () => (await shown(driver)).theme === "light", async () => `Light did not apply: ${JSON.stringify(await shown(driver))}`);
        const light = await shown(driver);
        await driver.select(THEME, "dark");
        await until(async () => (await shown(driver)).theme === "dark", async () => `Dark did not apply: ${JSON.stringify(await shown(driver))}`);
        // Colours may fade over to the new theme; wait for them to differ.
        await until(
          async () => (await shown(driver)).background !== light.background,
          async () => `Light and Dark show the same background (${light.background})`,
        );
      },
    },
    {
      name: "The theme choice survives a restart, and System clears it",
      async run({ driver, restart }) {
        await driver.select(THEME, "dark");
        await until(async () => (await shown(driver)).theme === "dark", async () => `Dark did not apply: ${JSON.stringify(await shown(driver))}`);
        await restart();
        await driver.waitFor(THEME);
        await until(
          async () => {
            const now = await shown(driver);
            return now.theme === "dark" && now.chosen === "dark";
          },
          async () => `after a restart the theme is not Dark: ${JSON.stringify(await shown(driver))}`,
        );
        await driver.select(THEME, "system");
        await until(async () => (await shown(driver)).theme === null, async () => `System left a fixed theme: ${JSON.stringify(await shown(driver))}`);
        await restart();
        await driver.waitFor(THEME);
        await until(
          async () => {
            const now = await shown(driver);
            return now.theme === null && now.chosen === "system";
          },
          async () => `after a restart the theme is not System: ${JSON.stringify(await shown(driver))}`,
        );
      },
    },
  ],
};
