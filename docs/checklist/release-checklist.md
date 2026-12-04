# Release checklist

Run before tagging a release, on real hardware: the current Fedora release with real Ollama and a real model, and the other Linux test machines (section 5). Most steps are automated by the release tests: the real, installed app driven through WebDriver, against real Ollama and Podman. The rest is checked by hand below. Copy this file into the release pull request as `docs/checklist/v<version>.md`, attach the test reports, tick each manual step, and note anything that failed. A failure is filed as an issue labelled `bug` and fixed before tagging.

Write down:

- Fedora release and desktop: ______
- Ollama version (`ollama --version`): ______
- Podman version (`podman --version`): ______
- Model used: ______
- Graphics card used, if any: ______

## 1. Build and install the candidate

- [ ] On `main` at the commit to be tagged, build the package as the release does:

  ```bash
  cd desktop && npm ci && npm run tauri build -- --ci -- --locked
  ```

- [ ] Install it, from the repository root:

  ```bash
  sudo dnf reinstall ./target/release/bundle/rpm/*.rpm -y
  ```

  Use `reinstall` while the candidate has the same version as the installed release (the version is only bumped in the release pull request, after this checklist): `dnf install` skips a package of a version that is already installed and leaves the old build in place. Use `sudo dnf install` instead if AI Workspace is not installed at all.
- [ ] The candidate is what runs: `rpm -qi ai-workspace` shows today's **Build Date**.

## 2. Release tests

Set up once per machine as `desktop/app-tests/README.md` says (`tauri-driver`, WebKitGTK's WebDriver, `npm ci`). Then, with the Ollama service running and the model and the Ollama image pulled, from `desktop/`:

```bash
npm run app-tests -- --model <model> --podman --stop-ollama
```

The window opens and the checks run (sudo asks for your password when the stopped-Ollama checks begin; the service is started again at the end). They cover:

- **Workspace**: no workspace and Initialize, choosing the workspace folder, a 1.0 workspace opening and validating, `AI_WORKSPACE_HOME` and **Switch now**.
- **Projects**: creating, cloning, renaming (and a taken name refused), archiving, restoring and deleting projects, setting a project's model, a broken `project.toml` in Validation.
- **Screens**: Search in Base and in a project, and the theme applying and surviving a restart.
- **Chat**: a chat that answers from a project note, a reply's formatting and links, the chat kept while switching tabs, the secret block list, granting and revoking, the session note on ending.
- **Ollama**: a model Ollama does not have, Ollama stopping mid-chat, and the app's own Ollama started, explained and stopped.
- **Podman**: a missing image, the container with the session, a chat in it, its volume kept, and a container you started left running.
- **Network**: the app's connections, watched for the whole run.

For the chat in the container, the model must be in the container's volume once (otherwise that one check is skipped); `desktop/app-tests/README.md`, "Before a run", gives the commands.

- [ ] Every check passed, none skipped. Report: `~/ai-local/release/v<version>/run-…/report.md` (attach it).

## 3. By hand

What the release tests cannot judge or reach.

- [ ] **AI Workspace** is in the applications menu and opens from it.
- [ ] The window looks right: text, colours in Light and Dark, and a chat reply's list and table.
- [ ] Close the window with its close button during an answered chat: it asks about a session note.
- [ ] **Delete…** a project: it is in the Files app's Trash and can be restored from there.
- [ ] A copy of your real workspace (pointed to with `AI_WORKSPACE_HOME`) loads and validates, with all its projects and notes.
- [ ] If you have a graphics card: with `[podman]` `gpu = "nvidia"` or `"amd"`, `podman exec ai-workspace-ollama ollama ps` shows the GPU in use.

## 4. Upgrade and removal

- [ ] Installing over the previous release (`sudo dnf install ./…rpm`) upgrades it; the workspace and its settings are untouched.
- [ ] `sudo dnf remove ai-workspace` removes the app and leaves the workspace and `~/.config/ai-workspace/` untouched.

## 5. Other Linux systems

On the test machines (spec 010, "Test machines"): virtual machines with about 4 CPUs, 8 GB of memory and a small model such as `qwen3:1.7b`. Copy this section once per machine.

- Machine: ______ (VM 1: Ubuntu 24.04 LTS, `.deb` with installed Ollama, then the AppImage; VM 2: Debian 13, `.deb` with Ollama in Podman; VM 3: openSUSE, AppImage with installed Ollama)
- Package tried: ______

- [ ] Install the `.deb` (`sudo apt install ./ai-workspace_<version>_amd64.deb`) or make the AppImage executable; **AI Workspace** opens from the menu (`.deb`) or from the file (AppImage).
- [ ] The release tests pass with that package: `npm run app-tests -- --model qwen3:1.7b` (add `--app <the AppImage> --version <version>` for the AppImage; `--podman --stop-ollama` on VM 2). Report attached. Where the tests are not set up, do instead: no workspace and **Initialize**; a new project with a note, the model set and a chat that uses the note; a granted folder in the context list.
- [ ] **Delete…** a test project: it lands in the desktop's Trash.
- [ ] Close the window during an answered chat: it asks about a session note.
- [ ] Remove the package (`sudo apt remove ai-workspace`) or delete the AppImage: the workspace folder stays.

## Result

- [ ] Every step passed, or each failure has an issue labelled `bug` that is fixed.
- [ ] No open issues labelled `bug`.
