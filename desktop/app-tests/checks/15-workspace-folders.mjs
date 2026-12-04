// The checklist's workspace-folder steps: an older workspace (the 1.0 one the core's format
// tests read, copied into the run folder; the fixture itself is never changed) opens and
// validates, and with AI_WORKSPACE_HOME set, Configuration says the variable decides and
// Switch now goes to the saved folder. The app starts with AI_WORKSPACE_HOME naming the copy
// and the run's settings naming another folder.

import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { projectItem, until } from "../support.mjs";
import { button, tab } from "../webdriver.mjs";

const FIXTURE = fileURLToPath(new URL("../../../crates/ai-workspace-core/tests/fixtures/workspace-1.0", import.meta.url));
const OLDER = "older-workspace";
const SAVED = "saved-workspace";

export const group = {
  name: "Workspace folders",
  workspace: SAVED,
  ownData: false,
  prepare({ run }) {
    if (!existsSync(FIXTURE)) throw new Error(`the 1.0 workspace is missing: ${FIXTURE}`);
    cpSync(FIXTURE, join(run.dir, OLDER), { recursive: true });
  },
  env: ({ run }) => ({ AI_WORKSPACE_HOME: join(run.dir, OLDER) }),
  checks: [
    {
      name: "A workspace written by 1.0 opens with its projects, archived project and notes, and validates",
      async run({ driver }) {
        await driver.waitFor(projectItem("home-lab"));
        await driver.waitFor("//button[normalize-space()='Archived (1)']");
        await driver.click(projectItem("home-lab"));
        await driver.click(tab("Overview"));
        await driver.waitForText("Router and network notes");
        await driver.waitForText("qwen3:8b");
        await driver.click("//nav//*[normalize-space()='Whole workspace']");
        await driver.click(tab("Validation"));
        await driver.waitForText("Pass —");
      },
    },
    {
      name: "With AI_WORKSPACE_HOME set, Configuration says the variable decides, and Switch now uses the saved folder",
      async run({ driver, run }) {
        const older = join(run.dir, OLDER);
        const saved = join(run.dir, SAVED);
        await driver.click("//nav//*[normalize-space()='Whole workspace']");
        await driver.click(tab("Configuration"));
        await driver.waitFor('[aria-label="Variable decides"]');
        await driver.waitForText(`AI_WORKSPACE_HOME is set to ${older} and decides the folder`);
        await driver.waitForText(`Your saved folder is ${saved}`);
        await driver.click(button("Switch now"));
        // The saved folder does not exist yet: the app now names it (as switched to, or as the
        // folder with no workspace yet), and the 1.0 workspace's projects are gone from the list.
        await until(
          async () => {
            const text = await driver.pageText();
            return text.includes(saved) && (text.includes(`Now using ${saved}`) || text.includes("No workspace"));
          },
          async () => `the window does not say it now uses ${saved}:\n${await driver.pageText()}`,
        );
        await until(
          async () => (await driver.findAll(projectItem("home-lab"))).length === 0,
          () => "home-lab from the 1.0 workspace is still listed after Switch now",
        );
      },
    },
  ],
};
