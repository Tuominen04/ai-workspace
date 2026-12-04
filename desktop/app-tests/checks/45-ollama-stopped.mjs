// The checklist's "Ollama stopped answering" step, with --stop-ollama only: a chat answers,
// then the Ollama service is stopped, and the next message must say Ollama stopped answering
// rather than hang or show a status code. The runner stops the service with sudo and always
// starts it again at the end. Needs --model too.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Skip, ask, needModelIn, ollamaAnswers, setModel, until, workspaceWithProject } from "../support.mjs";
import { button, tab } from "../webdriver.mjs";

const PROJECT = "stopped-test";

export const group = {
  name: "Ollama stopped mid-chat",
  workspace: "stopped-workspace",
  ownTrash: false,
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
        await until(async () => !(await ollamaAnswers()), () => "Ollama still answers after the service was stopped", 30_000);
        await driver.type('[aria-label="Message"]', "Are you still there?");
        await driver.click(".composer button[type=submit]");
        await driver.waitForText("Ollama stopped answering on 127.0.0.1:11434", { timeout: 120_000 });
        await driver.click(button("End session"));
        // With an answered chat, ending offers a note; leave without one.
        await driver.click(button("End without a note")).catch(() => {});
      },
    },
  ],
};
