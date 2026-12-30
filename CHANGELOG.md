# Changelog

What changed in each release of AI Workspace, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). The full release notes, with download and install
instructions, are on the [GitHub releases page](https://github.com/Tuominen04/ai-workspace/releases).

Add a line under **Unreleased** in the pull request that makes a user-visible change. The version
bump pull request renames that section to the new version (see `docs/release.md`).

## [Unreleased]

### Added

- `ai-workspace --version` (or `-V`, `-v`) prints the version and exits; before, it opened the
  window. On Windows the output has to be piped to be seen (see the user guide, "On Windows").
- The whole workspace's Overview shows the app's version and the commit it was built from. Click
  it to copy it.

### Changed

- The documentation has a guide to installing llama.cpp on Fedora, other Linux systems and
  Windows (`docs/llama-cpp-install.md`), to try it ahead of 1.4, which is planned to support it next
  to Ollama.
- Chat answers general questions, such as what a command does, from the model's own knowledge
  and is told to say that the answer is not from the workspace. Before, some models refused
  because no note covered it. Facts about your workspace still come from your notes only.

## [1.3.0] - 2026-12-29

### Added

- Math in chat replies is typeset: LaTeX between `$…$` or `$$…$$`, such as `A $\rightarrow$ B`,
  shows as an arrow instead of raw text. Dollar amounts stay text, and the fonts come with the
  app, so nothing is downloaded.
- A project's name and description are edited in place on its Overview: point at them for ✎,
  or double-click. Renaming no longer opens a dialog, and works the same in the sidebar.
- Projects are called by their names, not their folders, everywhere: the sidebar, the Chat,
  Search and Permissions tabs and the dialogs. The sidebar shows a **⋯** menu button on hover;
  double-clicking a name renames it. **Rename** and **Delete** lose their "…".
- A project can leave out Base folders or single notes it doesn't need: **Manage…** next to
  **Base** on its Overview shows Base as a tree to choose from (saved as `base_exclude` in
  `project.toml`).

### Changed

- Inline code in chat replies is shown as a filled, rounded chip instead of a bordered box,
  easier to tell apart from the text in both light and dark themes. Your own messages now
  show **bold**, _italic_ and `code` too (headings, lists and links stay as typed), and the
  message box shows that formatting as you type, with the markers dimmed.
- Chats run the model with a 32,768-token context window (or the model's largest, if smaller)
  and tell Ollama so; before, Ollama used its own small default and long replies stopped
  halfway. A project can set its own with `context_window` in `project.toml`.
- A reply that stops because the model's context window filled up now says so in the chat.
- The project's own notes reach the model first: its README, then `Knowledge`, the rest of the
  project and `Session` notes, and only then `Base` and granted notes.
- The user guide explains what to put in each project folder, that only Markdown is read,
  and that everything shares one context budget.
- A chat reply that stops arriving for five minutes now fails with "Ollama sent nothing for 300
  seconds" rather than a bare timeout error. Under the hood the app moved to version 3 of its
  HTTP client, ureq (issue #63).
- The documentation under `docs/` is brought up to date: verifying a download covers the
  Windows setup `.exe`, the runtime and context-builder pages are finished, and two outdated
  pages (`workspace.md`, `future.md`) are removed.

### Security

- A temporary grant is read only on the computer where it was made, so a copied project folder
  cannot bring one with it. Grants made before this version show as unavailable: grant again.
- Requests to Ollama no longer use a proxy set in the environment (`HTTP_PROXY`, `ALL_PROXY`),
  so they stay on this computer.

## [1.2.0] - 2026-12-07

### Added

- A Windows 11 installer, `ai-workspace-<version>-x64-setup.exe`: installs for the current
  user without administrator rights, and uninstalling leaves your workspace and settings
  (ADR-0020).

### Changed

- **Configuration** names the settings file where the app keeps it (under `$XDG_CONFIG_HOME`
  when that is set), and on Windows the app's texts name the Recycle Bin and Ollama for
  Windows' model folder.
- The default workspace folder is `~/AI-Workspace` (on Windows `%USERPROFILE%\AI-Workspace`),
  not `~/AI` (ADR-0021). A folder you chose yourself, or `AI_WORKSPACE_HOME`, is used as
  before.

### Fixed

- `serde_json` 1.0.157, for RUSTSEC-2026-0649 and RUSTSEC-2026-0650 (JSON from untrusted
  input; the app parses only its own and Ollama's local replies).
- On Windows the window's engine, WebView2, no longer contacts Microsoft by itself for its
  feature configuration and component updates; the app connects only to Ollama on
  `127.0.0.1:11434`, as on Linux (ADR-0022).
- The workspace folder is shown and used in its canonical form: on Windows the long form of a
  short name such as `C:\Users\ABCDEF~1\…` (from `%TEMP%`), on Linux with symbolic links
  resolved. A grant inside the workspace no longer adds its files to the chat context twice.

## [1.1.0] - 2026-12-05

### Added

- Packages for more distributions: a `.deb` for Ubuntu 24.04+, Debian 13+ and Linux Mint 22+, and
  an AppImage for others with glibc 2.39 or later, next to the Fedora `.rpm` (ADR-0017).
- A `SHA256SUMS` file, and one signed provenance statement covering all three packages.

### Changed

- The app starts Ollama with `OLLAMA_NO_CLOUD=1` (both `ollama serve` and the Podman container),
  so it no longer contacts ollama.com (ADR-0019).

### Fixed

- When Ollama fails a request, the chat shows Ollama's own reason, not only the status code.
- Programs the app starts inherit only their standard streams. On Fedora this ends an SELinux
  alert for every Podman session.

## [1.0.1] - 2026-11-22

### Added

- Signed build provenance for the package (`gh attestation verify`).

### Changed

- Updated dependencies.

## [1.0.0] - 2026-11-22

The first stable release. The workspace format is frozen for every 1.x release (ADR-0016).

### Added

- Ollama in Podman: `runtime = "podman"` in `Config/workspace.toml`, with optional GPU support.
- The app asks to save a session note when it is closed with an answered chat.

### Changed

- Long chats leave out their oldest messages instead of making the model go silent.
- Clearer messages for a missing model, a stopped Ollama and an empty model list. The chat says
  which Ollama answers.
- A folder becomes a workspace only when you press **Initialize the workspace**.
- With `AI_WORKSPACE_HOME` set, **Switch now** goes back to the saved folder.

### Fixed

- The chat no longer jumps while you read a reply that is still coming in.
- The sidebar stays in place while a long chat scrolls.
- Closing the window during a reply no longer freezes the app.

## [0.9.0] - 2026-11-19

### Added

- Project management: archive and restore, clone, rename, and delete to the Trash (with hard
  delete after a second warning) (ADR-0015).

### Changed

- The desktop app has tabs for each selection, with Whole workspace first.

## [0.8.0] - 2026-11-19

### Added

- Choose a project's model from the app, and keep that model's own instructions (ADR-0012).
- The app offers to save a session note when a chat ends.
- Replies are streamed as they are written (ADR-0013) and rendered as Markdown. **Retry**
  sends a failed question again.

### Changed

- The chat context and search cover the whole project folder and granted files (ADR-0014),
  sized from the model's context window, and cut files are marked.
- Files whose names look like secrets are never read.

### Fixed

- The chat is kept when you switch tabs.

## [0.7.0] - 2026-11-15

### Added

- The desktop app (ADR-0009): projects, validation, search, chat, creating projects,
  permissions, choosing the workspace folder and initializing it (ADR-0011).

### Changed

- Only the desktop app is released, as the `ai-workspace` package and command (ADR-0010). The
  engine moved into its own library crate (ADR-0008).

## [0.6.0] - 2026-11-14

### Added

- Search across the workspace's files.
- A release package, and `config set-root` to save the workspace folder.

### Changed

- The command is named `ai-workspace`.

Versions 0.1 to 0.5 were not released; see `ROADMAP.md`.

[Unreleased]: https://github.com/Tuominen04/ai-workspace/compare/v1.3.0...HEAD
[1.3.0]: https://github.com/Tuominen04/ai-workspace/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/Tuominen04/ai-workspace/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/Tuominen04/ai-workspace/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/Tuominen04/ai-workspace/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/Tuominen04/ai-workspace/compare/v0.9.0...v1.0.0
[0.9.0]: https://github.com/Tuominen04/ai-workspace/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/Tuominen04/ai-workspace/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/Tuominen04/ai-workspace/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/Tuominen04/ai-workspace/releases/tag/v0.6.0
