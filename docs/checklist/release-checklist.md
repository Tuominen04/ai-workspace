# Release checklist

Run before tagging a release, on real hardware: the current Fedora release with real Ollama and a real model, the other Linux test machines (section 5) and the Windows 11 machine (section 6, from 1.2). Most steps are automated by the release tests: the real, installed app driven through WebDriver, against real Ollama and Podman. The rest is checked by hand below. Copy this file into the release pull request as `docs/checklist/v<version>.md`, attach the test reports, tick each manual step, and note anything that failed. A failure is filed as an issue labelled `bug` and fixed before tagging.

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

- [ ] Install it, from the repository root, naming the candidate's file (the folder also keeps the packages of earlier builds, and a `*.rpm` pattern would hand dnf all of them):

  ```bash
  sudo dnf install "./target/release/bundle/rpm/AI Workspace-<version>-1.x86_64.rpm" -y
  ```

  `dnf install` upgrades when the candidate's version is newer than the installed one. When it is the same version, use `sudo dnf reinstall` with the same file: `install` skips a version that is already installed, and `reinstall` never changes the version.
- [ ] The candidate is what runs: `rpm -qi ai-workspace` shows the candidate's **Version** and today's **Build Date**, and `ai-workspace --version` prints the same version without opening the window.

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
- **Idle**: the app started directly, without WebDriver, and left alone for 90 seconds.
- **Network**: the app's connections, watched for the whole run, the idle check included.

For the chat in the container, the model must be in the container's volume once (otherwise that one check is skipped); `desktop/app-tests/README.md`, "Before a run", gives the commands.

- [ ] Every check passed, none skipped. Report: `~/ai-local/release/v<version>/run-…/report.md` (attach it).

### In CI

The release pull request also runs these tests on GitHub's runners, against the packages it built (`app-tests.yml`, a trial, ADR-0025): Ubuntu 24.04 with the `.deb`, Fedora 44 in a container with the `.rpm`, and Windows (`windows-2022`, with an older WebView2 than people have) with the setup `.exe`, all with `qwen3:1.7b`. They do not replace any step of this checklist: Podman, Debian, openSUSE, the AppImage and Windows 11 are not covered.

- [ ] The **linux**, **fedora** and **windows** app-tests jobs of the pull request's **Packages** run have finished, and their reports are read (artifacts `app-tests-linux`, `app-tests-fedora` and `app-tests-windows`). Skipped there: **Ollama in Podman** everywhere, and the stopped-Ollama checks on Fedora and Windows. Any failure also fails on your own machine, or its cause is understood and noted here.

## 3. By hand

What the release tests cannot judge or reach.

- [ ] **AI Workspace** is in the applications menu and opens from it.
- [ ] The window looks right: text, colours in Light and Dark, and a chat reply's list and table.
- [ ] Close the window with its close button during an answered chat: it asks about a session note.
- [ ] **Delete** a project: it is in the Files app's Trash and can be restored from there.
- [ ] A copy of your real workspace (pointed to with `AI_WORKSPACE_HOME`) loads and validates, with all its projects and notes.
- [ ] If you have a graphics card: with `[podman]` `gpu = "nvidia"` or `"amd"`, `watch podman exec ai-workspace-ollama ollama ps` shows the GPU in use.

## 4. Upgrade and removal

- [ ] Installing over the previous release (`sudo dnf install ./…rpm`) upgrades it; the workspace and its settings are untouched.
- [ ] `sudo dnf remove ai-workspace` removes the app and leaves the workspace and `~/.config/ai-workspace/` untouched.

## 5. Other Linux systems

On the test machines (spec 010, "Test machines"): virtual machines with about 4 CPUs, 8 GB of memory and a small model such as `qwen3:1.7b`. Copy the list below once per machine.

### Getting the package to a VM

With virtual machines on libvirt's default network (NAT, the host at `192.168.122.1`) and firewalld on the host, as on Fedora, a VM can download the packages from the host. On another setup, copy them over as that setup allows.

1. On the host, from the repository's root, serve the bundle folder with Python's built-in web server (read-only, reachable only from the VMs; Ctrl+C stops it):

   ```sh
   cd "./target/release/bundle"
   python3 -m http.server 8765 --bind 192.168.122.1
   ```

2. Open the port in firewalld's `libvirt` zone, which lets VMs reach only DNS, DHCP, SSH and TFTP on the host (until the next reboot or firewall reload):

   ```sh
   sudo firewall-cmd --zone=libvirt --add-port=8765/tcp
   ```

3. In the VM, open `http://192.168.122.1:8765/` and download the `.deb` (under `deb/`) or the AppImage (under `appimage/`) **of this version**: the folders keep the packages of earlier builds too.
4. When done, stop the server and close the port:

   ```sh
   sudo firewall-cmd --zone=libvirt --remove-port=8765/tcp
   ```

### Per machine

- Machine: ______ (VM 1: Ubuntu 24.04 LTS, `.deb` with installed Ollama, then the AppImage; VM 2: Debian 13, `.deb` with Ollama in Podman; VM 3: openSUSE, AppImage with installed Ollama)
- Package tried: ______

- [ ] Install the `.deb` (`sudo apt install ./ai-workspace_<version>_amd64.deb`) or make the AppImage executable; **AI Workspace** opens from the menu (`.deb`) or from the file (AppImage).
- [ ] The release tests pass with that package: `npm run app-tests -- --model qwen3:1.7b` (add `--app <the AppImage> --version <version>` for the AppImage; `--podman --stop-ollama` on VM 2). Report attached. Where the tests are not set up, do instead: no workspace and **Initialize**; a new project with a note, the model set and a chat that uses the note; a granted folder in the context list.
- [ ] **Delete** a test project: it lands in the desktop's Trash.
- [ ] Close the window during an answered chat: it asks about a session note.
- [ ] Remove the package (`sudo apt remove ai-workspace`) or delete the AppImage: the workspace folder stays.

## 6. Windows 11

On the Windows 11 x64 machine (spec 012, ADR-0020), with Ollama for Windows and a model pulled (`ollama pull qwen3:1.7b`). Set up the release tests once as `desktop/app-tests/README.md`, "On Windows", says: Node, `tauri-driver`, and the Microsoft Edge WebDriver that matches WebView2.

- Windows edition and build (`winver`): ______
- Ollama version (`ollama --version`): ______
- WebView2 version, and `msedgedriver --version`: ______

- [ ] On `main` at the commit to be tagged, build the setup as the release does, in `desktop\`: `npm ci`, then `npm run tauri build -- --ci -- --locked`. The setup is `target\release\bundle\nsis\AI Workspace_<version>_x64-setup.exe`.
- [ ] Copy the setup elsewhere (as a download would arrive) and run it: SmartScreen warns about an unknown publisher (**More info** → **Run anyway**), no administrator prompt appears, and nothing is downloaded during installation.
- [ ] **AI Workspace** is in the Start menu and opens from it, and in Settings → Apps with the right version.
- [ ] The release tests pass, in `desktop\`, with the tray Ollama running:

  ```powershell
  npm run app-tests -- --model qwen3:1.7b --stop-ollama
  ```

  Every group passes except **Ollama in Podman**, which reports itself skipped. The tray Ollama quits during the stopped-Ollama checks and is back at the end. Report: `%USERPROFILE%\ai-local\release\v<version>\run-…\report.md` (attach it).
- [ ] The window looks right: text, colours in Light and Dark, and a chat reply's list and table.
- [ ] Close the window with its close button during an answered chat: it asks about a session note.
- [ ] **Delete** a test project: it is in the Recycle Bin and can be restored from there.
  Open the Recycle Bin with Win+R → `shell:RecycleBinFolder` (or type that in File Explorer's address bar):
  on a Windows that is not activated, as in a fresh virtual machine, the desktop icon cannot be turned on,
  but the Recycle Bin itself works.
- [ ] The user guide's steps for `OLLAMA_NO_CLOUD` with the tray Ollama ("On Windows") work as written.
- [ ] After quitting the app during a session it started Ollama for (tray Ollama quit first), Task Manager shows no `ollama.exe` left.
- [ ] Installing over the previous Windows release upgrades it, with the workspace and settings untouched (from the release after 1.2; 1.2 is the first).
- [ ] Uninstall from Settings → Apps: the app and its Start menu entry are gone, and the workspace folder and `%APPDATA%\ai-workspace\config.toml` stay.

## Result

- [ ] Every step passed, or each failure has an issue labelled `bug` that is fixed.
- [ ] No open issues labelled `bug`.
