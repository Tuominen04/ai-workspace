// The release tests (spec 011, ADR-0018): the release checklist's mechanical steps, run
// against the real app through WebDriver. Only on the maintainer's own machines, by name:
//
//   npm run app-tests -- --model qwen3:1.7b            the installed app (.rpm or .deb)
//   npm run app-tests -- --app ~/Downloads/ai-workspace-1.1.0-x86_64.AppImage
//   npm run app-tests -- --app ../target/release/ai-workspace --version 1.1.0
//   npm run app-tests -- workspace                     only the groups whose files match
//
// Options: --model <name>, --app <path>, --version <v>, --podman, --hidden (in Xvfb),
// --port <n> (tauri-driver's port, 4444), --stop-ollama (let the checks that need Ollama
// stopped stop the `ollama` system service with sudo; it is always started again). Each run writes to
// ~/ai-local/release/v<version>/run-<date>-<time>/ and never touches the real workspace,
// settings or Trash; nothing it did not create is deleted and nothing is downloaded. The app's
// connections are watched throughout (network.mjs). See README.md.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Driver, sleep } from "./webdriver.mjs";
import { Skip, quitApp } from "./support.mjs";
import { watchConnections } from "./network.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

if (process.env.CI) {
  console.error("The release tests run only on the maintainer's own machines, never in CI (ADR-0018).");
  process.exit(2);
}

const options = parse(process.argv.slice(2));
checkTools();
// Undo steps for a run cut short (Ctrl+C): a check registers one when it starts something the
// app would normally stop, such as the Podman container. Run before Ollama is started again.
const onInterrupt = [];
const ollama = ollamaService(options.stopOllama);
const app = findApp(options.app);
const version = options.version ?? findVersion(app, options.app !== undefined);
const run = makeRunFolder(version);

console.log(`App:     ${app}`);
console.log(`Version: ${version}`);
console.log(`Results: ${run.dir}\n`);

const groups = [];
for (const file of readdirSync(join(HERE, "checks")).filter((name) => name.endsWith(".mjs")).sort()) {
  if (options.only.length > 0 && !options.only.some((part) => file.includes(part))) continue;
  const { group } = await import(pathToFileURL(join(HERE, "checks", file)).href);
  groups.push(group);
}
if (groups.length === 0) {
  console.error(`No group in app-tests/checks matches ${options.only.join(", ")}.`);
  process.exit(1);
}

const results = [];
const network = watchConnections();
for (const group of groups) {
  console.log(`## ${group.name}`);
  // A group may start in a workspace folder of its own, set before the app starts, and may
  // prepare files (such as a workspace to open) first.
  if (group.workspace) setWorkspace(run, join(run.dir, group.workspace));
  if (group.prepare) group.prepare({ run, options });
  const env = { ...process.env, XDG_CONFIG_HOME: run.config, ...(group.env ? group.env({ run }) : {}) };
  // Its own data folder: the Trash of the delete checks, and the webview's storage (the theme).
  if (group.ownData) env.XDG_DATA_HOME = run.data;
  const driverProcess = await startTauriDriver(env);
  network.follow(driverProcess.pid);
  // Cut short, the app and tauri-driver are stopped too, before anything else is undone.
  const stopDriver = () => stop(driverProcess);
  onInterrupt.unshift(stopDriver);
  const driver = new Driver(`http://127.0.0.1:${options.port}`);
  try {
    await driver.start(app);
    for (const check of group.checks) {
      network.during(`${group.name}: ${check.name}`);
      const result = await runCheck(check, {
        driver,
        run,
        options,
        app,
        ollama,
        onInterrupt: (undo) => onInterrupt.push(undo),
        // Closes the app and starts it again, as a person quitting and reopening it.
        restart: async () => {
          await quitApp(driver);
          await driver.quit();
          await sleep(1000);
          await driver.start(app);
        },
      });
      results.push({ group: group.name, ...result });
    }
  } catch (error) {
    results.push({ group: group.name, name: "Starting the app", status: "failed", detail: error.message });
    console.log(`  FAILED  Starting the app: ${error.message}`);
  } finally {
    // Quit the app the normal way first, so it stops what it started (an Ollama, a container):
    // ending the WebDriver session alone kills it.
    await quitApp(driver).catch(() => {});
    await driver.quit();
    stop(driverProcess);
    onInterrupt.splice(onInterrupt.indexOf(stopDriver), 1);
    await sleep(500);
  }
}

const watched = network.finish();
results.push({ group: "Network", ...watched });
const shownStatus = { passed: "passed ", failed: "FAILED ", skipped: "skipped" }[watched.status];
console.log(`## Network\n  ${shownStatus} ${watched.name}${watched.detail ? `: ${watched.detail}` : ""}`);
ollama.restore();
writeReport(results);
process.exit(results.some((result) => result.status === "failed") ? 1 : 0);

async function runCheck(check, context) {
  try {
    await check.run(context);
    console.log(`  passed  ${check.name}`);
    return { name: check.name, status: "passed" };
  } catch (error) {
    if (error instanceof Skip) {
      console.log(`  skipped ${check.name}: ${error.message}`);
      return { name: check.name, status: "skipped", detail: error.message };
    }
    console.log(`  FAILED  ${check.name}: ${error.message}`);
    const evidence = await saveEvidence(check.name, context);
    return { name: check.name, status: "failed", detail: `${error.message}${evidence}` };
  }
}

/** On a failure, the window as it was: a screenshot and its text, next to the report. */
async function saveEvidence(name, { driver, run }) {
  const file = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  const saved = [];
  try {
    writeFileSync(join(run.dir, `${file}.png`), await driver.screenshot());
    saved.push(`${file}.png`);
  } catch {
    // No window to capture.
  }
  try {
    writeFileSync(join(run.dir, `${file}.txt`), String(await driver.pageText()));
    saved.push(`${file}.txt`);
  } catch {
    // No window to read.
  }
  return saved.length > 0 ? ` (see ${saved.join(", ")})` : "";
}

function parse(args) {
  const parsed = { only: [], podman: false, hidden: false, port: 4444 };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const value = () => {
      if (i + 1 >= args.length) usage(`${arg} needs a value`);
      return args[++i];
    };
    if (arg === "--model") parsed.model = value();
    else if (arg === "--app") parsed.app = value();
    else if (arg === "--version") parsed.version = value();
    else if (arg === "--port") parsed.port = Number(value());
    else if (arg === "--podman") parsed.podman = true;
    else if (arg === "--hidden") parsed.hidden = true;
    else if (arg === "--stop-ollama") parsed.stopOllama = true;
    else if (arg.startsWith("--")) usage(`unknown option ${arg}`);
    else parsed.only.push(arg);
  }
  return parsed;
}

function usage(problem) {
  console.error(`${problem}\nUsage: npm run app-tests -- [--model <name>] [--app <path>] [--version <v>] [--podman] [--stop-ollama] [--hidden] [--port <n>] [group...]`);
  process.exit(2);
}

/**
 * The `ollama` system service (Ollama's Linux installer sets it up), for the checks that need
 * Ollama stopped. Only with --stop-ollama, and only when the service is running: it is
 * stopped with sudo (which asks for the password in this terminal) and always started again,
 * after the run, a failure or Ctrl+C. Without --stop-ollama it is never touched.
 */
function ollamaService(allowed) {
  const isActive = () => {
    try {
      return execFileSync("systemctl", ["is-active", "ollama"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() === "active";
    } catch {
      return false;
    }
  };
  const running = allowed && isActive();
  let stopped = false;
  const service = {
    /** Whether the checks may stop Ollama: --stop-ollama, and the service is running. */
    managed: running,
    /** Why the checks may not, for their skip message. */
    reason: !allowed
      ? "run with --stop-ollama to let the tests stop the Ollama service"
      : "the `ollama` system service is not running (Ollama runs some other way); stop it yourself",
    get stopped() {
      return stopped;
    },
    stop() {
      if (!running || stopped) return;
      console.log("    Stopping the Ollama service for the next checks (sudo may ask for your password)…");
      execFileSync("sudo", ["systemctl", "stop", "ollama"], { stdio: "inherit" });
      stopped = true;
    },
    restore() {
      if (!stopped) return;
      console.log("\nStarting the Ollama service again (sudo may ask for your password)…");
      try {
        execFileSync("sudo", ["systemctl", "start", "ollama"], { stdio: "inherit" });
        stopped = false;
      } catch {
        console.error("Could not start Ollama again: run `sudo systemctl start ollama`.");
      }
    },
  };
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      for (const undo of onInterrupt) {
        try {
          undo();
        } catch {
          // Best effort: the next undo, and Ollama, still get their turn.
        }
      }
      service.restore();
      process.exit(130);
    });
  }
  return service;
}

function findApp(given) {
  if (given !== undefined) {
    const path = resolve(given.replace(/^~(?=\/)/, homedir()));
    if (!existsSync(path)) usage(`${path} does not exist`);
    return path;
  }
  try {
    return execFileSync("sh", ["-c", "command -v ai-workspace"], { encoding: "utf8" }).trim();
  } catch {
    usage("ai-workspace is not installed: install the package, or name the app with --app");
  }
}

function findVersion(path, given) {
  const appImage = basename(path).match(/^ai-workspace-(\d[\w.+-]*)-x86_64\.AppImage$/);
  if (appImage) return appImage[1];
  if (!given) {
    for (const [command, args] of [
      ["rpm", ["-q", "--queryformat", "%{VERSION}", "ai-workspace"]],
      ["dpkg-query", ["-W", "-f=${Version}", "ai-workspace"]],
    ]) {
      try {
        const found = execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
        if (found && !found.includes(" ")) return found;
      } catch {
        // Not this kind of system.
      }
    }
  }
  const cargo = readFileSync(join(HERE, "..", "..", "Cargo.toml"), "utf8");
  return cargo.match(/^version = "(.*)"/m)?.[1] ?? "unknown";
}

function makeRunFolder(forVersion) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const dir = join(homedir(), "ai-local", "release", `v${forVersion}`, `run-${stamp}`);
  const folders = { dir, workspace: join(dir, "workspace"), config: join(dir, "config"), data: join(dir, "data") };
  mkdirSync(join(folders.config, "ai-workspace"), { recursive: true });
  mkdirSync(folders.data, { recursive: true });
  setWorkspace(folders, folders.workspace);
  return folders;
}

/** The app's per-user settings, pointing at `folder`, which need not exist yet: the app then
 * starts with "no workspace", and never falls back to ~/AI-Workspace. */
function setWorkspace(folders, folder) {
  writeFileSync(join(folders.config, "ai-workspace", "config.toml"), `workspace_root = ${JSON.stringify(folder)}\n`);
}

/** Stops before anything is created when a tool the tests need is missing. */
function checkTools() {
  const tools = [
    ["tauri-driver", "install it with `cargo install tauri-driver --locked`"],
    [
      "WebKitWebDriver",
      "install WebKitGTK's WebDriver: `sudo dnf install webkitgtk6.0` on Fedora, `sudo apt install webkit2gtk-driver` on Ubuntu and Debian (see app-tests/README.md)",
    ],
  ];
  if (options.hidden) tools.push(["xvfb-run", "install Xvfb for --hidden (see app-tests/README.md)"]);
  let missing = false;
  for (const [tool, setup] of tools) {
    try {
      execFileSync("sh", ["-c", `command -v ${tool}`], { stdio: "ignore" });
    } catch {
      console.error(`${tool} was not found: ${setup}.`);
      missing = true;
    }
  }
  if (missing) process.exit(2);
}

async function startTauriDriver(env) {
  // tauri-driver hands the app to WebKitWebDriver on the next port. One left over from an
  // earlier run (cut short, or started by hand) would answer instead and start the app with
  // that run's settings.
  const nativePort = options.port + 1;
  for (const port of [options.port, nativePort]) {
    const taken = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(1000) }).then(
      () => true,
      () => false,
    );
    if (taken) {
      console.error(
        `Something already answers on port ${port}, probably tauri-driver or WebKitWebDriver from an earlier run: stop it (\`pkill -f WebKitWebDriver; pkill -f tauri-driver\`), or use --port.`,
      );
      process.exit(2);
    }
  }
  const command = options.hidden ? ["xvfb-run", "-a", "tauri-driver"] : ["tauri-driver"];
  const child = spawn(command[0], [...command.slice(1), "--port", String(options.port), "--native-port", String(nativePort)], {
    env,
    stdio: "ignore",
    detached: true,
  });
  const until = Date.now() + 15_000;
  while (Date.now() < until) {
    try {
      const response = await fetch(`http://127.0.0.1:${options.port}/status`);
      if (response.ok) return child;
    } catch {
      // Not listening yet.
    }
    await sleep(250);
  }
  stop(child);
  console.error(`tauri-driver did not start on port ${options.port}${options.hidden ? " (is xvfb-run installed?)" : ""}.`);
  process.exit(2);
}

function stop(child) {
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    // Already gone.
  }
}

function writeReport(all) {
  const machine = readOsName();
  const counts = ["passed", "failed", "skipped"].map((status) => `${all.filter((r) => r.status === status).length} ${status}`);
  const lines = [
    `# Release tests: v${version}`,
    "",
    `- Date: ${new Date().toISOString().replace("T", " ").slice(0, 16)} UTC`,
    `- Machine: ${machine} (${hostname()})`,
    `- App: ${app}`,
    `- Model: ${options.model ?? "none given"}`,
    `- Result: ${counts.join(", ")}`,
    "",
  ];
  let current = null;
  for (const result of all) {
    if (result.group !== current) {
      current = result.group;
      if (lines[lines.length - 1] !== "") lines.push("");
      lines.push(`## ${current}`, "");
    }
    const mark = result.status === "passed" ? "x" : " ";
    const detail = result.status === "passed" ? "" : ` — ${result.status}: ${result.detail}`;
    lines.push(`- [${mark}] ${result.name}${detail}`);
  }
  lines.push("");
  writeFileSync(join(run.dir, "report.md"), lines.join("\n"));
  console.log(`\n${counts.join(", ")}. Report: ${join(run.dir, "report.md")}`);
}

function readOsName() {
  try {
    return readFileSync("/etc/os-release", "utf8").match(/^PRETTY_NAME="?([^"\n]*)"?/m)?.[1] ?? "Linux";
  } catch {
    return "Linux";
  }
}
