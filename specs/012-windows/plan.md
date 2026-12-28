# Implementation Plan: Windows (1.2)

**Spec**: `specs/012-windows/spec.md` · **Decision**: ADR-0020

The engine is mostly portable already: the Linux-only code (closing inherited file descriptors) sits behind `cfg(unix)`, and the `trash` crate supports the Recycle Bin. The work is the Windows folders, paths, the runtime's process handling, packaging, CI, the release tests and documentation. Pull requests after this spec, one area each:

1. **Core and CLI on Windows, with CI**
   - `paths.rs` `platform` module: `home_dir` from `USERPROFILE` and `user_config_dir` from `APPDATA` on Windows (`cfg(windows)`); Linux unchanged. A `MissingHome` message that names the right variable.
   - `paths.rs`: strip the `\\?\` prefix from canonical paths (a small function, no new dependency), used wherever a canonical path is returned or stored. Grants compare canonical paths, so letter case follows the file system.
   - Tests that set `HOME`/`XDG_CONFIG_HOME` also set `USERPROFILE`/`APPDATA`; tests that build Unix paths or file modes are made portable or marked `cfg(unix)`, never skipped to get green.
   - `ci.yml`: a `windows-latest` job running `cargo test --workspace --exclude ai-workspace-desktop` (clippy and fmt stay on Linux, where they already cover the code).
2. **Runtime on Windows**
   - `runtime.rs`: `ollama serve` without a console window (`CREATE_NO_WINDOW`); the child put in a Windows job object that ends with it, so stopping it also stops Ollama's model runners; `cfg(windows)` handle inheritance checked to be standard streams only (FR-009).
   - `runtime = "podman"` on Windows: a new `AppError` variant with the message from FR-008, returned where the Podman runtime would start; no validation change.
   - The "Ollama is not installed" message points to Ollama for Windows on Windows.
   - Tests in `runtime_tests.rs` for the Podman refusal and the command's settings, run by the Windows CI job.
3. **Desktop app and installer**
   - `tauri.conf.json`: the `nsis` target with `installMode` `currentUser`, `webviewInstallMode` `skip`, and the licence; Windows icon (`icon.ico`).
   - `ci.yml`: the desktop shell build and tests on `windows-latest`.
   - `packages.yml`: a Windows job that builds the setup `.exe`, renames it to `ai-workspace-<version>-x64-setup.exe`, and smoke-tests it (FR-011): silent install `/S`, files and Start menu entry present, silent uninstall, test workspace and settings still there.
   - `release.yml`: the setup `.exe` joins `SHA256SUMS` and the attestation.
4. **Documentation**
   - README: which file for Windows, SmartScreen, Ollama for Windows, supported systems.
   - `docs/user-guide.md`: installing, updating and removing on Windows; the Windows folders; `OLLAMA_NO_CLOUD` as a user environment variable for the tray app; Podman is Linux only.
   - `docs/workspace-format.md`: the settings file and default folder on Windows (the format itself unchanged).
   - `docs/release.md`, `CLAUDE.md`, `ARCHITECTURE.md`, `SECURITY.md`: Windows in releases and in the platform notes; `CHANGELOG.md` under Unreleased.
5. **Release tests on Windows**
   - `run.mjs`: the Windows driver (`msedgedriver`, checked against the WebView2 version, with a clear message when missing); `%USERPROFILE%\ai-local\release\v<version>\`; the run's settings through `APPDATA` and the WebView2 data through `--user-data-dir` (passed via tauri-driver; msedgedriver otherwise uses a temporary profile) instead of `XDG_*`.
   - `--stop-ollama` on Windows: quit the tray app and `ollama` processes, start the tray app again at the end.
   - `network.mjs`: the process tree and connections from PowerShell (`Get-CimInstance Win32_Process`, `Get-NetTCPConnection`, `Get-NetUDPEndpoint`), the same report.
   - Delete checks: look for the deleted project in the Recycle Bin and remove only that item.
   - The Podman group skips itself on Windows; `README.md` gains the Windows setup.
6. **Checklist and version 1.2.0**
   - `docs/checklist/release-checklist.md`: the Windows machine runs the release tests too, plus a short by-hand list (SmartScreen and installing, Start menu, uninstalling leaves the workspace, the tray Ollama).
   - Then the version bump to 1.2.0, with the test passes on Windows 11 and Fedora filled in as `docs/checklist/v1.2.0.md`.

Each pull request that changes the app is tried on the maintainer's Windows 11 machine as well as on Fedora; until step 3 that means `cargo run` / `npm run tauri dev` from source.

## Risks

- **Model runners left behind**: Ollama starts separate runner processes; killing only `ollama serve` can leave them. The job object in step 2 is there for that, and the release tests' "no running ollama after quitting" check confirms it on Windows.
- **Tests with Unix assumptions**: some core and CLI tests may build paths with `/` or use file modes. Step 1 finds them all through the Windows CI job; each is fixed or limited to `cfg(unix)` with the reason, never skipped.
- **Edge WebDriver version drift**: `msedgedriver` must match WebView2, which updates by itself. The runner checks and names the version to download.
- **SmartScreen**: an unsigned installer from a new publisher warns until it builds up reputation. The README explains it; signing stays a later decision.
- **Antivirus**: Microsoft Defender may scan or slow the first start of an unsigned app. Noted in the user guide if seen during testing.
