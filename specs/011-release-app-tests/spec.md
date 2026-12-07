# Feature Specification: Release App Tests

**Feature Branch**: `[011-release-app-tests]`

**Created**: 2026-12-03

**Status**: Implemented; extended to more of the checklist on 2026-12-04

**Input**: The maintainer wants the release checklist's steps to run as automated tests of the real, installed app: kept in the repository, run with one command on the maintainer's own computer and test machines, with their results under `~/ai-local/release/v<version>/`. They must never run in CI or with the other tests. Decisions are recorded in ADR-0018.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Run the release tests with one command (Priority: P1)

Before tagging a release, the maintainer runs one command on Fedora. The real app opens, the tests click through the checklist's steps against real Ollama, and a report says what passed, failed or was skipped.

**Why this priority**: The release checklist has about 60 manual steps per machine; most are mechanical and can be repeated exactly by a test.

**Independent Test**: On Fedora with the candidate `.rpm` installed and Ollama running, `npm run app-tests -- --model qwen3:1.7b` in `desktop/` ends with a report in `~/ai-local/release/v<version>/`.

**Acceptance Scenarios**:

1. **Given** the app installed and Ollama running with the named model, **When** the maintainer runs `npm run app-tests -- --model <model>`, **Then** the app opens in a window, the tests run, and a pass/fail/skip line per check is printed and written to `report.md` in the run's folder.
2. **Given** the tests have run, **When** the maintainer opens `~/ai-local/release/v<version>/`, **Then** each run has its own folder with the test workspace, the app's settings and the report; nothing is deleted, so a failure can be inspected.
3. **Given** Ollama is not running or the model is not installed, **When** the tests run, **Then** the checks that need a model are reported as skipped with the reason, and the rest still run; nothing is downloaded.

---

### User Story 2 - The same tests on every package and machine (Priority: P1)

On each test machine (spec 010) the maintainer installs that machine's package and runs the same command, pointing it at the AppImage where that is the package.

**Why this priority**: Section 7 of the checklist is the same list on three machines; one suite covers all of them and every package.

**Independent Test**: On the Ubuntu 24.04 VM, `npm run app-tests -- --model qwen3:1.7b` tests the installed `.deb`, and `npm run app-tests -- --app ~/Downloads/ai-workspace-<version>-x86_64.AppImage` tests the AppImage.

**Acceptance Scenarios**:

1. **Given** no `--app`, **When** the tests run, **Then** they test the installed `ai-workspace` command (`.rpm` or `.deb`).
2. **Given** `--app <path>` naming an AppImage or a built binary, **When** the tests run, **Then** they test that file, and the report names it.
3. **Given** `--podman`, **When** the tests run on a machine with Podman and the Ollama image already pulled, **Then** the Ollama-in-Podman checks run; without the image they are skipped with the `podman pull` command to run.

---

### User Story 3 - Never in CI, never with the other tests (Priority: P1)

The release tests run only when the maintainer asks for them by name.

**Why this priority**: They need a real desktop, real Ollama and minutes per run; running them by accident would be slow, flaky and could touch a real setup.

**Independent Test**: `npm test`, `npm run e2e`, `cargo test --workspace` and every GitHub workflow run without starting them; `CI=true npm run app-tests` refuses to start.

**Acceptance Scenarios**:

1. **Given** `npm test`, `npm run e2e` or `cargo test`, **When** they run, **Then** no release test is collected or started.
2. **Given** any workflow in `.github/workflows/`, **When** it runs, **Then** it does not call `app-tests`.
3. **Given** the `CI` environment variable is set, **When** `npm run app-tests` is started, **Then** it stops at once with a message saying the release tests run only on the maintainer's machines.

### Edge Cases

- **A run folder for this version already exists**: every run makes a new `run-<date>-<time>` folder; earlier runs are left as they are.
- **The real workspace and settings**: the tests set `XDG_CONFIG_HOME` (the app's per-user settings) to the run folder and choose the run's workspace through **Configuration**, as the checklist does, so `~/AI` and `~/.config/ai-workspace/` are never read or written.
- **The Trash and the app's own data**: checks that delete a project, and the theme checks, set `XDG_DATA_HOME` to the run folder too, so deleted test projects go to the run's own Trash and the theme choice to the run's own webview storage, not the person's. The Podman checks keep the real `XDG_DATA_HOME`, because Podman keeps its images there.
- **A container of the tests' own**: the check that the app uses an Ollama container someone else started runs one from the already pulled image (never pulling), under a name of its own, and stops and removes only that container afterwards, also when the run is interrupted.
- **An older workspace**: the 1.0 workspace from the core's format tests (`crates/ai-workspace-core/tests/fixtures/workspace-1.0/`) is copied into the run folder and opened there; the fixture itself is never changed.
- **Ollama started by the app**: when no Ollama is running, the app starts `ollama serve`, which uses the person's own models; the tests stop it with the app, as the app always does.
- **A failing check**: the run continues with the next check where it can; the report shows the failure and the app's message, and the exit status is non-zero.
- **Network**: the runner watches the app's connections (the app and every process it starts, and the inside of the app's Ollama container, which Podman runs outside the app's process tree) throughout the run, sampling them twice a second, and reports any to an address outside this machine with the check that was running. Sampling can miss a connection that opens and closes between two samples; it replaces watching `ss` by hand, not a run with networking off.
- **The app left alone**: WebDriver starts the app's webview with switches of its own; msedgedriver on Windows adds `--disable-background-networking`, which hides requests the webview would make for a person (found in 1.2.0, ADR-0022). So, after the groups, the runner starts the app once more directly, as a person would, with the run's settings and a fresh webview profile of its own and without any `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` from the terminal, leaves it untouched for 90 seconds (WebView2's component updater first asked about a minute after launch), and the network watch follows it. It then stops the app; the app has started nothing by then.
- **What stays manual**: opening the app from the desktop's menu, how the window looks under the desktop and graphics driver, the desktop's own Trash view, a graphics card in Podman, a copy of the person's real workspace, and closing the window with an answered chat: WebDriver's window close destroys the window without the close request the app answers with the note prompt, so the tests check that prompt through **End session** instead. The checklist keeps these as a short manual section.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The release tests MUST live in the repository under `desktop/app-tests/`, with a README giving the one-time setup per distribution (Fedora, Ubuntu, Debian, openSUSE) and how to run them.
- **FR-002**: They MUST run with one command from `desktop/`: `npm run app-tests`, with the options `--model <name>`, `--app <path>`, `--podman`, `--stop-ollama` and `--hidden` (run without showing the window).
- **FR-003**: They MUST drive the real app through WebDriver (`tauri-driver` with WebKitGTK's driver), against the installed command by default or the file named by `--app`.
- **FR-004**: Each run MUST write to `~/ai-local/release/v<version>/run-<date>-<time>/`, where `<version>` is the tested app's version: the test workspace, the app's settings folder, the Trash used by the delete checks, and `report.md`. Nothing outside the run folder is written, except Ollama's and Podman's own state when the app starts them, and nothing the run did not create is deleted. Only with `--stop-ollama` may a run stop the `ollama` system service (FR-010).
- **FR-005**: The report MUST list each check as passed, failed or skipped (with the reason), name the app file, its version, the model and the machine, and be written so it can be pasted into `docs/checklist/v<version>.md`.
- **FR-006**: The tests MUST download nothing: a missing model or Ollama image skips the checks that need it, with the command that would fetch it.
- **FR-007**: The tests MUST NOT run in CI or with other tests: no workflow calls them, `npm test`, `npm run e2e` and `cargo test` do not collect them, and `npm run app-tests` refuses to start when `CI` is set.
- **FR-008**: They MUST cover the checklist's automatable steps: no workspace and **Initialize**; choosing the workspace folder; a 1.0 workspace loading and validating; `AI_WORKSPACE_HOME` deciding the folder, and **Switch now**; creating, cloning, renaming, archiving, restoring and deleting projects (to the run's Trash); renaming to a name that is taken being refused, with a message that can be dismissed; a broken `project.toml` reported by **Validation**, refusing the project's Overview with a pointer to Validation, while **Archive** still works; setting a project's model; **Search** finding a word in Base and in a project note; the theme (System, Light, Dark) applying and surviving a restart; a chat that uses a project note; a reply's formatting rendered and a link shown as text; switching tabs and projects keeping the chat; granting and revoking a folder and the context list following it; the secret block list; the message for a model Ollama does not have; the session note offered when a session ends after an answer, drafted and saved; with `--stop-ollama` (or Ollama stopped), the message when Ollama stops during a chat, and the app starting its own Ollama, explaining an empty model list, and leaving no Ollama running once closed; with `--podman`, a missing image named without pulling, the container starting with the session, a chat in it when it has the model, the container stopping with the session while its volume stays, and a container someone else started being used and left running; and that the app connects to nothing outside this machine.
- **FR-009**: The release checklist MUST be shortened to running the tests on each machine plus the manual steps that remain (Edge Cases, "What stays manual").
- **FR-010**: With `--stop-ollama`, and only when Ollama runs as the `ollama` system service, the runner MAY stop that service for the checks that need Ollama stopped (Ollama stopping mid-chat, the Podman group), with `sudo systemctl stop ollama` in the person's terminal, and MUST start it again when the run ends, fails or is interrupted (after stopping anything a check started, such as the Podman container). The password is entered into sudo directly; the tests never read, store or log it. Without `--stop-ollama` the tests never stop or start Ollama.
- **FR-011**: After the groups, the runner MUST start the app directly, without WebDriver, with the run's settings and its own webview profile and without browser arguments taken from the environment, leave it untouched for 90 seconds while the network watch follows its processes, and then stop it; the check fails if the app closes by itself before that. It runs in every run and alone with `npm run app-tests -- idle`; a selection of other groups leaves it out.

### Key Entities

- **Run folder**: `~/ai-local/release/v<version>/run-<date>-<time>/`, holding `workspace/`, `config/`, `data/` (the Trash) and `report.md`.
- **Check**: one step of the checklist, with a result of passed, failed or skipped.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On Fedora, one command runs every automatable check and writes the report in under 15 minutes with a small model.
- **SC-002**: The same command passes on the three test machines of spec 010 with their packages.
- **SC-003**: The release checklist per machine shrinks from about 60 manual steps to running the tests plus at most 10 manual steps.
- **SC-004**: No CI run and no `npm test`, `npm run e2e` or `cargo test` run starts a release test.

## Assumptions

- WebDriver for WebKitGTK is available on all four distributions (`webkit2gtk-driver` on Ubuntu and Debian; the Fedora and openSUSE package names are confirmed while building the setup); `tauri-driver` is installed with `cargo install tauri-driver --locked`.
- The tests are written in JavaScript next to the existing browser checks (`desktop/e2e/`), with a small WebDriver client of their own (no new dependency): nothing is added to what the app ships.
- The person running them has a desktop session, Node, and Ollama with a small model; Podman and its image only for `--podman`.
