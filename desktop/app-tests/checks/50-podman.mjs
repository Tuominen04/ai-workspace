// Section 3 of the release checklist, with --podman only: with `runtime = "podman"`, a chat
// session starts Ollama as the ai-workspace-ollama container and ending the session stops it.
// Needs Podman, the Ollama image already pulled, and nothing else answering on port 11434
// (stop the installed Ollama first, or run with --stop-ollama). No model is needed; nothing is pulled. Runs with the
// real XDG_DATA_HOME, where Podman keeps its images, and deletes nothing.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Skip, ollamaAnswers, projectItem, until, workspaceWithProject } from "../support.mjs";
import { button, tab } from "../webdriver.mjs";

const PROJECT = "podman-test";
const CONTAINER = "ai-workspace-ollama";
const IMAGE = "docker.io/ollama/ollama:latest";

function podman(...args) {
  return execFileSync("podman", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function containerRunning() {
  try {
    return podman("ps", "--filter", `name=^${CONTAINER}$`, "--format", "{{.Names}}") === CONTAINER;
  } catch {
    return false;
  }
}

let ready = false;

export const group = {
  name: "Ollama in Podman",
  workspace: "podman-workspace",
  ownTrash: false,
  checks: [
    {
      name: "Starting a session starts the ai-workspace-ollama container",
      async run({ driver, run, options, ollama, onInterrupt }) {
        if (!options.podman) throw new Skip("run with --podman to include these");
        try {
          podman("--version");
        } catch {
          throw new Skip("Podman is not installed");
        }
        try {
          podman("image", "exists", IMAGE);
        } catch {
          throw new Skip(`the Ollama image is not pulled: \`podman pull ${IMAGE}\``);
        }
        // With --stop-ollama the runner stops the Ollama service here (and starts it again at
        // the end); otherwise it must already be stopped.
        if (ollama.managed) {
          ollama.stop();
          await until(async () => !(await ollamaAnswers()), () => "Ollama still answers after the service was stopped", 30_000);
        }
        // An Ollama the app started for an earlier group stops with that app; give it a moment.
        await until(async () => !(await ollamaAnswers()), () => "", 15_000).catch(() => {});
        if (await ollamaAnswers()) {
          throw new Skip(
            "another Ollama answers on port 11434: stop it first (`sudo systemctl stop ollama`), or run with --stop-ollama",
          );
        }
        if (containerRunning()) throw new Skip(`a ${CONTAINER} container is already running: stop it first`);

        await workspaceWithProject(driver, run, "podman-workspace", PROJECT);
        const settings = join(run.dir, "podman-workspace", "Config", "workspace.toml");
        // Initialize writes `runtime = "ollama"`; change it (a second `runtime` line would make
        // the file invalid), or add the line above any [table] when it is missing.
        const text = readFileSync(settings, "utf8");
        writeFileSync(
          settings,
          /^runtime\s*=.*$/m.test(text) ? text.replace(/^runtime\s*=.*$/m, 'runtime = "podman"') : `runtime = "podman"\n${text}`,
        );
        await driver.click(button("Refresh"));
        await driver.click(projectItem(PROJECT));
        await driver.click(tab("Chat"));
        // If the run is cut short, the app cannot stop its container; the runner does.
        onInterrupt(() => {
          if (containerRunning()) podman("stop", "--time", "5", CONTAINER);
        });
        await driver.click(button(`Start session in ${PROJECT}`));
        await driver.waitForText(`Started Ollama in the ${CONTAINER} container`, { timeout: 180_000 });
        await until(() => containerRunning(), () => `podman ps does not list ${CONTAINER}`);
        ready = true;
      },
    },
    {
      name: "Ending the session stops and removes the container",
      async run({ driver }) {
        if (!ready) throw new Skip("no Podman session (see the check above)");
        await driver.click(button("End session"));
        await until(() => !containerRunning(), () => `${CONTAINER} is still running after the session ended`, 60_000);
      },
    },
  ],
};
