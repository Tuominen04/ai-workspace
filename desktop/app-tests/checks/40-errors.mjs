// The checklist's "plain messages" steps: a project whose model Ollama does not have gets a
// message naming the model and the command that downloads it, at the start of the session
// and on sending. Needs a running Ollama (any models); nothing is pulled.
//
// A stopped Ollama mid-chat stays a manual check: it would mean stopping the person's own
// Ollama service, which needs root.

import { Skip, ollamaAnswers, setModel, workspaceWithProject } from "../support.mjs";
import { button, tab } from "../webdriver.mjs";

const PROJECT = "errors-test";
// A name no Ollama has.
const MISSING = "release-tests-no-such-model";

export const group = {
  name: "Error messages",
  workspace: "errors-workspace",
  ownTrash: false,
  checks: [
    {
      name: "A model Ollama does not have is named, with the command that downloads it",
      async run({ driver, run }) {
        if (!(await ollamaAnswers())) {
          throw new Skip("Ollama is not answering on http://127.0.0.1:11434: start it and run again");
        }
        await workspaceWithProject(driver, run, "errors-workspace", PROJECT);
        await setModel(driver, PROJECT, MISSING);
        await driver.click(tab("Chat"));
        await driver.click(button(`Start session in ${PROJECT}`));
        await driver.waitForText(`the model '${MISSING}' is not installed in Ollama`, { timeout: 120_000 });
        await driver.waitForText(`ollama pull ${MISSING}`);
        // Sending a message says the same, rather than failing silently or with a status code.
        await driver.type('[aria-label="Message"]', "hello");
        await driver.click(".composer button[type=submit]");
        await driver.waitForText(`No answer: the model '${MISSING}' is not installed in Ollama`, { timeout: 60_000 });
        await driver.click(button("End session"));
      },
    },
  ],
};
