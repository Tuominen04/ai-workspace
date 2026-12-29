// The release tests (spec 011, ADR-0018): the release checklist's mechanical steps, run
// against the real app through WebDriver. By name, on the maintainer's own machines, and in the
// app-tests workflow (spec 015, ADR-0025):
//
//   npm run app-tests -- --model qwen3:1.7b            the installed app (.rpm or .deb)
//   npm run app-tests -- --app ~/Downloads/ai-workspace-1.1.0-x86_64.AppImage
//   npm run app-tests -- --app ../target/release/ai-workspace --version 1.1.0
//   npm run app-tests -- workspace                     only the groups whose files match
//   npm run app-tests -- idle                          only the idle check (the app left alone)
//
// On Windows (spec 012) the installed app is the setup's (%LOCALAPPDATA%\AI Workspace), the
// driver is Microsoft Edge WebDriver, and --stop-ollama quits Ollama for Windows' tray app.
//
// Options: --model <name>, --app <path>, --version <v>, --podman, --hidden (in Xvfb),
// --port <n> (tauri-driver's port, 4444), --stop-ollama (let the checks that need Ollama
// stopped stop the `ollama` system service with sudo, or on Windows quit the tray app; it is
// always started again). Each run writes to ~/ai-local/release/v<version>/run-<date>-<time>/
// (%USERPROFILE%\ai-local\… on Windows) and never touches the real workspace,
// settings or Trash; nothing it did not create is deleted and nothing is downloaded. The app's
// connections are watched throughout (network.mjs), and at the end the app is started once
// more directly and left alone for a while (the idle check). See README.md.

import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Driver, sleep } from "./webdriver.mjs";
import { Skip, quitApp } from "./support.mjs";
import { watchConnections } from "./network.mjs";
import {
  STOP_LEFTOVER_DRIVERS,
  WINDOWS,
  appEnvironment,
  appWebviewOptions,
  checkTools,
  idleEnvironment,
  lowerWebviewConsole,
  installedApp,
  installedVersion,
  ollamaControl,
  running,
  spawnTree,
  stopTree,
  systemName,
} from "./platform.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const IDLE_NAME = "idle";
// WebView2's component updater first asked Microsoft about a minute after launch (ADR-0022).
const IDLE_SECONDS = 90;

// The app-tests workflow sets AIW_APP_TESTS_IN_CI; nothing else in CI may start them.
if (process.env.CI && process.env.AIW_APP_TESTS_IN_CI !== "1") {
  console.error("The release tests run in CI only from the app-tests workflow (ADR-0025).");
  process.exit(2);
}

const options = parse(process.argv.slice(2));
if (WINDOWS && options.hidden) usage("--hidden runs the app in Xvfb, which is Linux only");
const driverArgs = checkTools(options);
// Undo steps for a run cut short (Ctrl+C): a check registers one when it starts something the
// app would normally stop, such as the Podman container. Run before Ollama is started again.
const onInterrupt = [];
const ollama = ollamaControl(options.stopOllama);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    for (const undo of onInterrupt) {
      try {
        undo();
      } catch {
        // Best effort: the next undo, and Ollama, still get their turn.
      }
    }
    ollama.restore();
    process.exit(130);
  });
}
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
// The idle check (spec 011 FR-011) runs after the groups: in every run, or when asked for by name.
const idle = options.only.length === 0 || options.only.some((part) => IDLE_NAME.includes(part));
if (groups.length === 0 && !idle) {
  console.error(`No group in app-tests/checks matches ${options.only.join(", ")}.`);
  process.exit(1);
}

const results = [];
const network = watchConnections();
for (const group of groups) {
  console.log(`## ${group.name}`);
  // A group that cannot run on this system (Podman on Windows) says why, without starting the app.
  const skip = group.skip?.();
  if (skip) {
    console.log(`  skipped ${group.name}: ${skip}`);
    results.push({ group: group.name, name: "All checks", status: "skipped", detail: skip });
    continue;
  }
  // A group may start in a workspace folder of its own, set before the app starts, and may
  // prepare files (such as a workspace to open) first.
  if (group.workspace) setWorkspace(run, join(run.dir, group.workspace));
  if (group.prepare) group.prepare({ run, options });
  // The run's settings, and with ownData its own data folder: the webview's storage (the theme)
  // and, on Linux, the Trash of the delete checks.
  const env = { ...process.env, ...appEnvironment(run, group.ownData), ...(group.env ? group.env({ run }) : {}) };
  const driverLog = join(run.dir, `tauri-driver-${group.name.replace(/\W+/g, "-").toLowerCase()}.log`);
  let driverProcess = await startTauriDriver(env, driverLog);
  network.follow(driverProcess.pid);
  // Cut short, the app and tauri-driver are stopped too, before anything else is undone.
  const stopDriver = () => stop(driverProcess);
  onInterrupt.unshift(stopDriver);
  const driver = new Driver(`http://127.0.0.1:${options.port}`, {
    webviewOptions: appWebviewOptions(run, group.ownData),
    onStart: lowerWebviewConsole,
  });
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
          if (WINDOWS) {
            // msedgedriver can exit with the app it drove (seen with WebView2 131 on GitHub's
            // windows-2022), so a restart gets a new tauri-driver and msedgedriver too.
            stop(driverProcess);
            await sleep(500);
            driverProcess = await startTauriDriver(env, driverLog);
            network.follow(driverProcess.pid);
          }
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

if (idle) results.push(await leaveAlone());

const watched = network.finish();
results.push({ group: "Network", ...watched });
const shownStatus = { passed: "passed ", failed: "FAILED ", skipped: "skipped" }[watched.status];
console.log(`## Network\n  ${shownStatus} ${watched.name}${watched.detail ? `: ${watched.detail}` : ""}`);
ollama.restore();
writeReport(results);
process.exit(results.some((result) => result.status === "failed") ? 1 : 0);

/**
 * Starts the app directly, without WebDriver and its browser switches (msedgedriver adds
 * `--disable-background-networking`), leaves it untouched while the network watch follows it,
 * then stops it (spec 011 FR-011). It has started nothing by then: no session is opened.
 */
async function leaveAlone() {
  const name = `Started directly and left alone for ${IDLE_SECONDS} seconds, the app stays open`;
  console.log("## Idle");
  setWorkspace(run, run.workspace);
  const command = options.hidden ? ["xvfb-run", "-a", app] : [app];
  const child = spawnTree(command[0], command.slice(1), idleEnvironment(run));
  const stopApp = () => stopTree(child);
  onInterrupt.unshift(stopApp);
  network.follow(child.pid);
  network.during(`Idle: ${name}`);
  let closed = false;
  child.on("exit", () => {
    closed = true;
  });
  await sleep(IDLE_SECONDS * 1000);
  // Decided before stopping it: stopping it is an exit too.
  const stayedOpen = !closed && running(child.pid);
  stopApp();
  onInterrupt.splice(onInterrupt.indexOf(stopApp), 1);
  await sleep(500);
  if (!stayedOpen) {
    console.log(`  FAILED  ${name}: the app closed by itself`);
    return { group: "Idle", name, status: "failed", detail: "the app closed by itself" };
  }
  console.log(`  passed  ${name}`);
  return { group: "Idle", name, status: "passed" };
}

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

function findApp(given) {
  if (given !== undefined) {
    const path = resolve(given.replace(/^~(?=[\\/])/, homedir()));
    if (!existsSync(path)) usage(`${path} does not exist`);
    return path;
  }
  const installed = installedApp();
  if (installed) return installed;
  usage(
    WINDOWS
      ? "AI Workspace is not installed for this user: run the setup .exe, or name the app with --app"
      : "ai-workspace is not installed: install the package, or name the app with --app",
  );
}

function findVersion(path, given) {
  const appImage = basename(path).match(/^ai-workspace-(\d[\w.+-]*)-x86_64\.AppImage$/);
  if (appImage) return appImage[1];
  if (!given) {
    const installed = installedVersion();
    if (installed) return installed;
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

/** Starts tauri-driver, its output and that of its WebDriver (msedgedriver says there why a
 * session could not start) going to `logFile`. */
async function startTauriDriver(env, logFile) {
  // tauri-driver hands the app to its WebDriver (WebKitWebDriver, or msedgedriver on Windows)
  // on the next port. One left over from an earlier run (cut short, or started by hand) would
  // answer instead and start the app with that run's settings.
  const nativePort = options.port + 1;
  for (const port of [options.port, nativePort]) {
    const taken = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(1000) }).then(
      () => true,
      () => false,
    );
    if (taken) {
      console.error(
        `Something already answers on port ${port}, probably tauri-driver or its WebDriver from an earlier run: stop it (${STOP_LEFTOVER_DRIVERS}), or use --port.`,
      );
      process.exit(2);
    }
  }
  const command = options.hidden ? ["xvfb-run", "-a", "tauri-driver"] : ["tauri-driver"];
  const log = openSync(logFile, "a");
  const child = spawnTree(command[0], [...command.slice(1), "--port", String(options.port), "--native-port", String(nativePort), ...driverArgs], env, log);
  closeSync(log);
  child.on("exit", (code, signal) => appendFileSync(logFile, `\n[tauri-driver exited: ${signal ?? code}]\n`));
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
  stopTree(child);
}

function writeReport(all) {
  const machine = systemName();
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
