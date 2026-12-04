# Release tests

The release checklist's mechanical steps, run against the **real app** through WebDriver
(spec `specs/011-release-app-tests/`, ADR-0018). They run only on your own machines, by name:
never in CI, and never with `npm test`, `npm run e2e` or `cargo test`.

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

## Before a run

The chat and error checks use whatever Ollama answers on `127.0.0.1:11434`. When nothing
does, the app starts Ollama itself for the session (`ollama serve`, as you), as it does for
anyone; they are skipped only when Ollama is not installed. Each Ollama keeps its own models:

| Ollama | Models in |
|---|---|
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
3. For `--podman`: have the image pulled (`podman pull docker.io/ollama/ollama:latest`).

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
|---|---|
| `--model <name>` | The Ollama model the chat checks use; without it they are skipped. |
| `--app <path>` | Test this file instead of the installed `ai-workspace`: an AppImage or a build such as `../target/release/ai-workspace`. |
| `--version <v>` | The version for the results folder, when it cannot be read from the package or the AppImage's name. |
| `--podman` | Also run the Ollama-in-Podman checks (the image must already be pulled). |
| `--stop-ollama` | Let the checks that need Ollama stopped stop the `ollama` system service with sudo; it is always started again (see "Before a run"). |
| `--hidden` | Run in a virtual display (Xvfb) instead of showing the window. |
| `--port <n>` | tauri-driver's port, 4444 unless taken. |
| `workspace` … | Only the groups in `app-tests/checks/` whose file names contain these words. |

## What the checks cover

| Group | Checks | Needs |
|---|---|---|
| `10-workspace` | no workspace, Initialize, a new project, choosing another folder | nothing |
| `20-projects` | model on Overview, clone, rename, archive and restore, delete to the run's Trash | nothing |
| `30-chat` | a chat that answers from a project note, the secret block list, grant and revoke in the context list, the session note on ending | `--model`, and Ollama running or installed, with the model |
| `40-errors` | a model Ollama does not have: named, with the command that downloads it, at the start and on sending | Ollama running or installed (any models) |
| `45-ollama-stopped` | Ollama stopping during a chat: the next message says it stopped answering | `--stop-ollama`, `--model` |
| `50-podman` | with `runtime = "podman"`, a session starts the `ai-workspace-ollama` container and ending it stops the container | `--podman`, Podman, the image pulled; `--stop-ollama`, or your Ollama already stopped |

Not covered, so still checked by hand (spec 011, "What stays manual"): opening the app from the
menu, how the window looks, your desktop's Trash view, a graphics card in Podman, and closing
the window with an answered chat (the same note prompt is tested through **End session**).

## Results

Each run gets its own folder, kept after the run:

```text
~/ai-local/release/v<version>/run-<date>-<time>/
  report.md        passed / failed / skipped per check, ready for docs/checklist/v<version>.md
  workspace/       the test workspace (and workspace-2/ from the folder switch)
  projects-workspace/  the project checks' workspace
  chat-workspace/  the chat checks' workspace, with the saved session note
  granted-folder/  the folder the chat checks grant and revoke
  errors-workspace/, stopped-workspace/, podman-workspace/  the error, stopped-Ollama and Podman checks' workspaces
  config/          the app's per-user settings for this run
  data/            the Trash of the delete checks
  <check>.png/.txt a screenshot and the window's text for each failed check
```

The app runs with `XDG_CONFIG_HOME` pointing into the run folder, so your real workspace and
`~/.config/ai-workspace/` are never read or written; the delete checks also point
`XDG_DATA_HOME` there, so deleted test projects go to the run's own Trash. Nothing is deleted
and nothing is downloaded: a missing model or Ollama image skips the checks that need it.

## Writing checks

Each file in `checks/` exports a `group`, run in the order of the file names (`10-workspace`,
`20-projects`, …): a name, optionally a workspace folder of its own (`workspace`, a folder in
the run folder that the app is pointed at before it starts), whether it needs its own Trash
(`ownTrash`), and its checks in order. A check is `{ name, run({ driver, run, options }) }`;
it throws to fail and throws `Skip` (from `support.mjs`) when something it needs is missing.
`webdriver.mjs` is a small WebDriver client over plain HTTP (no dependency): `click`,
`contextClick`, `type`, `waitFor` (CSS, or XPath when the selector starts with `/`),
`waitForText` and `screenshot`. Don't name files `*.test.*` or `*.spec.*`.
