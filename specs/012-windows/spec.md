# Feature Specification: Windows (1.2)

**Feature Branch**: `[012-windows]`

**Created**: 2026-12-05

**Status**: Draft

**Input**: After the Linux packages (ADR-0017, which left Windows and macOS for their own decisions), the maintainer wants AI Workspace on Windows. Decided with the maintainer: one NSIS setup `.exe`, unsigned for now; Ollama for Windows only, no Podman (on Windows it needs a virtual machine); Windows 11 on x64, the maintainer's test machine; and the release tests (spec 011) ported to Windows. Decisions are recorded in ADR-0020.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Install on Windows 11 (Priority: P1)

Someone on Windows 11 downloads one setup `.exe` from the release page, runs it, and finds **AI Workspace** in the Start menu. No administrator rights are needed.

**Why this priority**: Without an installer there is no Windows app.

**Independent Test**: On a fresh Windows 11 x64 with Ollama for Windows installed, run `ai-workspace-<version>-x64-setup.exe`, open **AI Workspace** from the Start menu, initialize a workspace, create a project and chat with a model.

**Acceptance Scenarios**:

1. **Given** Windows 11 on x64, **When** the setup `.exe` is run, **Then** Windows SmartScreen may warn that the file is unrecognized (the installer is not signed); after **More info** → **Run anyway** it installs for the current user only, without asking for administrator rights, and adds **AI Workspace** to the Start menu.
2. **Given** an older release is installed, **When** a newer setup `.exe` is run, **Then** it replaces the older version and the workspace is read as before.
3. **Given** the app is installed, **When** it is uninstalled (Settings → Apps → Installed apps, or the uninstaller), **Then** the workspace folder and the per-user settings file stay untouched.
4. **Given** Windows 10 or an ARM computer, **When** someone tries the installer, **Then** the README says these are not supported; nothing is promised for them.

---

### User Story 2 - The same app on Windows (Priority: P1)

On Windows, the app behaves as on Linux: same workspace format, same views, same permission model, local only.

**Why this priority**: A Windows app that behaves differently would split the documentation and the tests.

**Independent Test**: The release tests (`npm run app-tests`) pass on the Windows 11 machine, as on Fedora, apart from the Podman group, which reports itself skipped on Windows.

**Acceptance Scenarios**:

1. **Given** no `AI_WORKSPACE_HOME` and no saved folder, **When** the app starts, **Then** it proposes `%USERPROFILE%\AI-Workspace` (for example `C:\Users\Anna\AI-Workspace`) as the workspace folder, as `~/AI-Workspace` on Linux.
2. **Given** a workspace folder is chosen in the app, **When** it is saved, **Then** it goes to `%APPDATA%\ai-workspace\config.toml`, the Windows counterpart of `~/.config/ai-workspace/config.toml`, with the same contents.
3. **Given** a workspace written on Linux (for example copied over, or the 1.0 fixture), **When** it is opened on Windows, **Then** it reads and validates the same: the format (`docs/workspace-format.md`) does not change. Notes with Windows line endings (CRLF) are read like the others.
4. **Given** a folder is granted on **Permissions**, **When** the grant is shown, logged or compared, **Then** the path appears as Windows shows it (`C:\Users\Anna\Documents\notes`), never with the `\\?\` prefix Windows' path functions add. A grant of the same folder spelled with different letter case is the same grant.
5. **Given** a project is deleted, **When** **Delete…** is confirmed, **Then** it goes to the Recycle Bin, as it goes to the Trash on Linux.
6. **Given** a file name that looks like a secret (`.env`, `id_rsa`, `*.key`, …), **When** context or search is built, **Then** it is left out as on Linux, whatever the letter case.

---

### User Story 3 - Chat with Ollama for Windows (Priority: P1)

A chat session uses Ollama for Windows. If Ollama is already running (it normally starts at sign-in and shows in the system tray), the app uses it. If not, the app starts `ollama serve` itself and stops it when the session ends, as on Linux.

**Why this priority**: Chat is what the app is for.

**Independent Test**: With the Ollama tray app running, start a session and chat; then quit Ollama from the tray, start a session again, and see the app start its own Ollama and stop it when the session ends.

**Acceptance Scenarios**:

1. **Given** Ollama answers on `127.0.0.1:11434`, **When** a session starts, **Then** the app uses it and leaves it running, as on Linux.
2. **Given** nothing answers and `ollama` is installed, **When** a session starts, **Then** the app starts `ollama serve` with `OLLAMA_NO_CLOUD=1` (ADR-0019), with no console window, and says it started Ollama for this session.
3. **Given** the app started Ollama, **When** the session ends or the app is closed, **Then** that Ollama and every process it started (its model runners) stop; nothing is left running.
4. **Given** Ollama is not installed, **When** a session starts, **Then** the message says so and points to Ollama for Windows, as on Linux it points to Ollama's installer.
5. **Given** `runtime = "podman"` in `Config/workspace.toml` (for example a workspace made on Linux), **When** a session starts on Windows, **Then** it does not start and the message says Ollama in Podman is not supported on Windows and to set `runtime = "ollama"`. Validation does not flag the setting, because the same workspace is valid on Linux.
6. **Given** the Ollama tray app runs, **When** the person wants it offline too, **Then** the user guide says how to set `OLLAMA_NO_CLOUD=1` as a user environment variable and restart Ollama, as it does for the Linux service.

---

### User Story 4 - Release tests on Windows (Priority: P2)

The maintainer runs `npm run app-tests` on the Windows 11 machine before a release, as on Fedora, and attaches the report.

**Why this priority**: A Windows release needs the same evidence as a Linux one; porting the suite costs less than testing every release by hand.

**Independent Test**: `npm run app-tests -- --model <model> --stop-ollama` in `desktop\` on Windows 11 writes a report to `%USERPROFILE%\ai-local\release\v<version>\` with every group passed, except the Podman group, which is skipped.

**Acceptance Scenarios**:

1. **Given** Windows 11 with Node, Ollama for Windows and the Microsoft Edge WebDriver that matches the installed WebView2, **When** the release tests run, **Then** they drive the installed app through `tauri-driver` as on Linux.
2. **Given** `--stop-ollama`, **When** a group needs Ollama stopped, **Then** the runner quits the Ollama tray app and its `ollama` processes, and starts the tray app again at the end. No password is needed.
3. **Given** the connection watch (spec 011, "Network"), **When** the tests run, **Then** it lists the app's processes and their connections with Windows' own tools and reports any connection outside the machine, as on Linux.
4. **Given** the delete checks, **When** a project is deleted to the Recycle Bin, **Then** the check finds it there and removes only that item afterwards; nothing else in the person's Recycle Bin is touched.
5. **Given** the theme checks, **When** the app restarts, **Then** the theme choice is kept in the run's own WebView2 data folder, never in the person's.

### Edge Cases

- **Windows 10**: not supported. Microsoft ended its support in October 2025, and WebView2 is not always installed on it. The installer does not block it, but nothing is tested there.
- **ARM64 Windows**: out of scope; x64 only, as Linux is x86_64 only.
- **Podman on Windows**: out of scope. It needs a virtual machine (`podman machine` on WSL2), which the app would have to start or ask the person to start; running Ollama for Windows directly is simpler and uses the graphics card by itself.
- **WebView2 missing**: Windows 11 always has it. The installer does not download it: no download is started on the person's behalf. If it is somehow missing, the README says to install Microsoft's WebView2 runtime.
- **The Microsoft Store, winget, MSI**: out of scope; the release stays files on the release page. An MSI or winget entry can come later with its own decision.
- **Code signing**: out of scope for now. The README explains the SmartScreen warning and how to check the file with `SHA256SUMS` and the signed build provenance.
- **A workspace on a network drive or OneDrive**: works as any folder; OneDrive's "files on demand" may make reads slow. Not tested.
- **Paths longer than 260 characters**: Windows' path functions handle them. The app shows them without the `\\?\` prefix (User Story 2, scenario 4).
- **The command line (CLI)**: not released on any system (ADR-0010); it builds and its tests run on Windows in CI so the core stays portable.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Each release MUST contain, besides the three Linux files, an NSIS setup `ai-workspace-<version>-x64-setup.exe`, built from the same tag by the release workflow.
- **FR-002**: The installer MUST install per user, without administrator rights, add **AI Workspace** to the Start menu and to Settings → Apps, and not download anything during installation (WebView2 is not fetched).
- **FR-003**: Uninstalling MUST leave the workspace folder and `%APPDATA%\ai-workspace\config.toml` untouched.
- **FR-004**: On Windows the core MUST use `%USERPROFILE%` for the home folder (default workspace `%USERPROFILE%\AI-Workspace`) and `%APPDATA%` for the per-user settings folder. `AI_WORKSPACE_HOME` decides first, as on Linux. These lookups stay in the `platform` module of `paths.rs`.
- **FR-005**: Paths the core returns, shows, stores in `permissions.toml` or writes to `Logs/permissions-events.log` MUST NOT carry the `\\?\` prefix. Grants MUST stay idempotent by canonical path, which on Windows ignores letter case. The workspace folder MUST be resolved to the same canonical form (on Windows the long form of an 8.3 short name such as `C:\Users\ABCDEF~1\…`, on Linux with symbolic links resolved; a part that does not exist yet kept as written), so the default grants and the Context Builder compare it with granted paths like with like.
- **FR-006**: The workspace format MUST NOT change; the 1.0 fixture MUST read and validate on Windows (`format_tests.rs` runs there in CI).
- **FR-007**: On Windows the runtime MUST use an Ollama that already answers, else start `ollama serve` with `OLLAMA_NO_CLOUD=1` and without a console window, and stop it and every process it started when the session ends or the app closes.
- **FR-008**: With `runtime = "podman"` on Windows, starting a session MUST fail with a message that names the setting and says to use `runtime = "ollama"`; it MUST NOT be a validation issue.
- **FR-009**: Programs the app starts on Windows MUST inherit only their standard streams, as on Linux (the 1.1 fix for inherited handles).
- **FR-010**: CI MUST build and test the core and the CLI on Windows, and build the desktop app on Windows, on every pull request. The core's and CLI's tests that set `HOME` and `XDG_CONFIG_HOME` MUST also set their Windows counterparts.
- **FR-011**: The release workflow MUST smoke-test the setup `.exe` on a Windows runner before drafting the release: a silent install for the current user, the installed `ai-workspace.exe` and the Start menu entry exist, a silent uninstall removes them and leaves a test workspace folder and settings file in place.
- **FR-012**: `SHA256SUMS` and the signed build provenance MUST cover the setup `.exe`.
- **FR-013**: The release tests MUST run on Windows 11 (User Story 4); a group that cannot run on Windows (Podman) reports itself skipped with the reason.
- **FR-014**: README, the user guide, `docs/release.md`, `docs/workspace-format.md` (the Windows paths for the settings file and the default folder) and the release checklist MUST cover Windows: download and SmartScreen, installing, updating, removing, Ollama for Windows and `OLLAMA_NO_CLOUD`, and the Recycle Bin.
- **FR-015**: The app MUST NOT add any network connection, telemetry or update check on Windows; it connects only to `127.0.0.1:11434`, as on Linux.
- **FR-016**: On Windows the app's own texts MUST name Windows' places: the Recycle Bin (not the Trash) when deleting a project, Ollama for Windows' model folder `%USERPROFILE%\.ollama\models` (not the Linux service, `sudo` or Podman) when the model list is empty, and the settings file where the core finds it. The desktop shell tells the interface which system it runs on.

### Key Entities

- **Setup `.exe`**: the NSIS installer; per user; unsigned.
- **Windows folders**: `%USERPROFILE%\AI-Workspace` (default workspace), `%APPDATA%\ai-workspace\config.toml` (per-user settings), the app's WebView2 data (theme choice) under `%LOCALAPPDATA%\io.github.tuominen04.AIWorkspace`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The 1.2.0 release page has the setup `.exe` next to the three Linux files, covered by `SHA256SUMS` and the provenance, and the release workflow's smoke tests pass for all four.
- **SC-002**: The release tests pass on the maintainer's Windows 11 machine (Podman skipped) and on Fedora, with the reports attached to the 1.2.0 checklist.
- **SC-003**: CI is green on Windows for the core, the CLI and the desktop build.
- **SC-004**: README tells someone on Windows which file to download, what the SmartScreen warning means and how to get Ollama, in under a minute's reading.

## Assumptions

- Tauri's bundler builds the NSIS installer from the same `bundle` section on a `windows-latest` GitHub runner. Its `installMode` `currentUser` installs without administrator rights, and `webviewInstallMode` `skip` keeps it from downloading WebView2.
- The `trash` crate, already used, moves folders to the Recycle Bin on Windows.
- Ollama for Windows installs `ollama.exe` on the user's `PATH` and a tray app that runs `ollama serve` at sign-in on `127.0.0.1:11434`.
- `tauri-driver` supports Windows through Microsoft Edge WebDriver (`msedgedriver`), which must match the installed WebView2 version.
- macOS is a separate later spec.
