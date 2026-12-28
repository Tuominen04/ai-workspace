// The checklist's "Ollama stopped answering" step, with --stop-ollama only: a chat answers,
// then Ollama is stopped, and the next message must say Ollama stopped answering rather than
// hang or show a status code. The runner stops the service with sudo (on Windows it quits
// Ollama for Windows' tray app) and always starts it again at the end. Needs --model too.
// Then, with Ollama still stopped, the app starts its own Ollama for a session and stops it,
// with its model runners, when it closes.

import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WINDOWS, ollamaProcesses, running } from "../platform.mjs";
import {
  Skip,
  ask,
  needModelIn,
  ollamaAnswers,
  ollamaInstalled,
  projectItem,
  quitApp,
  setModel,
  until,
  workspaceWithProject,
} from "../support.mjs";
import { button, tab } from "../webdriver.mjs";

const PROJECT = "stopped-test";

export const group = {
  name: "Ollama stopped mid-chat",
  workspace: "stopped-workspace",
  ownData: false,
  checks: [
    {
      name: "When Ollama stops during a chat, the next message says it stopped answering",
      async run({ driver, run, options, ollama }) {
        if (!ollama.managed) throw new Skip(ollama.reason);
        if (!options.model) throw new Skip("no --model given");
        const model = options.model;
        const project = await workspaceWithProject(driver, run, "stopped-workspace", PROJECT);
        writeFileSync(join(project, "Knowledge", "note.md"), "# Note\n\nA short note.\n");
        await setModel(driver, PROJECT, model);
        await driver.click(tab("Chat"));
        await driver.click(button(`Start session in ${PROJECT}`), { timeout: 60_000 });
        await driver.waitFor('[aria-label="Message"]', { timeout: 120_000 });
        await needModelIn(options, true);
        await ask(driver, "Say hello in one word.");
        ollama.stop();
        await until(async () => !(await ollamaAnswers()), () => "Ollama still answers after it was stopped", 30_000);
        await driver.type('[aria-label="Message"]', "Are you still there?");
        await driver.click(".composer button[type=submit]");
        await driver.waitForText("Ollama stopped answering on 127.0.0.1:11434", { timeout: 120_000 });
        await driver.click(button("End session"));
        // With an answered chat, ending offers a note; leave without one.
        await driver.click(button("End without a note")).catch(() => {});
      },
    },
    {
      name: "With no Ollama running, the app starts its own, explains an empty model list, and stops it when closed",
      async run({ driver, run, app, ollama }) {
        if (!ollamaInstalled()) throw new Skip("Ollama is not installed, so the app cannot start it");
        if (ollama.managed) {
          ollama.stop();
          await until(async () => !(await ollamaAnswers()), () => "Ollama still answers after it was stopped", 30_000);
        }
        if (await ollamaAnswers()) throw new Skip(`Ollama is running: ${ollama.reason}`);
        const before = new Set(ollamaProcesses());
        // The check above may have been skipped before it made the workspace.
        const project = join(run.dir, "stopped-workspace", "Projects", PROJECT);
        if (!existsSync(join(project, "project.toml"))) await workspaceWithProject(driver, run, "stopped-workspace", PROJECT);

        await driver.click(projectItem(PROJECT));
        await driver.click(tab("Chat"));
        await driver.click(button(`Start session in ${PROJECT}`), { timeout: 60_000 });
        await driver.waitForText("Started Ollama for this session", { timeout: 120_000 });
        if (!(await ollamaAnswers())) throw new Error("the app said it started Ollama, but nothing answers on 127.0.0.1:11434");

        // An empty model list is explained with this system's places: on Linux its own Ollama
        // keeps its models in ~/.ollama/models, apart from the service's.
        await driver.click(tab("Overview"));
        await driver.click(button("Change"));
        let listed = false;
        await until(async () => (listed = (await driver.pageText()).includes("Installed in Ollama:")), () => "", 5_000).catch(() => {});
        if (!listed) {
          await driver.waitForText("Ollama did not list any models");
          await driver.click('[aria-label="Where are my models?"]');
          await driver.waitFor('[aria-label="Where your models are"]');
          if (WINDOWS) {
            await driver.waitForText("%USERPROFILE%\\.ollama\\models");
          } else {
            await driver.waitForText("/usr/share/ollama/.ollama/models");
            await driver.waitForText("~/.ollama/models");
          }
        }
        await driver.click(button("Cancel"));

        // Closing the app stops the Ollama it started.
        const started = ollamaProcesses().filter((pid) => !before.has(pid));
        if (started.length === 0) throw new Error("no new ollama process is running while the app's session is open");
        await quitApp(driver);
        await until(
          () => !started.some(running),
          () => `ollama (pid ${started.filter(running).join(", ")}) is still running after the app closed`,
          30_000,
        );
        await driver.quit();
        await driver.start(app);
      },
    },
  ],
};
