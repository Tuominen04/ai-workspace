// Section 3 of the release checklist, with --podman only: with `runtime = "podman"`, a missing
// image is named with the command that downloads it (and nothing is pulled); a chat session
// starts Ollama as the ai-workspace-ollama container, answers in it when it has the model, and
// ending the session stops the container while its volume (the models) stays; and a container
// someone else started is used and left running. Needs Podman, the Ollama image already pulled,
// and nothing else answering on port 11434 (stop the installed Ollama first, or run with
// --stop-ollama). Runs with the real XDG_DATA_HOME, where Podman keeps its images. Nothing is
// pulled; the only thing removed is the container the last check starts itself.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WINDOWS } from "../platform.mjs";
import { Skip, ask, ollamaAnswers, projectItem, setModel, until, workspaceWithProject } from "../support.mjs";
import { button, tab } from "../webdriver.mjs";

const PROJECT = "podman-test";
const CONTAINER = "ai-workspace-ollama";
const VOLUME = "ai-workspace-ollama";
const IMAGE = "docker.io/ollama/ollama:latest";
// An image name no registry has, so the missing-image check cannot pull anything.
const MISSING_IMAGE = "localhost/ai-workspace-release-tests/no-such-image:none";

function podman(...args) {
  return execFileSync("podman", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function succeeds(...args) {
  try {
    podman(...args);
    return true;
  } catch {
    return false;
  }
}

function containerRunning() {
  try {
    return podman("ps", "--filter", `name=^${CONTAINER}$`, "--format", "{{.Names}}") === CONTAINER;
  } catch {
    return false;
  }
}

function settingsFile(run) {
  return join(run.dir, "podman-workspace", "Config", "workspace.toml");
}

/** Sets `runtime = "podman"` and, when given, the image in [podman]. Initialize writes
 * `runtime = "ollama"` and a [podman] table; a second `runtime` line would make the file invalid. */
function writeSettings(run, image) {
  let text = readFileSync(settingsFile(run), "utf8");
  text = /^runtime\s*=.*$/m.test(text) ? text.replace(/^runtime\s*=.*$/m, 'runtime = "podman"') : `runtime = "podman"\n${text}`;
  text = text.replace(/^image\s*=.*\n?/m, "");
  if (image) {
    const line = `image = ${JSON.stringify(image)}\n`;
    text = /^\[podman\]\s*$/m.test(text) ? text.replace(/^\[podman\]\s*$\n?/m, (table) => `${table.trimEnd()}\n${line}`) : `${text.trimEnd()}\n\n[podman]\n${line}`;
  }
  writeFileSync(settingsFile(run), text);
}

async function startSession(driver) {
  await driver.click(button("Refresh"));
  await driver.click(projectItem(PROJECT));
  await driver.click(tab("Chat"));
  await driver.click(button(`Start session in ${PROJECT}`));
}

async function endSession(driver) {
  await driver.click(button("End session"));
  // After an answered chat, ending offers a note; leave without one.
  await driver.click(button("End without a note"), { timeout: 3000 }).catch(() => {});
}

let prepared = false;
let ready = false;

export const group = {
  name: "Ollama in Podman",
  workspace: "podman-workspace",
  ownData: false,
  // The app refuses runtime = "podman" on Windows, where Podman needs a virtual machine.
  skip: () => (WINDOWS ? "Ollama in Podman is Linux only; the app does not run it on Windows (ADR-0020)" : null),
  checks: [
    {
      name: "A missing Ollama image is named with the command that downloads it, and nothing is pulled",
      async run({ driver, run, options, ollama }) {
        if (!options.podman) throw new Skip("run with --podman to include these");
        if (!succeeds("--version")) throw new Skip("Podman is not installed");
        if (!succeeds("image", "exists", IMAGE)) throw new Skip(`the Ollama image is not pulled: \`podman pull ${IMAGE}\``);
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
        if (options.model) await setModel(driver, PROJECT, options.model);
        prepared = true;

        writeSettings(run, MISSING_IMAGE);
        await startSession(driver);
        await driver.waitForText(`The Ollama image ${MISSING_IMAGE} is not downloaded`, { timeout: 60_000 });
        await driver.waitForText(`podman pull ${MISSING_IMAGE}`);
        await endSession(driver);
        if (succeeds("image", "exists", MISSING_IMAGE)) throw new Error(`${MISSING_IMAGE} was pulled`);
        if (containerRunning()) throw new Error(`${CONTAINER} runs although its image is missing`);
      },
    },
    {
      name: "Starting a session starts the ai-workspace-ollama container",
      async run({ driver, run, onInterrupt }) {
        if (!prepared) throw new Skip("Podman is not ready (see the check above)");
        writeSettings(run, null);
        // If the run is cut short, the app cannot stop its container; the runner does.
        onInterrupt(() => {
          if (containerRunning()) podman("stop", "--time", "5", CONTAINER);
        });
        await startSession(driver);
        await driver.waitForText(`Started Ollama in the ${CONTAINER} container`, { timeout: 180_000 });
        await until(() => containerRunning(), () => `podman ps does not list ${CONTAINER}`);
        ready = true;
      },
    },
    {
      name: "A chat in the container answers",
      async run({ driver, options }) {
        if (!ready) throw new Skip("no Podman session (see the check above)");
        if (!options.model) throw new Skip("no --model given");
        const response = await fetch("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(5000) });
        const names = (await response.json()).models.map((model) => model.name);
        const wanted = options.model.includes(":") ? options.model : `${options.model}:latest`;
        if (!names.includes(wanted)) {
          throw new Skip(`the container has no ${options.model}: \`podman exec ${CONTAINER} ollama pull ${options.model}\` while it runs`);
        }
        await driver.waitFor('[aria-label="Message"]', { timeout: 60_000 });
        const reply = await ask(driver, "Say hello in one word.");
        if (reply.trim() === "") throw new Error("the reply is empty");
      },
    },
    {
      name: "Ending the session stops and removes the container, and keeps its volume",
      async run({ driver }) {
        if (!ready) throw new Skip("no Podman session (see the check above)");
        await endSession(driver);
        await until(() => !containerRunning(), () => `${CONTAINER} is still running after the session ended`, 60_000);
        await until(
          () => !succeeds("container", "exists", CONTAINER),
          () => `the stopped ${CONTAINER} container was not removed`,
          30_000,
        );
        if (!succeeds("volume", "exists", VOLUME)) throw new Error(`the ${VOLUME} volume (the models) is gone`);
      },
    },
    {
      name: "An ai-workspace-ollama container someone else started is used and left running",
      async run({ driver, onInterrupt }) {
        if (!prepared) throw new Skip("Podman is not ready (see the check above)");
        if (containerRunning() || (await ollamaAnswers())) throw new Skip("something already answers on port 11434");
        if (succeeds("container", "exists", CONTAINER)) throw new Skip(`a stopped ${CONTAINER} container exists: remove it first`);
        // As a person would start it, with Ollama's own calls to ollama.com off as the user
        // guide says (ADR-0019); --rm removes it once this check stops it.
        const volume = `${VOLUME}:/root/.ollama`;
        podman("run", "-d", "--rm", "--pull=never", "--name", CONTAINER, "-p", "127.0.0.1:11434:11434", "-v", volume, "--env", "OLLAMA_NO_CLOUD=1", IMAGE);
        const stopOurs = () => {
          if (succeeds("container", "exists", CONTAINER)) podman("stop", "--time", "5", CONTAINER);
        };
        onInterrupt(stopOurs);
        try {
          await until(() => ollamaAnswers(), () => `the ${CONTAINER} container started here does not answer`, 60_000);
          await startSession(driver);
          await driver.waitForText(`Using Ollama in the ${CONTAINER} container, which was already running (it is left running)`, {
            timeout: 60_000,
          });
          await endSession(driver);
          await driver.waitFor(button(`Start session in ${PROJECT}`));
          await new Promise((resolve) => setTimeout(resolve, 3000));
          if (!containerRunning()) throw new Error(`the app stopped the ${CONTAINER} container it did not start`);
        } finally {
          stopOurs();
        }
      },
    },
  ],
};
