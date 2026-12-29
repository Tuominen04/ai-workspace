# Release tests

The release checklist's mechanical steps, run against the **real app** through WebDriver
(spec `specs/011-release-app-tests/`, ADR-0018). They run by name on your own machines, and as a
trial in CI for packaging and release pull requests (`.github/workflows/app-tests.yml`, spec
015, ADR-0025); never with `npm test`, `npm run e2e` or `cargo test`. They run on Linux and,
from 1.2, on Windows 11 (spec 012); what differs on Windows is in
[On Windows](#on-windows).

## Setup, once per machine

1. Node 22 and the interface's packages: `npm ci` in `desktop/`.
2. `tauri-driver`, which starts the app for WebDriver:

   ```bash
   cargo install tauri-driver --locked
   ```

3. WebKitGTK's WebDriver, `WebKitWebDriver`:
   - Ubuntu, Debian: `sudo apt install webkit2gtk-driver`
   - Fedora: `sudo dnf install webkitgtk6.0`. Fedora ships `WebKitWebDriver` only with the GTK 4
     build of WebKitGTK; it drives the app's GTK 3 build (`webkit2gtk4.1`) of the same WebKit
     release.
   - openSUSE: `zypper search --provides WebKitWebDriver` names the package.
4. For `--hidden` only: Xvfb (`xvfb` on Ubuntu and Debian, `xorg-x11-server-Xvfb` on Fedora,
   `xvfb-run` on openSUSE).

On Windows, steps 1 and 2 are the same; instead of WebKitWebDriver and Xvfb, see
[On Windows](#on-windows).

## Before a run

The chat and error checks use whatever Ollama answers on `127.0.0.1:11434`. When nothing
does, the app starts Ollama itself for the session (`ollama serve`, as you), as it does for
anyone; they are skipped only when Ollama is not installed. Each Ollama keeps its own models:

| Ollama | Models in |
| -- | -- |
| The system service (`sudo systemctl start ollama`; Ollama's installer sets it up) | `/usr/share/ollama/.ollama/models` |
| Started by the app, or `ollama serve` in a terminal (as you) | `~/.ollama/models` |
| In Podman | the `ai-workspace-ollama` volume |

So before a run:

1. Leave the service running (recommended), or have nothing running and let the app start
   Ollama.
2. Make sure that Ollama has the model: `ollama list` while it runs; if the model is missing,
   `ollama pull qwen3:1.7b`. A model downloaded into one Ollama is not in the others: a
   "not found" answer (404) usually means the model is in the service's folder while the app
   started your own.
3. For `--podman`: have the image pulled (`podman pull docker.io/ollama/ollama:latest`). For
   the chat in the container, put the model in the container's volume once, with the Ollama
   service stopped (port 11434 must be free):

   ```bash
   podman run -d --rm --name ai-workspace-ollama -p 127.0.0.1:11434:11434 -v ai-workspace-ollama:/root/.ollama --env OLLAMA_NO_CLOUD=1 docker.io/ollama/ollama:latest
   ```

   ```bash
   podman exec ai-workspace-ollama ollama pull qwen3:1.7b
   ```

   ```bash
   podman stop ai-workspace-ollama
   ```

The whole release run is then one command:

```bash
npm run app-tests -- --model qwen3:1.7b --podman --stop-ollama
```

With `--stop-ollama`, the runner stops the `ollama` system service once, after the checks that
need it running, for the checks that need it stopped (Ollama stopping mid-chat, and the Podman
group), and starts it again at the end, also after a failure or Ctrl+C. It uses
`sudo systemctl stop ollama` and `sudo systemctl start ollama`, so sudo may ask for your password
in the terminal, once or twice. The password goes straight to sudo: the tests never see, store
or log it. Without `--stop-ollama` the tests never touch your Ollama; the stopped-Ollama checks
are then skipped, or, for the Podman group, run only if you stopped Ollama yourself.

## Running

From `desktop/`:

```bash
npm run app-tests -- --model qwen3:1.7b
```

| Option | What it does |
| -- | -- |
| `--model <name>` | The Ollama model the chat checks use; without it they are skipped. |
| `--app <path>` | Test this file instead of the installed `ai-workspace`: an AppImage or a build such as `../target/release/ai-workspace`. |
| `--version <v>` | The version for the results folder, when it cannot be read from the package or the AppImage's name. |
| `--podman` | Also run the Ollama-in-Podman checks (the image must already be pulled). |
| `--stop-ollama` | Let the checks that need Ollama stopped stop the `ollama` system service with sudo (on Windows, quit Ollama for Windows); it is always started again (see "Before a run"). |
| `--hidden` | Run in a virtual display (Xvfb) instead of showing the window. Linux only. |
| `--port <n>` | tauri-driver's port, 4444 unless taken; its WebDriver (WebKitWebDriver, or msedgedriver on Windows) gets the next one. |
| `workspace` … | Only the groups in `app-tests/checks/` whose file names contain these words; `idle` names the idle check below. Choosing groups leaves the idle check out unless `idle` is among them. |

## What the checks cover

| Group | Checks | Needs |
| -- | -- | -- |
| `10-workspace` | no workspace, Initialize, a new project, choosing another folder | nothing |
| `15-workspace-folders` | a 1.0 workspace (a copy of the core's format-test fixture) opens and validates; with `AI_WORKSPACE_HOME` set, Configuration says the variable decides and **Switch now** uses the saved folder | nothing |
| `20-projects` | model on Overview, clone, rename in place (and a taken name refused, then cancelled), archive and restore, delete to the run's Trash, a broken `project.toml` in Validation with Overview refused and Archive still working | nothing |
| `25-search-and-theme` | Search finds a word in Base and in a project's note, each only where it looks; Light and Dark apply, and the choice survives a restart (System clears it) | nothing |
| `30-chat` | a chat that answers from a project note, a reply's list, table and link (shown as text), the chat kept while switching tabs, the secret block list, grant and revoke in the context list, the session note on ending | `--model`, and Ollama running or installed, with the model |
| `40-errors` | a model Ollama does not have: named, with the command that downloads it, at the start and on sending | Ollama running or installed (any models) |
| `45-ollama-stopped` | Ollama stopping during a chat: the next message says it stopped answering; then, with Ollama stopped, the app starts its own, explains an empty model list, and stops it when it quits | `--stop-ollama` and `--model` for the first; Ollama installed and stopped for the second |
| `50-podman` (Linux only; skipped on Windows) | with `runtime = "podman"`: a missing image named without pulling; a session starts the `ai-workspace-ollama` container, a chat answers in it, ending stops it and keeps its volume; a container you started is used and left running | `--podman`, Podman, the image pulled; `--stop-ollama`, or your Ollama already stopped; the model in the volume for the chat |

After the groups comes the **idle check**: the runner starts the app once more directly, as you
would, not through WebDriver, with the run's settings and a fresh webview profile in
`idle-data/`, and leaves it alone for 90 seconds before stopping it. WebDriver starts the
webview with switches of its own (msedgedriver on Windows adds
`--disable-background-networking`), which can hide requests the webview makes for a person:
WebView2's own requests to Microsoft in 1.2.0 were only half seen until this check
(ADR-0022). Any `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` in your terminal is left out, since it
would replace the app's own arguments. The check fails if the app closes by itself; the
network watch below follows it. `npm run app-tests -- idle` runs it alone.

After that, the report has one more line: the app's network connections. The runner
watches them for the whole run, twice a second with `ss`: the app and everything it starts
(Ollama, Podman), and the inside of the `ai-workspace-ollama` container, which Podman runs in a
network of its own (entered with `nsenter`, through `podman unshare` when not root). It fails
the line for any connection outside this machine (other than loopback and the machine's own
addresses, which Podman's network gives the container too), naming the program, the address and the check
that was running. A connection that opens and closes between two looks can be missed.

Not covered, so still checked by hand (spec 011, "What stays manual"): opening the app from the
menu, how the window looks, your desktop's Trash view, a copy of your real workspace, a graphics
card in Podman, and closing the window with its close button during an answered chat (the same
note prompt is tested through **End session**).

## Results

Each run gets its own folder, kept after the run:

```text
~/ai-local/release/v<version>/run-<date>-<time>/
  report.md        passed / failed / skipped per check, ready for docs/checklist/v<version>.md
  workspace/       the test workspace (and workspace-2/ from the folder switch)
  older-workspace/ the copy of the 1.0 workspace (saved-workspace/ is the folder Switch now names)
  projects-workspace/  the project checks' workspace
  screens-workspace/   the Search and theme checks' workspace
  chat-workspace/  the chat checks' workspace, with the saved session note
  granted-folder/  the folder the chat checks grant and revoke
  errors-workspace/, stopped-workspace/, podman-workspace/  the error, stopped-Ollama and Podman checks' workspaces
  config/          the app's per-user settings for this run
  data/            the Trash of the delete checks, and the app's webview storage (the theme)
  <check>.png/.txt a screenshot and the window's text for each failed check
  tauri-driver-<group>.log  what tauri-driver and its WebDriver said for each group
```

The app runs with `XDG_CONFIG_HOME` pointing into the run folder, so your real workspace and
`~/.config/ai-workspace/` are never read or written; the delete and theme checks also point
`XDG_DATA_HOME` there, so deleted test projects go to the run's own Trash and the theme choice
stays out of your own app's storage. Nothing is downloaded: a missing model or Ollama image
skips the checks that need it. Nothing the run did not create is deleted; the one thing it
removes is the `ai-workspace-ollama` container it starts itself for the "container you started"
check (also when the run is interrupted).

On Windows the app gets `APPDATA` instead of `XDG_CONFIG_HOME` (its settings file is then
`config\ai-workspace\config.toml` in the run folder), and the groups with their own data folder
point WebView2 there with the driver's `webviewOptions.userDataFolder` instead of `XDG_DATA_HOME` (the webview's storage in
`data\`; without it msedgedriver gives each start a new temporary profile). The Recycle Bin cannot be moved, so the delete
check finds the deleted test project in your Recycle Bin, by its name and the folder it came from,
and removes that one item for good; nothing else in the Recycle Bin is touched.

Each group ends by quitting the app the normal way (its own quit command, as the close button
does), so the app stops what it started. Ending the WebDriver session alone would kill the app
and could leave an Ollama it started running.

## Writing checks

Each file in `checks/` exports a `group`, run in the order of the file names (`10-workspace`,
`20-projects`, …): a name, optionally a workspace folder of its own (`workspace`, a folder in
the run folder that the app is pointed at before it starts), files to make before the app starts
(`prepare({ run, options })`), extra environment variables for the app (`env({ run })`), whether
it needs its own data folder for the Trash and webview storage (`ownData`), why it cannot run on
this system (`skip()`, a reason or nothing; the group is then reported skipped without starting
the app), and its checks in order. A check is `{ name, run({ driver, run, options, app, ollama, onInterrupt, restart }) }`;
it throws to fail and throws `Skip` (from `support.mjs`) when something it needs is missing.
`restart()` quits the app and starts it again; `support.mjs`'s `quitApp` quits it the normal way.
Ask `platform.mjs` for anything that differs between Linux and Windows (`WINDOWS`, finding a
program, Ollama's processes, the Recycle Bin) instead of testing the system in a check.
`webdriver.mjs` is a small WebDriver client over plain HTTP (no dependency): `click`,
`contextClick`, `type`, `select`, `execute`, `waitFor` (CSS, or XPath when the selector starts
with `/`), `waitForText` and `screenshot`. Don't name files `*.test.*` or `*.spec.*`.

## On Windows

The same suite runs on Windows 11 (x64), against the app the setup `.exe` installed for you
(`%LOCALAPPDATA%\AI Workspace\ai-workspace.exe`) or the one named with `--app`. Run it in a
normal terminal (PowerShell or Command Prompt) in `desktop\`; no administrator rights are needed.

Setup, once per machine:

1. Node 22 and `npm ci` in `desktop\`; `cargo install tauri-driver --locked`.
2. Microsoft Edge WebDriver, `msedgedriver.exe`, the version that matches the WebView2 runtime
   the app uses: download it from
   <https://developer.microsoft.com/en-us/microsoft-edge/tools/webdriver/>, keep `msedgedriver.exe` in a
   folder of its own (such as `%USERPROFILE%\Tools\msedgedriver`), add that folder to your **user**
   Path (Start → "Edit environment variables for your account"; no administrator rights needed),
   and open a new terminal. WebView2 updates by itself, so the driver drifts: before
   anything starts, the runner compares their major versions and, when they differ, names the
   version to download. It never downloads anything itself.
3. Ollama for Windows, with the model pulled (`ollama pull qwen3:1.7b`). Its tray app and the
   Ollama the app starts when none runs both keep their models in
   `%USERPROFILE%\.ollama\models`, so there is only one place to pull into.

The whole release run is then:

```powershell
npm run app-tests -- --model qwen3:1.7b --stop-ollama
```

What differs from Linux:

- **Results** go to `%USERPROFILE%\ai-local\release\v<version>\run-<date>-<time>\`. The
  version comes from Settings → Apps (the installed app), else from `--version` or `Cargo.toml`.
- **`--stop-ollama`** quits Ollama for Windows: its tray app first, then its `ollama` server and
  model runners, and starts the tray app again at the end, also after a failure or Ctrl+C. No
  password is asked. When Ollama runs without the tray app (`ollama serve` in a terminal), the
  stopped-Ollama checks are skipped: stop it yourself.
- **Delete** goes to your Recycle Bin; the check removes the test project from it again (see
  "Results").
- **Network**: one PowerShell watches the app's processes and their TCP connections about once
  a second (`Get-CimInstance Win32_Process`, `Get-NetTCPConnection`). Windows does not record
  where a UDP socket sends, so UDP is not watched there.
- **Podman**: the `50-podman` group reports itself skipped; the app runs Ollama for Windows
  directly (ADR-0020).
- **`--hidden`** is Linux only.
- **A console window** titled `…\msedgewebview2.exe` opens with the app: msedgedriver starts
  WebView2 with logging on. The runner sends it behind the other windows; it closes with the app.
- **Network**: the report names each outside address with the host name Windows looked up for it
  (from its DNS cache), when it has one.
