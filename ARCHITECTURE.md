# ARCHITECTURE.md

> This document defines the technical architecture of AI Workspace.
>
> It intentionally focuses on responsibilities and interfaces instead of implementation details.
> Technologies may change over time, but the architecture should remain stable.

---

## Architecture Philosophy

The system should consist of small, independent components.

Each component should have a single responsibility.

Every major component must be replaceable without requiring changes to the rest of the application.

Dependencies should point inward.

Business logic must never depend on a specific frontend, LLM or search implementation.

---

## High-Level Architecture

```txt
                User
                  │
                  ▼
        ┌─────────────────┐
        │ User Interface  │
        └─────────────────┘
                  │
                  ▼
        ┌─────────────────┐
        │ Workspace Core  │
        └─────────────────┘
                  │
      ┌───────────┼────────────┐
      ▼           ▼            ▼
 Project     Context Builder   Runtime
 Manager          │            Manager
      │           ▼            │
      │      Search Engine     │
      │           │            │
      ▼           ▼            ▼
Filesystem      Knowledge      Ollama
```

---

## Code Layout

The layers below are split across two crates in one Cargo workspace (ADR-0008):

```txt
crates/ai-workspace-core     Layers 2–6 (library ai_workspace_core)
    engine.rs                Workspace Core: Engine, one method per workspace operation
    session.rs               Workspace Core: Session, one interactive project session
    paths.rs, config.rs      Configuration and filesystem layout (Linux and Windows folder lookups in paths.rs)
    workspace.rs             Project Manager, validation, permission sessions
    context.rs               Context Builder
    search.rs                Search Engine
    runtime/                 Runtime Manager (Ollama, processes)
    error.rs                 AppError, shared by every layer

crates/ai-workspace-cli      Layer 1 (binary ai-workspace)
    app.rs                   Argument parsing, usage text, command dispatch
    ui.rs                    Rendering and terminal prompts

desktop/                     Layer 1 (Tauri desktop app, ADR-0009)
    src-tauri/               crate ai-workspace-desktop: window, commands, wire types (dto.rs)
    src/                     React + TypeScript interface; src/lib/engine.ts is its only bridge
```

The core returns data and never prints, reads the terminal, or names the command; a front end
renders what it gets back. Cargo prevents the core from depending on a front end.

### Module details

- **`crates/ai-workspace-core`** (library `ai_workspace_core`) — all engine behavior. It returns data and **never prints, reads the terminal, or names the command**: no `println!`/`print!`/stdin, no `COMMAND_NAME`. Cargo prevents it from depending on the CLI.
- **`crates/ai-workspace-cli`** (package `ai-workspace-cli`, binary `ai-workspace`) — argument parsing, rendering, prompts, usage text. Not released since ADR-0010 (a developer tool run with `cargo run`), but still tested and kept working.
- **`desktop/`** — the Tauri desktop app (ADR-0009), and the only thing released, as the `ai-workspace` package and command (ADR-0010): `desktop/src-tauri` is crate `ai-workspace-desktop` (a workspace member but not a default member), `desktop/src` the React + TypeScript interface. Commands in `commands.rs` are thin: one core call each, converted to wire types in `dto.rs`, from which `ts-rs` generates `desktop/src/lib/bindings/` (never edit those by hand; `npm run bindings` regenerates them). `desktop/src/lib/engine.ts` is the only file that calls `invoke`. It covers what the CLI does (ADR-0011): read-only views, chat, creating projects, permissions grant/revoke, choosing the workspace folder (closes an open chat session first) and init. `--version` (`-V`, `-v`) prints the version before Tauri starts, so without a display; no other argument is read. `build.rs` stores the git commit, which the Overview shows after the version. The desktop names no CLI command and keeps no workspace state; its only own state is the theme choice in the webview's local storage.

Version, edition and license live once, in `[workspace.package]` in the root `Cargo.toml`. Inside each crate the modules are flat.

Core modules (dependencies flow one direction; `paths`, `workspace` and `config` own the filesystem, and `context` and `search` read the files they are given):

- **`engine.rs`** — `Engine`, the front-end API: one method per workspace operation (`init`, `projects`, `archived_projects`, `config`, `validate`, `create_project`, `project_details`, `set_project_model`, `set_project_description`, `display_name`, `base_files`, `set_base_exclusions`, `archive_project`, `restore_project`, `clone_project`, `rename_project`, `delete_project`, `grant`, `revoke`, `permissions`, `search`) plus `set_workspace_root`. Each returns its result as data. Runs the validation gate and collects permission-scoped search candidates. This is "Workspace Core" from `ARCHITECTURE.md`.
- **`session.rs`** — `Session`, one interactive project session: `open` (default grants, first context from the project's description, runtime), `summary`, `send` (re-derives context from each message, returns the reply text), `draft_note` (asks the model for a session note without adding to the history), `close` (revokes temporary grants). Saving a note is `Engine::save_session_note`, only on the person's request (ADR-0012). Owns the `RuntimeManager`; dropping an unclosed session still closes its permission session and stops a runtime it started.
- **`error.rs`** — `AppError` + `Result<T>` used everywhere, and `GatedOperation`. Every fallible path returns a typed variant with a front-end-neutral `Display`. `ValidationGateBlocked` carries the operation and the full `ValidationResult`. Avoid `unwrap()`/`expect()` outside tests.
- **`paths.rs`** — `WorkspacePaths` resolves the workspace layout (`Base/`, `Projects/`, `Cache/`, `Logs/`, `Config/`) and creates it (`ensure_layout`); the per-user settings file; canonicalizing permission paths. All OS-specific folder lookups sit in its small `platform` module: `HOME` and XDG on Linux, `USERPROFILE` and `APPDATA` on Windows (ADR-0020). `paths::canonical` is the one way to canonicalize: it takes off Windows' `\\?\` prefix, so stored and shown paths never carry it. `resolved_root` puts the detected workspace folder in that same form (an 8.3 short name made long, symbolic links resolved, a not-yet-existing part kept), so default grants and the context compare like with like.
- **`config.rs`** — loads/writes `Config/workspace.toml` (`WorkspaceConfig`).
- **`workspace.rs`** — the largest module: project discovery/creation, project metadata (`project.toml`), workspace **validation** (`validate_workspace`; issues carry a `SuggestedFix` naming an `Action` such as `Init`, never a command line), and the entire **permission session** lifecycle (grant/revoke/view, idempotent-by-canonical-path, persisted to `Projects/<project>/Session/permissions.toml`, audit-logged to `Logs/permissions-events.log`). Also provides `collect_markdown_files`/`scan_markdown_files`, which apply the built-in secret block list (`looks_like_secret`, ADR-0012) so secret-looking names never reach context or search.
- **`context.rs`** — the Context Builder. `readable_sources` is the one definition of what the model may read (ADR-0014): Markdown in all of Base (less the project's `base_exclude`, ADR-0023) and the whole selected project folder, plus the session's active temporary grants (a file or a folder), with the secret block list applied; search uses it too. Merges those sources into a `ContextSnapshot` (base/project/session/granted files) within a `ContextBudget`: from the session's window in a chat session (`ContextBudget::for_window`, ADR-0012; the window is chosen by `session::session_window` and sent to Ollama as `options.num_ctx`, ADR-0023), else the defaults `DEFAULT_MAX_CONTEXT_SOURCES` (8) and `DEFAULT_MAX_CONTEXT_BYTES` (12000). A file that does not fit is cut with a visible `[truncated: N of M bytes shown]` marker (`truncated_files`). Sources are taken in tiers (`source_tier`, ADR-0023): project README, Knowledge, rest of the project, Session, Base, granted; within a tier, by relevance with a query (`search::order_by_relevance`), else by path. The LLM never reads files directly.
- **`search.rs`** — the Search Engine: dependency-free keyword scoring, ranking and snippets over an already permission-filtered candidate list. `rank_candidates` (standalone search) and `order_by_relevance` (Context Builder).
- **`runtime/`** (ADR-0028) — `mod.rs` holds `RuntimeManager` and the types a session uses; `ollama.rs` starts Ollama and speaks its HTTP API; `process.rs` starts programs (`child_command`, `windows_job`). `RuntimeManager` starts/detects/stops Ollama (port 11434): `ensure_runtime` uses whatever already answers, else starts `ollama serve` or, with `runtime = "podman"` in `workspace.toml`, the Ollama image as the container `ai-workspace-ollama` (`podman_run_args`; never pulls, localhost only, ADR-0016); what it started is stopped on `Drop`. On Windows (ADR-0020) it starts `ollama serve` without a console window (`child_command` sets `CREATE_NO_WINDOW`) inside a job object (`windows_job`) so Ollama's model runners stop with it, and `runtime = "podman"` is refused with `AppError::PodmanNotSupported`. Chat replies are streamed (`stream_chat_message` with a per-piece callback; `send_chat_message` is the same with no callback), with a connect timeout and a per-piece read timeout but no whole-answer limit (ADR-0013). `Session::send_streaming` passes pieces on; the desktop's `chat_send` forwards them over a Tauri `Channel<String>`. The one runtime behind `ARCHITECTURE.md`'s Runtime abstraction.

The lower modules are public because the core's integration tests drive them directly; front ends should use `Engine`/`Session` and the data types they return.

CLI modules:

- **`app.rs`** — hand-rolled argument parsing (no clap), usage text, dispatch to `Engine`, the interactive session loop over `Session`, and `report_error` (prints a refused gate's blocking issues, then `error: ...`; rewords errors whose core text isn't CLI vocabulary).
- **`ui.rs`** — all rendering and terminal prompts. Pure presentation; turns core `Action`s into command lines. Output goes through `out!`/`outln!` (defined in `lib.rs`), which don't panic on a closed pipe.
- **`lib.rs`** — defines `COMMAND_NAME` (`"ai-workspace"`), the single source for the command's name. Build every user-facing string that names the command from it; never write the name as a literal.

---

## Layer Mapping

The project is divided into logical layers.

---

### Layer 1 — User Interface

Responsibility

* User interaction
* Menus
* Session display
* Progress information

Possible implementations

* CLI
* TUI
* GTK
* Web UI

The UI should never contain business logic.

Implemented by `desktop/` (a Tauri desktop app, ADR-0009; the released app, installed as the
`ai-workspace` command from a `.rpm`, a `.deb` or an AppImage, ADR-0010 and ADR-0017) and `crates/ai-workspace-cli` (the command line, kept and
tested but run from source). Both depend on the core and neither holds engine logic.

---

### Layer 2 — Workspace Core

This is the heart of the application.

Responsibilities

* Workspace lifecycle
* Session lifecycle
* Context assembly
* Permission validation
* Configuration loading

Everything flows through this layer.

Implemented by `Engine` and `Session` in `crates/ai-workspace-core`. Both return data to the
front end; neither prints nor prompts.

---

### Layer 3 — Project Manager

Responsibilities

* Discover projects
* Create projects
* Load Base
* Load Project metadata
* Load Resources
* Validate directory structure

This layer knows the filesystem.

Nothing else should.

---

### Layer 4 — Context Builder

Responsibilities

* Determine which knowledge is relevant
* Assemble prompts
* Merge Base and Project knowledge
* Include temporary resources

The Context Builder decides **what** the AI sees.

The LLM never reads files directly.

---

### Layer 5 — Search Engine

Initial implementation

Simple filesystem search.

Future implementations

* RAG
* Embeddings
* Vector database

The rest of the application should not know which implementation is used.

---

### Layer 6 — Runtime Manager

Responsibilities

* Start Ollama
* Stop Ollama
* Start UI
* Stop UI
* Health checks
* Runtime status
* Send chat requests to the LLM

Later it may support multiple runtimes.

Examples

* Ollama
* LM Studio
* vLLM

---

## Workspace Lifecycle

```txt
Launch

↓

Select Workspace

↓

Load Configuration

↓

Load Base

↓

Load Project

↓

Load Resources

↓

Build Context

↓

Ensure Runtime

↓

Launch User Interface

↓

Interactive Session

↓

Shutdown

↓

Cleanup
```

---

## Filesystem Layout

```txt
~/AI-Workspace/

Base/

Projects/

Cache/

Logs/

Config/
```

Everything user-created belongs here.

No hidden application state should exist elsewhere unless required by external software.

`Projects/Archive/` holds archived projects, whole and unchanged; a project is archived
because of where its folder is, with no index. A deleted project goes to the user's
desktop Trash; it is erased only when the Trash cannot take it and the person confirms a
second time (ADR-0015).

---

## Base Layout

```txt
Base/

Common/

Identity/

Linux/

Fedora/

Development/
```

Shared knowledge.

Loaded into every workspace.

---

## Project Layout

```txt
Project/

Knowledge/

Specs/

Resources/

Session/

README.md
```

Projects are isolated.

Projects never access each other.

---

## Session Model

A session contains

* Workspace
* Runtime
* Active permissions
* Temporary resources

A session never modifies permanent knowledge automatically.

---

## Permission Model

Permissions are explicit.

Default permissions

```txt
Base/

Selected Project/
```

Temporary permissions

```txt
Downloads/

Git repository/

PDFs/

External documentation/
```

Temporary permissions disappear when the session ends.

---

## Runtime Abstraction

Workspace Core should never know how an LLM works.

Instead it communicates with a Runtime interface.

Example

```txt
Workspace Core

↓

Runtime

↓

Ollama
```

This carries both control traffic (start, stop, health checks) and chat
messages: Workspace Core hands Runtime a resolved model name and the current
conversation, and Runtime is responsible for however that reaches the LLM
(HTTP call, local socket, or otherwise).

A future runtime should be replaceable without changing Workspace Core.

Ollama can be started two ways, chosen by `runtime` in `workspace.toml`: the installed
`ollama serve`, or the Ollama image in a Podman container (ADR-0016). Either way the app
talks to `127.0.0.1:11434` and uses whatever already answers there. An Ollama the app starts
gets `OLLAMA_NO_CLOUD=1`, so it does not contact `ollama.com` on its own (ADR-0019).

---

## Search Abstraction

Search should be replaceable.

Phase 1

Filesystem lookup

↓

Phase 2

Document search

↓

Phase 3

RAG

↓

Phase 4

Hybrid search

No other component should depend on the implementation.

---

## Configuration

Configuration should be human-readable.

Preferred format

```txt
TOML
```

Examples

```txt
config.toml

workspace.toml

runtime.toml
```

Configuration should never require recompiling the application.

---

## Logging

Logging should be structured.

Separate logs for

* Workspace
* Runtime
* Search
* Errors

Future versions may support debug logging.

---

## Error Handling

Errors should be descriptive.

The application should prefer

Explain

↓

Suggest

↓

Recover

Instead of immediately terminating whenever possible.

---

## Security

Principles

* Local-first
* Rootless by default
* Least privilege
* Explicit permissions
* No automatic write access
* No hidden background services

Every permission should be visible to the user.

---

## Technology Roadmap

The architecture intentionally avoids binding to a specific technology too early.

Current direction

Language

* Rust

Runtime

* Podman
* Quadlet
* Ollama

Configuration

* TOML

Knowledge

* Markdown

Platform

* Linux on x86_64: Fedora, Ubuntu 24.04+, Debian 13+, Linux Mint 22+, and other
  distributions through the AppImage (ADR-0017)
* Windows 11 on x64, through a per-user NSIS installer, with Ollama for Windows; Ollama in
  Podman is Linux only (ADR-0020). The window's WebView2 runs with its own background
  requests turned off and only `localhost` names resolving (ADR-0022)

Future technology choices should support—not redefine—the architecture.

---

## Architectural Rules

The following rules should never be broken.

1. Filesystem is the source of truth.
2. Projects are isolated.
3. Base is shared.
4. Business logic never depends on UI.
5. Business logic never depends on a specific LLM.
6. Search implementation is replaceable.
7. Every component should have one responsibility.
8. New features should extend the architecture, not replace it.
9. The system should remain understandable after years of development.
10. Simplicity is preferred over cleverness.
