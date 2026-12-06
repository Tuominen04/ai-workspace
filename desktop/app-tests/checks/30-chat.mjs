// Sections 2 and 5 of the release checklist with the installed Ollama: a chat that uses a
// project note, its formatting and links, the chat kept while switching tabs, grants and
// revokes following into the context list, the secret block list,
// and the session note offered when the session ends after an answer. Needs
// --model and a running Ollama that has it; otherwise these are skipped. Nothing is pulled.

import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Skip, ask, needModelIn, needOllama, until } from "../support.mjs";
import { button, tab } from "../webdriver.mjs";

const CODEWORD = "PELICAN-7";
// The address the formatting check asks the model to link to.
const LINK = "https://example.com/release-test";
// A finished reply, as support.mjs's ask() waits for it.
const REPLY = ".line.ai:not(.streaming):not(.thinking)";
const PROJECT = "chat-test";

function context(driver) {
  return driver.textOf("details.context");
}

let ready = false;

export const group = {
  name: "Chat",
  workspace: "chat-workspace",
  ownData: false,
  checks: [
    {
      name: "A chat session in a project with a note and the model set",
      async run({ driver, run, options }) {
        if (!options.model) throw new Skip("no --model given");
        const model = options.model;
        const wasRunning = await needOllama();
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
        await needModelIn(options, wasRunning);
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
      name: "A reply's formatting renders (a list and a table), and a link is shown only as text",
      async run({ driver }) {
        if (!ready) throw new Skip("no chat session (see the check above)");
        const lastReply = () =>
          driver.execute(`
            const replies = document.querySelectorAll(${JSON.stringify(REPLY)});
            const last = replies[replies.length - 1];
            return {
              lists: last.querySelectorAll("ul, ol").length,
              tables: last.querySelectorAll("table").length,
              anchors: last.querySelectorAll("a").length,
              links: [...last.querySelectorAll(".md-link")].map((e) => e.textContent),
              html: last.innerHTML.slice(0, 2000),
            };`);
        const hint = "if the model left it out, a larger --model follows the request better";

        await ask(
          driver,
          "Answer in Markdown only, with no other text: a bulleted list of three fruits, then a table with the columns Fruit and Colour for those fruits.",
        );
        const formatted = await lastReply();
        const missing = [];
        if (formatted.lists === 0) missing.push("no list");
        if (formatted.tables === 0) missing.push("no table");
        if (missing.length > 0) throw new Error(`the reply shows ${missing.join(" and ")} (${hint}). The reply:\n${formatted.html}`);

        // The link on its own, so a small model is not asked for too much at once.
        await ask(driver, `Reply with exactly this Markdown link and nothing else: [release test](${LINK})`);
        const linked = await lastReply();
        if (linked.anchors > 0) throw new Error(`the reply has ${linked.anchors} clickable link(s):\n${linked.html}`);
        if (linked.links.length === 0) throw new Error(`the reply shows no link (${hint}). The reply:\n${linked.html}`);
        // A link is shown as its text and, in brackets, its address: compare the address exactly.
        const addresses = linked.links.map((text) => text.trim().match(/\(([^()\s]+)\)$/)?.[1] ?? text.trim());
        if (!addresses.some((address) => address === LINK)) {
          throw new Error(`the link's address is not shown with it: ${linked.links.join(" | ")}`);
        }
      },
    },
    {
      name: "Switching to another tab, to Whole workspace and back keeps the chat",
      async run({ driver }) {
        if (!ready) throw new Skip("no chat session (see the check above)");
        const replies = () =>
          driver.execute(`return [...document.querySelectorAll(${JSON.stringify(REPLY)})].map((e) => e.textContent);`);
        const before = await replies();
        await driver.click(tab("Overview"));
        await driver.click("//nav//*[normalize-space()='Whole workspace']");
        await driver.click(tab("Validation"));
        await driver.click(`//nav[@aria-label='Projects']//button[normalize-space()='${PROJECT}']`);
        await driver.click(tab("Chat"));
        await driver.waitFor('[aria-label="Message"]');
        const after = await replies();
        if (before.length === 0 || JSON.stringify(after) !== JSON.stringify(before)) {
          throw new Error(`the chat's replies changed on switching: ${before.length} before, ${after.length} after`);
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
        // A Windows path has backslashes, which are escapes inside a CSS string.
        const revoke = `[aria-label="${`Revoke ${folder}`.replace(/[\\"]/g, "\\$&")}"]`;
        await driver.waitFor(revoke);
        await driver.click(tab("Chat"));
        await until(
          async () => (await context(driver)).includes("granted-note.md"),
          async () => `granted-note.md is not in the context list after the grant:\n${await context(driver)}`,
        );
        await driver.click(tab("Permissions"));
        await driver.click(revoke);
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
