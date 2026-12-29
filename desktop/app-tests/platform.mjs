// What differs between Linux and Windows for the release tests (spec 012, step 5): finding
// programs, the WebDriver behind tauri-driver, the installed app and its version, the folders
// the app is pointed at, stopping a process tree, the Ollama the person runs (the system
// service on Linux, the tray app on Windows) and the Recycle Bin. The checks and the runner
// ask here instead of testing the system themselves.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir, release, version as osVersion } from "node:os";
import { basename, dirname, join } from "node:path";

export const WINDOWS = process.platform === "win32";

/** Runs a Windows PowerShell script and returns its output; `env` adds variables, which is how
 * paths reach a script without quoting. */
export function powershell(script, env = {}) {
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

/** The full path of a program on PATH, or null. */
export function findCommand(name) {
  try {
    const found = WINDOWS
      ? execFileSync("where.exe", [name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true })
      : execFileSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return found.split(/\r?\n/).find(Boolean)?.trim() ?? null;
  } catch {
    return null;
  }
}

/**
 * Stops before anything is created when a tool the tests need is missing; returns the extra
 * arguments for tauri-driver (on Windows, the Edge WebDriver it hands the app to).
 */
export function checkTools({ hidden }) {
  const problems = [];
  if (!findCommand("tauri-driver")) problems.push("tauri-driver was not found: install it with `cargo install tauri-driver --locked`.");
  if (WINDOWS) {
    const driver = findCommand("msedgedriver");
    if (!driver) {
      problems.push(`msedgedriver was not found: ${edgeDriverDownload(webView2Version())}`);
    } else {
      const problem = edgeDriverMismatch(driver);
      if (problem) problems.push(problem);
    }
    if (problems.length > 0) fail(problems);
    return ["--native-driver", driver];
  }
  if (!findCommand("WebKitWebDriver")) {
    problems.push(
      "WebKitWebDriver was not found: install WebKitGTK's WebDriver: `sudo dnf install webkitgtk6.0` on Fedora, `sudo apt install webkit2gtk-driver` on Ubuntu and Debian (see app-tests/README.md).",
    );
  }
  if (hidden && !findCommand("xvfb-run")) problems.push("xvfb-run was not found: install Xvfb for --hidden (see app-tests/README.md).");
  if (problems.length > 0) fail(problems);
  return [];
}

function fail(problems) {
  for (const problem of problems) console.error(problem);
  process.exit(2);
}

/** The installed WebView2 runtime's version ("131.0.2903.70"), or null. Edge Update records it
 * for the machine or for this user. */
function webView2Version() {
  const client = "Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
  for (const key of [`HKLM\\SOFTWARE\\WOW6432Node\\${client}`, `HKLM\\SOFTWARE\\${client}`, `HKCU\\Software\\${client}`]) {
    try {
      const out = execFileSync("reg.exe", ["query", key, "/v", "pv"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
      const found = out.match(/\bpv\s+REG_SZ\s+(\d+(?:\.\d+)+)/)?.[1];
      if (found && found !== "0.0.0.0") return found;
    } catch {
      // Not recorded under this key.
    }
  }
  return null;
}

function edgeDriverDownload(webView2) {
  const which = webView2 ? `version ${webView2.split(".")[0]} (WebView2 is ${webView2})` : "the version that matches your WebView2";
  return `download Microsoft Edge WebDriver ${which} from https://developer.microsoft.com/en-us/microsoft-edge/tools/webdriver/ then add the folder that holds msedgedriver.exe to your user Path and open a new terminal (see app-tests/README.md).`;
}

/** Why the Edge WebDriver at `driver` cannot drive this WebView2, or null when it can. The
 * major versions must match; WebView2 updates by itself, so this drifts. */
function edgeDriverMismatch(driver) {
  const webView2 = webView2Version();
  let driverVersion;
  try {
    driverVersion = execFileSync(driver, ["--version"], { encoding: "utf8", windowsHide: true }).match(/(\d+(?:\.\d+)+)/)?.[1] ?? null;
  } catch {
    return `${driver} --version failed: ${edgeDriverDownload(webView2)}`;
  }
  if (!webView2) {
    console.warn("WebView2's version was not found in the registry: if the app does not start, check that msedgedriver matches it.");
    return null;
  }
  if (driverVersion && driverVersion.split(".")[0] !== webView2.split(".")[0]) {
    return `msedgedriver is ${driverVersion}, but WebView2 is ${webView2}: ${edgeDriverDownload(webView2)}`;
  }
  return null;
}

/** The installed app: the package's command on Linux, the installer's folder on Windows. */
export function installedApp() {
  if (WINDOWS) {
    const exe = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "AI Workspace", "ai-workspace.exe");
    return existsSync(exe) ? exe : null;
  }
  return findCommand("ai-workspace");
}

/** The installed app's version from the package manager or Settings → Apps, or null. */
export function installedVersion() {
  if (WINDOWS) {
    try {
      const found = powershell(
        "Get-ChildItem 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall' | Get-ItemProperty | Where-Object DisplayName -eq 'AI Workspace' | Select-Object -First 1 -ExpandProperty DisplayVersion",
      ).trim();
      return found || null;
    } catch {
      return null;
    }
  }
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
  return null;
}

/**
 * The environment that points the app at the run folder: its per-user settings
 * (`XDG_CONFIG_HOME` on Linux, `APPDATA` on Windows; either way `<config>/ai-workspace/config.toml`),
 * and on Linux with `ownData` the webview's storage (the theme) and the Trash (`XDG_DATA_HOME`).
 */
export function appEnvironment(run, ownData) {
  if (WINDOWS) return { APPDATA: run.config };
  return { XDG_CONFIG_HOME: run.config, ...(ownData ? { XDG_DATA_HOME: run.data } : {}) };
}

/**
 * The environment for starting the app directly, as a person would (the idle check, spec 011
 * FR-011): the run's settings, a fresh webview profile of its own in the run folder
 * (`WEBVIEW2_USER_DATA_FOLDER` on Windows, which only msedgedriver overrides; `XDG_DATA_HOME`
 * on Linux), and no WebView2 browser arguments from the terminal, which would replace the app's
 * own (ADR-0022).
 */
export function idleEnvironment(run) {
  const data = join(run.dir, "idle-data");
  mkdirSync(data, { recursive: true });
  const env = { ...process.env, ...appEnvironment(run, false) };
  // Windows' variable names ignore case; a copy of process.env does not.
  for (const name of Object.keys(env)) {
    if (/^WEBVIEW2_(ADDITIONAL_BROWSER_ARGUMENTS|USER_DATA_FOLDER)$/i.test(name)) delete env[name];
  }
  if (WINDOWS) env.WEBVIEW2_USER_DATA_FOLDER = data;
  else env.XDG_DATA_HOME = data;
  return env;
}

/**
 * On Windows with `ownData`, the WebView2 options that put the webview's storage (the theme) in
 * the run folder. msedgedriver otherwise gives every start a new temporary profile, so nothing
 * would survive a restart. Neither `--user-data-dir` in `args` (it goes to the app, not the
 * browser) nor the `WEBVIEW2_USER_DATA_FOLDER` variable (msedgedriver overrides it) works; the
 * driver's own `webviewOptions.userDataFolder` does. Linux uses `XDG_DATA_HOME` instead.
 */
export function appWebviewOptions(run, ownData) {
  return WINDOWS && ownData ? { userDataFolder: run.data } : undefined;
}

/**
 * On Windows, waits up to 30 seconds for the webview processes that use the data folder
 * `folder` to exit. They outlive the app for a moment, and a new start with the same folder
 * fails while they hold it (msedgedriver drops the connection). Linux: at once.
 */
export async function webviewClosed(folder) {
  if (!WINDOWS) return;
  const script = `@(Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($env:AIW_FOLDER, [StringComparison]::OrdinalIgnoreCase) -ge 0 }).Count`;
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    let count;
    try {
      count = Number(powershell(script, { AIW_FOLDER: folder }).trim());
    } catch {
      return; // Cannot tell: start anyway.
    }
    if (!(count > 0)) return;
    await new Promise((done) => setTimeout(done, 500));
  }
}

/**
 * On Windows, msedgedriver starts WebView2 with logging on, and WebView2 opens a console window
 * for it in front of the app. For the next 20 seconds this sends each new such window to the
 * back, once, so it stays open (and can be brought forward) without covering the app. In the
 * background: the checks do not wait for it.
 */
export function lowerWebviewConsole() {
  if (!WINDOWS) return;
  const script = `
    Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class AiwConsole {
  delegate bool EnumProc(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int cx, int cy, uint flags);
  static readonly HashSet<IntPtr> lowered = new HashSet<IntPtr>();
  public static void Lower() {
    EnumWindows((window, data) => {
      if (!lowered.Contains(window) && IsWindowVisible(window)) {
        var title = new StringBuilder(512);
        GetWindowText(window, title, 512);
        if (title.ToString().EndsWith("msedgewebview2.exe", StringComparison.OrdinalIgnoreCase)) {
          // HWND_BOTTOM, without moving, resizing or activating it.
          SetWindowPos(window, new IntPtr(1), 0, 0, 0, 0, 0x13);
          lowered.Add(window);
        }
      }
      return true;
    }, IntPtr.Zero);
  }
}
"@
    $end = (Get-Date).AddSeconds(20)
    while ((Get-Date) -lt $end) { [AiwConsole]::Lower(); Start-Sleep -Milliseconds 300 }`;
  try {
    spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: "ignore", windowsHide: true }).unref();
  } catch {
    // Only a convenience: the window then stays in front.
  }
}

/** Starts a program in a process group of its own (Linux), or without a console window
 * (Windows), so `stopTree` can stop it with everything it started. */
export function spawnTree(command, args, env) {
  return spawn(command, args, { env, stdio: "ignore", detached: !WINDOWS, windowsHide: true });
}

/** Stops a program started with `spawnTree` and everything it started. */
export function stopTree(child) {
  try {
    if (WINDOWS) execFileSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else process.kill(-child.pid, "SIGTERM");
  } catch {
    // Already gone.
  }
}

/** The command that stops leftover WebDriver programs, for the message about a taken port. */
export const STOP_LEFTOVER_DRIVERS = WINDOWS
  ? "`taskkill /IM msedgedriver.exe /F` and `taskkill /IM tauri-driver.exe /F`"
  : "`pkill -f WebKitWebDriver; pkill -f tauri-driver`";

/** The system's name for the report. */
export function systemName() {
  if (WINDOWS) return `${osVersion()} (build ${release()})`;
  try {
    return readFileSync("/etc/os-release", "utf8").match(/^PRETTY_NAME="?([^"\n]*)"?/m)?.[1] ?? "Linux";
  } catch {
    return "Linux";
  }
}

/** Whether process `pid` still runs. On Linux an exited one waiting for its parent to collect
 * it (a zombie, state Z) no longer does. */
export function running(pid) {
  if (WINDOWS) {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) !== "Z";
  } catch {
    return false;
  }
}

/** The pids of running `ollama` programs (the server and its model runners). */
export function ollamaProcesses() {
  if (WINDOWS) return windowsOllama().filter((p) => /^ollama\.exe$/i.test(p.Name) && p.server).map((p) => p.ProcessId);
  try {
    return execFileSync("pgrep", ["-x", "ollama"], { encoding: "utf8" }).split("\n").filter(Boolean).map(Number).filter(running);
  } catch {
    return []; // pgrep exits 1 when nothing matches.
  }
}

/** Ollama's processes on Windows: the server (`ollama serve`) and its runners (`ollama runner`)
 * are `server`; the rest is Ollama for Windows' own app, which shows the tray icon. */
function windowsOllama() {
  try {
    const out = powershell(
      "ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter \"Name LIKE 'ollama%'\" | Select-Object ProcessId, Name, ExecutablePath, CommandLine)",
    );
    return JSON.parse(out || "[]").map((p) => ({ ...p, server: /\s(serve|runner)\b/i.test(p.CommandLine ?? "") }));
  } catch {
    return [];
  }
}

/**
 * The Ollama the person runs, for the checks that need Ollama stopped. Only with
 * --stop-ollama, and only when it runs the usual way: on Linux the `ollama` system service
 * (Ollama's installer sets it up), stopped with sudo (which asks for the password in this
 * terminal); on Windows Ollama for Windows' tray app, quit with its `ollama` processes (no
 * password). Either way it is always started again, after the run, a failure or Ctrl+C.
 * Without --stop-ollama it is never touched.
 */
export function ollamaControl(allowed) {
  return WINDOWS ? trayOllama(allowed) : serviceOllama(allowed);
}

function serviceOllama(allowed) {
  const isActive = () => {
    try {
      return execFileSync("systemctl", ["is-active", "ollama"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() === "active";
    } catch {
      return false;
    }
  };
  const runs = allowed && isActive();
  let stopped = false;
  return {
    /** Whether the checks may stop Ollama: --stop-ollama, and it runs the usual way. */
    managed: runs,
    /** Why the checks may not, for their skip message. */
    reason: !allowed
      ? "run with --stop-ollama to let the tests stop the Ollama service"
      : "the `ollama` system service is not running (Ollama runs some other way); stop it yourself",
    /** How to stop it by hand, for messages. */
    stopHint: "`sudo systemctl stop ollama`",
    get stopped() {
      return stopped;
    },
    stop() {
      if (!runs || stopped) return;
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
}

function trayOllama(allowed) {
  const found = allowed ? windowsOllama() : [];
  // The tray app to start again: the first Ollama process that is neither server nor runner.
  const tray = found.find((p) => !p.server && p.ExecutablePath)?.ExecutablePath ?? null;
  const runs = tray !== null;
  let stopped = false;
  return {
    managed: runs,
    reason: !allowed
      ? "run with --stop-ollama to let the tests quit Ollama for Windows"
      : found.length > 0
        ? "Ollama runs without its tray app (started some other way); stop it yourself"
        : "Ollama for Windows is not running; nothing to stop",
    stopHint: "quit Ollama from its icon in the notification area",
    get stopped() {
      return stopped;
    },
    stop() {
      if (!runs || stopped) return;
      console.log("    Quitting Ollama for Windows for the next checks…");
      // The tray app first, so it does not start its server again, then the server and runners.
      const all = windowsOllama();
      for (const p of [...all.filter((p) => !p.server), ...all.filter((p) => p.server)]) {
        try {
          execFileSync("taskkill.exe", ["/PID", String(p.ProcessId), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        } catch {
          // Gone with its parent.
        }
      }
      stopped = true;
    },
    restore() {
      if (!stopped) return;
      console.log(`\nStarting Ollama for Windows again (${basename(tray)})…`);
      try {
        spawn(tray, [], { cwd: dirname(tray), detached: true, stdio: "ignore" }).unref();
        stopped = false;
      } catch {
        console.error("Could not start Ollama again: start it from the Start menu.");
      }
    },
  };
}

/**
 * The items in this user's Recycle Bin that were deleted from `folder` under the name `name`,
 * each with the path of its stored copy (`C:\$Recycle.Bin\<SID>\$R…`). Windows only.
 */
export function recycledItems(folder, name) {
  let wanted = folder;
  try {
    wanted = realpathSync.native(folder);
  } catch {
    // Compared as given.
  }
  const out = powershell(
    `$bin = (New-Object -ComObject Shell.Application).Namespace(10)
     ConvertTo-Json -Compress -InputObject @($bin.Items() | ForEach-Object {
       [pscustomobject]@{ Name = $_.Name; From = $_.ExtendedProperty('System.Recycle.DeletedFrom'); Path = $_.Path }
     })`,
  );
  const same = (a, b) => String(a).replace(/[\\/]+$/, "").toLowerCase() === String(b).replace(/[\\/]+$/, "").toLowerCase();
  return JSON.parse(out || "[]").filter((item) => item.Name === name && (same(item.From, wanted) || same(item.From, folder)));
}

/** Removes Recycle Bin items found by `recycledItems` for good: the stored copy (`$R…`) and
 * the record of where it came from (`$I…`). Nothing else in the Recycle Bin is touched. */
export function removeRecycled(items) {
  for (const item of items) {
    const info = join(dirname(item.Path), basename(item.Path).replace(/^\$R/i, "$I"));
    powershell(
      "Remove-Item -LiteralPath $env:AIW_RECYCLED -Recurse -Force; if (Test-Path -LiteralPath $env:AIW_INFO) { Remove-Item -LiteralPath $env:AIW_INFO -Force }",
      { AIW_RECYCLED: item.Path, AIW_INFO: info },
    );
  }
}
