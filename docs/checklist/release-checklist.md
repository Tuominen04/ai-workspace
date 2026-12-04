# Release checklist

Run before tagging a release, on real hardware: the current Fedora release with real Ollama and a real model, and the other Linux test machines (section 5). Most steps are automated by the release tests (spec 011, ADR-0018): the real, installed app driven through WebDriver, against real Ollama and Podman. The rest is checked by hand below. Required since 1.0 (ADR-0016): copy this file into the release pull request as `docs/checklist/v<version>.md`, attach the test reports, tick each manual step, and note anything that failed. A failure is filed as an issue labelled `bug` and fixed before tagging.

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
  sudo dnf reinstall ./target/release/bundle/rpm/*.rpm
  ```

  Use `reinstall` while the candidate has the same version as the installed release (the version is only bumped in the release pull request, after this checklist): `dnf install` skips a package of a version that is already installed and leaves the old build in place. Use `sudo dnf install` instead if AI Workspace is not installed at all.
- [ ] The candidate is what runs: `rpm -qi ai-workspace` shows today's **Build Date**.

## 2. Release tests

Set up once per machine as `desktop/app-tests/README.md` says (`tauri-driver`, WebKitGTK's WebDriver, `npm ci`). Then, with the Ollama service running and the model and the Ollama image pulled, from `desktop/`:

```bash
npm run app-tests -- --model <model> --podman --stop-ollama
```

The window opens and the checks run (sudo asks for your password when the stopped-Ollama checks begin; the service is started again at the end). They cover: no workspace and Initialize, choosing the workspace folder, creating, cloning, renaming, archiving, restoring and deleting projects, setting a project's model, a chat that answers from a project note, the secret block list, granting and revoking, the session note on ending, a model Ollama does not have, Ollama stopping mid-chat, and Ollama in Podman.

- [ ] Every check passed, none skipped. Report: `~/ai-local/release/v<version>/run-…/report.md` (attach it).

## 3. By hand

What the release tests cannot judge or reach.

**The app on the desktop**

- [ ] **AI Workspace** is in the applications menu and opens from it; `ai-workspace` in a terminal opens it too.
- [ ] In a chat, formatting (a list or a table) renders, and a link in a reply is shown as text.
- [ ] Switching to another tab, and to Whole workspace, and back keeps the chat.
- [ ] **Search** finds a distinctive word from a note.
- [ ] **Theme** System, Light and Dark all apply, and the choice survives a restart.
- [ ] Close the window during an answered chat: it asks about a session note.
- [ ] **Delete…** a project: it is in the Files app's Trash and can be restored from there.

**Ollama**

- [ ] With the service stopped, **Start session** starts the app's own Ollama ("Started Ollama for this session"); **Overview** → **Change** lists no models, and the **?** at the end of its hint explains why. Closing the app leaves no `ollama serve` running (`pgrep -a ollama`). Start the service again.
- [ ] Ollama in Podman (`runtime = "ollama"` changed to `"podman"` in `Config/workspace.toml`): without the image (`podman rmi docker.io/ollama/ollama:latest`), **Start session** says it is not downloaded and pulls nothing. Pull it again, and the model into the container (`podman exec ai-workspace-ollama ollama pull <model>`): a chat works, and after **End session** `podman volume ls` still lists `ai-workspace-ollama`.
- [ ] A container you started yourself on `127.0.0.1:11434` is used and left running.
- [ ] If you have a graphics card: with `[podman]` `gpu = "nvidia"` or `"amd"`, `podman exec ai-workspace-ollama ollama ps` shows the GPU in use.

**Workspace**

- [ ] **Rename…** a project to the name of another: refused with "Already exists", and the message can be dismissed.
- [ ] **Validation** reports a broken `project.toml` (a stray `[`); that project's Overview is refused with a pointer to Validation, and **Archive** still works on it.
- [ ] With `AI_WORKSPACE_HOME` set to another folder, Configuration says the variable decides and **Switch now** goes back to the saved folder.
- [ ] Nothing reaches the internet: with networking off (or watching `ss -tnp | grep ai-workspace`), everything except `podman pull` works, and the app only connects to `127.0.0.1:11434`.
- [ ] An older workspace (one from 0.9, or a copy of your real one) loads and validates, with all its projects and notes.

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
