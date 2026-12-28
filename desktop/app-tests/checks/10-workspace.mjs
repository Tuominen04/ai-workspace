// Section 1 and 5 of the release checklist: the app with no workspace, Initialize, choosing
// the workspace folder, and creating a project. Runs in the run's own settings folder, so
// the person's real workspace and settings are never seen.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { projectItem } from "../support.mjs";
import { button, tab } from "../webdriver.mjs";

const STANDARD = ["Base", "Projects", "Cache", "Logs", join("Config", "workspace.toml")];

function missing(folder) {
  return STANDARD.filter((part) => !existsSync(join(folder, part)));
}

async function waitForFolders(folder, timeout = 15_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (missing(folder).length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${folder} is missing ${missing(folder).join(", ")}`);
}

export const group = {
  name: "Workspace",
  // The delete checks need their own Trash and data folder; these do not.
  ownData: false,
  checks: [
    {
      name: "With no workspace yet, the app says so for the chosen folder",
      async run({ driver, run }) {
        await driver.waitFor('[aria-label="No workspace"]');
        await driver.waitForText(run.workspace);
        await driver.waitForText("Chosen by user config file");
        if (existsSync(run.workspace)) {
          throw new Error(`${run.workspace} exists before Initialize: reading created it`);
        }
      },
    },
    {
      name: "Initialize the workspace creates the standard folders",
      async run({ driver, run }) {
        await driver.click(button("Initialize the workspace"));
        await waitForFolders(run.workspace);
        await driver.click(tab("Overview"));
        await driver.waitForText("Projects");
      },
    },
    {
      name: "Creating a project makes its folder and lists it",
      async run({ driver, run }) {
        await driver.click(button("+ New project"));
        await driver.type('[aria-label="Project name"]', "Release Test");
        await driver.type('[aria-label="Project description"]', "Made by the release tests");
        await driver.click(button("Create"));
        const folder = join(run.workspace, "Projects", "release-test");
        const until = Date.now() + 15_000;
        while (!existsSync(join(folder, "project.toml"))) {
          if (Date.now() > until) throw new Error(`${folder}/project.toml was not created`);
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        await driver.waitFor(projectItem("release-test"));
      },
    },
    {
      name: "Choosing another workspace folder on Configuration uses it and remembers it",
      async run({ driver, run }) {
        const other = join(run.dir, "workspace-2");
        mkdirSync(other, { recursive: true });
        await driver.click("//nav//*[normalize-space()='Whole workspace']");
        await driver.click(tab("Configuration"));
        await driver.type('[aria-label="New workspace folder"]', other);
        await driver.click(button("Use this folder"));
        await driver.waitForText(`Workspace folder set to ${other}`);
        const settings = readFileSync(join(run.config, "ai-workspace", "config.toml"), "utf8");
        if (!settings.includes(other)) {
          throw new Error(`the settings file does not name ${other}:\n${settings}`);
        }
        await driver.click(button("Initialize the workspace"));
        await waitForFolders(other);
      },
    },
  ],
};
