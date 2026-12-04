# Implementation Plan: Release App Tests

**Spec**: `specs/011-release-app-tests/spec.md` · **Decision**: ADR-0018

The app does not change. The work is a test suite, its runner and the checklist. Pull requests after this spec, one area each:

1. **Runner and first checks**
   - `desktop/app-tests/`: a runner script (`run.mjs`) that refuses to start when `CI` is set, reads the options, finds the app (installed command or `--app`) and its version, creates the run folder under `~/ai-local/release/v<version>/`, starts `tauri-driver`, starts the app with `XDG_CONFIG_HOME` (and `XDG_DATA_HOME` for the delete checks) pointing into the run folder, runs the checks in order and writes `report.md`.
   - `npm run app-tests` in `desktop/package.json`; a small WebDriver client over plain HTTP (`webdriver.mjs`), so no new dependency.
   - Kept apart from the other tests: no `*.test.*` or `*.spec.*` file names (Vitest's pattern), the folder excluded in the Vitest configuration as well, not reached by `e2e/run.mjs`, and not named in any workflow.
   - First checks: no workspace and **Initialize**, choosing the workspace folder, creating a project.
   - `desktop/app-tests/README.md`: setup per distribution, options, where results go.
2. **Projects**: setting the model, clone, rename, archive, restore, delete to the run's Trash.
3. **Chat and context**: a chat using a note; grant and revoke, the context list; the secret block list; the session-note prompt on closing.
4. **Errors and Podman**: missing model, stopped Ollama; with `--podman`, the container's start and stop.
5. **Checklist**: `docs/checklist/release-checklist.md` becomes "run `npm run app-tests` on each machine and attach the report" plus the manual steps; `docs/release.md` and `CLAUDE.md` mention the suite and that it never runs in CI.

6. **More of the checklist**: the remaining by-hand steps that WebDriver can reach, as listed in FR-008: an older workspace and `AI_WORKSPACE_HOME`, a taken name on rename, a broken `project.toml`, Search, the theme and its restart, a reply's formatting, switching tabs during a chat, the app's own Ollama, the Podman image and volume and a container started by someone else, and a watch on the app's connections. The runner gains what these need: a group may prepare files before the app starts (`prepare`), add environment variables (`env`), and use its own data folder (`ownData`, which replaces `ownTrash`); a check may restart the app; and each group ends by quitting the app through its own quit command, because ending the WebDriver session kills the app before it can stop an Ollama it started.

Each pull request is tested by running the suite on Fedora (and a VM where it touches packages), with its report in the pull request.

## Risks

- **WebDriver support for WebKitGTK** differs by distribution and version. Step 1 confirms it on Fedora and one VM before the other checks are written; if a distribution lacks it, that machine keeps the manual section 7.
- **Timing with a real model**: replies take seconds to minutes on a CPU. Checks wait for the reply to finish, not for a fixed time, with a generous limit.
- **Ollama started by the app** uses the person's own models and keeps running only as long as the app; the tests always close the app.
