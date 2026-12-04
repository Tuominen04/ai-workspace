// Sections 2 and 5 of the release checklist with the installed Ollama: a chat that uses a
// project note, grants and revokes following into the context list, the secret block list,
// and the session note offered when the session ends after an answer. Needs
// --model and a running Ollama that has it; otherwise these are skipped. Nothing is pulled.

import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Skip } from "../support.mjs";
import { button, sleep, tab } from "../webdriver.mjs";

const OLLAMA = "http://127.0.0.1:11434";
const CODEWORD = "PELICAN-7";
const PROJECT = "chat-test";

/** Skips unless Ollama answers and has the model; returns the model's name. */
async function needModel(options) {
  if (!options.model) throw new Skip("no --model given");
  let names;
  try {
    const response = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(3000) });
    names = (await response.json()).models.map((model) => model.name);
  } catch {
    throw new Skip(`Ollama is not answering on ${OLLAMA}: start it (or install it) and run again`);
  }
  const wanted = options.model.includes(":") ? options.model : `${options.model}:latest`;
  if (!names.includes(wanted)) throw new Skip(`Ollama does not have ${options.model}: \`ollama pull ${options.model}\``);
  return options.model;
}

async function until(test, message, timeout = 15_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await test()) return;
    await sleep(250);
  }
  throw new Error(await message());
}

function context(driver) {
  return driver.textOf("details.context");
}

/** Sends a message and returns the finished reply's text. */
async function ask(driver, text) {
  const before = (await driver.findAll(".line.ai:not(.streaming):not(.thinking)")).length;
  await driver.type('[aria-label="Message"]', text);
  await driver.click(".composer button[type=submit]");
  // A small model on a CPU can take minutes; wait for the reply to finish, not a fixed time.
  await until(
    async () => (await driver.findAll(".line.ai:not(.streaming):not(.thinking)")).length > before,
    () => "no reply arrived within 5 minutes",
    300_000,
  );
  const replies = await driver.call("POST", driver.s("/execute/sync"), {
    script: "return [...document.querySelectorAll('.line.ai:not(.streaming):not(.thinking)')].map((e) => e.textContent);",
    args: [],
  });
  return replies[replies.length - 1];
}

let ready = false;

export const group = {
  name: "Chat",
  workspace: "chat-workspace",
  ownTrash: false,
  checks: [
    {
      name: "A chat session in a project with a note and the model set",
      async run({ driver, run, options }) {
        const model = await needModel(options);
        const workspace = join(run.dir, "chat-workspace");
        await driver.click(button("Initialize the workspace"));
        await until(() => existsSync(join(workspace, "Config", "workspace.toml")), () => `${workspace} was not initialized`);
        await driver.click(button("+ New project"));
        await driver.type('[aria-label="Project name"]', "Chat Test");
        await driver.click(button("Create"));
        const knowledge = join(workspace, "Projects", PROJECT, "Knowledge");
        await until(() => existsSync(knowledge), () => `${knowledge} was not created`);
        writeFileSync(join(knowledge, "release-note.md"), `# Release note\n\nThe release test codeword is ${CODEWORD}.\n`);
        // A name the secret block list must keep out of the context.
        writeFileSync(join(knowledge, "api-token.md"), "# Not for the model\n\nThis file must never reach the model.\n");
        await driver.click(`//nav[@aria-label='Projects']//button[normalize-space()='${PROJECT}']`);
        await driver.click(tab("Overview"));
        await driver.click(button("Change"));
        await driver.type('[aria-label="Model name"]', model);
        await driver.click(button("Save"));
        await driver.click(tab("Chat"));
        await driver.click(button(`Start session in ${PROJECT}`), { timeout: 60_000 });
        await driver.waitFor('[aria-label="Message"]', { timeout: 120_000 });
        ready = true;
      },
    },
    {
      name: "The context list shows the note, and a secret-looking file only as skipped",
      async run({ driver }) {
        if (!ready) throw new Skip("no chat session (see the check above)");
        const listed = await context(driver);
        if (!listed.includes("release-note.md")) throw new Error(`release-note.md is not in the context list:\n${listed}`);
        const skipped = listed.split("Skipped (names look like secrets)")[1] ?? "";
        if (!skipped.includes("api-token.md")) {
          throw new Error(`api-token.md is not listed as skipped:\n${listed}`);
        }
        const used = listed.split("Skipped (names look like secrets)")[0];
        if (used.includes("api-token.md")) throw new Error(`api-token.md is listed as context:\n${listed}`);
      },
    },
    {
      name: "The model answers from the project note",
      async run({ driver }) {
        if (!ready) throw new Skip("no chat session (see the check above)");
        const reply = await ask(driver, "What is the release test codeword in my notes? Answer with the codeword only.");
        if (!reply.toUpperCase().includes(CODEWORD)) {
          throw new Error(`the reply does not give ${CODEWORD} (a small model may miss it; try a larger --model):\n${reply}`);
        }
      },
    },
    {
      name: "Granting a folder adds it to the context list, and revoking removes it",
      async run({ driver, run }) {
        if (!ready) throw new Skip("no chat session (see the check above)");
        const folder = join(run.dir, "granted-folder");
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, "granted-note.md"), "# Granted\n\nA note from a granted folder.\n");
        await driver.click(tab("Permissions"));
        await driver.type('[aria-label="Path to grant"]', folder);
        await driver.click(button("Grant"));
        await driver.waitFor(`[aria-label="Revoke ${folder}"]`);
        await driver.click(tab("Chat"));
        await until(
          async () => (await context(driver)).includes("granted-note.md"),
          async () => `granted-note.md is not in the context list after the grant:\n${await context(driver)}`,
        );
        await driver.click(tab("Permissions"));
        await driver.click(`[aria-label="Revoke ${folder}"]`);
        await driver.click(tab("Chat"));
        await until(
          async () => !(await context(driver)).includes("granted-note.md"),
          async () => `granted-note.md is still in the context list after the revoke:\n${await context(driver)}`,
        );
      },
    },
    {
      // Closing the window itself is a manual check: WebDriver's close destroys the window
      // without the close request the app answers with this same prompt.
      name: "Ending the session after an answer offers a note, and Save note and end writes it",
      async run({ driver, run }) {
        if (!ready) throw new Skip("no chat session (see the check above)");
        const sessionFolder = join(run.dir, "chat-workspace", "Projects", PROJECT, "Session");
        const notes = () =>
          existsSync(sessionFolder) ? readdirSync(sessionFolder).filter((name) => name.startsWith("session-note-")) : [];
        await driver.click(button("End session"));
        await driver.waitFor('[aria-label="End session"][role="group"]');
        await driver.click(button("Draft a note"));
        // The model writes the draft; a small model on a CPU can take minutes.
        await driver.waitFor('[aria-label="Session note"]', { timeout: 300_000 });
        await driver.click(button("Save note and end"));
        await until(
          () => notes().length > 0,
          () => `no session note in ${sessionFolder}`,
        );
        await driver.waitFor(button(`Start session in ${PROJECT}`));
      },
    },
  ],
};
