# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Intent

`ai-workspace` (binary name `ai-workspace`) is a local-first AI workspace manager for Linux and Windows (ADR-0020). It is **not** a chatbot — it launches project-aware sessions that assemble context from the filesystem and hand it to a local LLM runtime (Ollama). The filesystem is always the source of truth; the app must never become a hidden store of state.

Read `docs/vision.md` for the full vision/phase breakdown before making architectural changes — it explains *why* the layering below exists. `README.md` is the user-facing overview and quick start, and `docs/user-guide.md` the full user guide; keep both in step with user-visible changes, and add a line for each under Unreleased in `CHANGELOG.md`.

## Commands

```bash
cargo build                 # debug build of every crate
cargo build --release       # release build
cargo test --workspace      # run all tests of both crates
cargo test -p ai-workspace-core --test workspace_tests   # run a single integration test file
cargo test some_test_name    # run a single test by name (substring match)
cargo run -- <args>          # run the `ai-workspace` CLI, e.g. `cargo run -- status`
```

These build only the core and the CLI (`default-members`). The desktop app needs WebKitGTK and Node; from `desktop/`: `npm ci`, `npm run tauri dev` to run it, and `npm run lint && npm run typecheck && npm test && npm run build`, `npm run bindings` (shell tests, regenerates `src/lib/bindings/`), `npm run e2e` (browser checks with a stub engine) to check it. See `docs/desktop.md`. `npm run app-tests` runs the release tests, on the maintainer's machines and in the `app-tests.yml` trial only (`desktop/app-tests/README.md`).

Before committing run `scripts/check.sh` (core and interface), or with `shell`, `e2e` or `all` when you changed those; `.github/workflows/ci.yml` is what CI runs, on Linux and Windows. Documentation-only pull requests skip the work through `.github/workflows/changes.yml`; never use `paths-ignore` on those workflows, or the required checks stop reporting. GitHub settings: `docs/repository-settings.md`.

The workspace root is resolved by `WorkspacePaths::detect_with_source` in `paths.rs`: the `AI_WORKSPACE_HOME` env var, else `workspace_root` in the per-user file `~/.config/ai-workspace/config.toml` (written by `ai-workspace config set-root PATH`), else `~/AI-Workspace`. Set the env var when manually testing `ai-workspace` commands to avoid touching a real workspace; tests that run the binary must also set `HOME` and `XDG_CONFIG_HOME` to a temp directory (see `crates/ai-workspace-cli/tests/root_setting_tests.rs`):

```bash
AI_WORKSPACE_HOME=/tmp/ai-test cargo run -- init
```

## Releases

Only the desktop app is released (`.rpm`, `.deb`, AppImage, Windows setup `.exe`); see `docs/release.md` before touching packaging or versions. **Never push a tag or publish a release without the maintainer asking for it.** The packages and command are named from `productName` and `mainBinaryName` in `desktop/src-tauri/tauri.conf.json`; don't change either without changing the packages. `npm run tauri build` and a release build of the CLI both write `target/release/ai-workspace`; the last build wins.

## Architecture

A Cargo workspace (ADR-0008). **Before changing a module, read its entry under Code Layout → Module details in `ARCHITECTURE.md`.**

- `crates/ai-workspace-core`: all engine behavior. Front ends use `Engine` and `Session`.
- `crates/ai-workspace-cli`: the command line. Not released, but tested and kept working.
- `desktop/`: the Tauri app, the only thing released. `src-tauri` commands are thin (one core call each).

Rules and traps (clippy, `architecture_tests.rs` and ESLint enforce the printing, stdin, `std::fs` and `invoke` ones):

- The core returns data: it never prints, reads the terminal or names the command. Front ends convert and render.
- Filesystem access belongs to the core's `paths.rs`/`workspace.rs`/`config.rs` (`context.rs` and `search.rs` read the files they are given). No `std::fs` in `engine.rs`, `session.rs`, `runtime.rs` or the CLI's `src/`.
- Canonicalize only with `paths::canonical` (it strips Windows' `\\?\` prefix).
- In the CLI, build any string naming the command from `COMMAND_NAME`, never a literal.
- Never edit `desktop/src/lib/bindings/` by hand (`npm run bindings` regenerates it). Only `desktop/src/lib/engine.ts` calls `invoke`.
- Every fallible path returns an `AppError` variant; no `unwrap()`/`expect()` outside tests.
- `PROJECR_STRUCTURE.md` describes folders that don't exist; don't create them.

### Validation gate

`ai-workspace validate` is always runnable and reports issues but never blocks. `ai-workspace project create`, `ai-workspace project show`, `ai-workspace project set-model`, all `ai-workspace permission *` commands, and the desktop's project clone, rename, description and Base exclusions run the validation gate first (`Engine::enforce_validation_gate` in `engine.rs`) and refuse to run while blocking (`Error`-severity) issues exist. When adding a new mutating command, decide whether it needs the same gate.

### Permission model specifics

- Two categories: `Default` (Base + selected project, always granted) and `Temporary` (explicit `ai-workspace permission grant --path`).
- Grants are idempotent by **canonical path**; invalid/nonexistent paths are denied with an actionable error and logged as a `deny` event.
- A previously-granted path that later disappears stays visible with `Unavailable` status rather than being silently dropped.
- All permission state changes are appended as structured events (`grant`/`deny`/`revoke`/`status-change`) to `Logs/permissions-events.log` — see `docs/permissions.md` for the full behavior spec.

## Working Rules (from `AGENTS.md` / `.github/copilot-instructions.md`)

These apply regardless of which assistant is editing this repo:

- **Documentation before implementation is a strict rule.** Start new capabilities with a spec (see `specs/NNN-*/spec.md` for the pattern) or clear written intent before writing code.
- **One meaningful feature per pull request** — also a strict rule.
- If a change alters architecture, update `ARCHITECTURE.md` **and** record the decision in `DECISIONS.md` (ADR format, see existing entries).
- Ask a clarifying question instead of guessing when behavior, scope, permissions, or architecture are underspecified — this is a hard rule, not a suggestion.
- Do not introduce cloud dependencies unless explicitly requested; the project is offline/local-first by design (no telemetry, no automatic writes, no hidden background services — see `SECURITY.md`).
- Prefer Rust for implementation, Markdown for knowledge/docs, TOML for configuration — don't introduce other formats/languages without reason.
- Keep filesystem access confined to the core's `paths.rs`/`workspace.rs`/`config.rs`. Don't add `std::fs` calls in `engine.rs`, `session.rs`, `runtime.rs`, or the CLI crate's `src/`.
- Keep printing and terminal input in the CLI crate. New engine behavior goes in the core and returns data; front ends (CLI, desktop) only convert and render.

## Testing Guidelines (from `CONTRIBUTING.md`)

- Add tests when a change affects behavior, workflows, validation, or safety — not for every tiny refactor or rename.
- Cover at least one happy path and the critical failure/safety path (e.g. an invalid permission path, a blocked validation gate).
- The workspace format is frozen for 1.x (ADR-0016, `docs/workspace-format.md`): `crates/ai-workspace-core/tests/fixtures/workspace-1.0/` was written by 1.0 and `format_tests.rs` must keep reading it. Never edit the fixture to make a test pass; new keys need defaults, and unknown keys stay ignored.
- Tests that only use the library live in `crates/ai-workspace-core/tests/` and build their own temp `WorkspacePaths` (see `workspace_tests.rs`, `engine_tests.rs`). Tests that run the binary live in `crates/ai-workspace-cli/tests/` and use `assert_cmd`; set `AI_WORKSPACE_HOME`, `HOME` and `XDG_CONFIG_HOME` (and on Windows' behalf `USERPROFILE` and `APPDATA`) to temp directories so the real workspace and per-user settings are never touched (see `root_setting_tests.rs`). Tests run on Windows in CI too: build paths with `join` or `temp_dir()`, not `/tmp`; limit a test to `cfg(unix)` only when what it checks does not exist on Windows, and say why.

## Specs

A new capability starts with `specs/NNN-feature-name/spec.md`: what is wanted and why, what is out of scope, and how we know it works. Add a `plan.md` only when the approach needs deciding first. If a spec for the work exists, follow it. Specs 001–007 carry extra files from an earlier workflow; they are history, not a pattern.

Current shipped versions: v0.1 (Foundation) → v0.2 (Workspace Manager) → v0.3 (Permissions) → v0.4 (Context Builder) → v0.5 (Filesystem Search) → v0.6 (Release packaging) → v0.7 (Desktop app, the only released package) → v0.8 (Project agents) → v0.9 (Project management) → v0.10 (Documentation, no release) → v1.0 (Stable release) → v1.1 (Linux packages: `.rpm`, `.deb`, AppImage) → v1.2 (Windows: the per-user setup `.exe`) → v1.3 (Context and chat: a 32k window, project notes first, Base exclusions, in-place rename, math; current `Cargo.toml` version). See `ROADMAP.md` for what's next.
