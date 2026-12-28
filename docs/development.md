# Development

For working on AI Workspace itself. Building, testing and the code layout are in
[CLAUDE.md](../CLAUDE.md) (commands) and [ARCHITECTURE.md](../ARCHITECTURE.md); decisions are
recorded in [DECISIONS.md](../DECISIONS.md); how a release is made is in
[release.md](release.md); the desktop app's internals are in [desktop.md](desktop.md). How the
engine works: [context_builder.md](context_builder.md) (what the model is given),
[runtime.md](runtime.md) (how Ollama is reached), [permissions.md](permissions.md) and
[workspace-format.md](workspace-format.md) (every file the app reads or writes).

## Running from source

- **Core and command line:** `cargo build`, `cargo test --workspace`, `cargo run -- <args>`.
- **Desktop app** (needs WebKitGTK and Node on Linux; the Visual Studio Build Tools and Node
  on Windows, see `docs/desktop.md`): from `desktop/`, `npm ci`, then `npm run tauri dev`.

Set `AI_WORKSPACE_HOME` to a scratch folder while trying things, so your real workspace is
never touched:

```bash
AI_WORKSPACE_HOME=/tmp/ai-test cargo run -- init
```

## Command line (from source)

The command-line front end is kept in the repository and tested, but no longer
released (ADR-0010). Run it from a checkout with `cargo run -- <args>`; the
commands below are written as the binary is named, `ai-workspace`, and
`ai-workspace --help` lists them. The app does the same things from its window
(ADR-0011).

```text
ai-workspace                    # an interactive chat session in a project
ai-workspace init
ai-workspace status
ai-workspace validate
ai-workspace config show
ai-workspace config set-root PATH
ai-workspace project create --name NAME [--description TEXT]
ai-workspace project show PROJECT
ai-workspace project set-model PROJECT [MODEL]
ai-workspace permission grant [--project PROJECT] --path PATH
ai-workspace permission view [--project PROJECT] [--filter TEXT] [--page N] [--page-size N]
ai-workspace permission revoke [--project PROJECT] --path PATH
ai-workspace search --query TEXT [--project PROJECT] [--limit N]
```

`ai-workspace validate` always runs and reports what to fix. `project create`, `project show`,
`project set-model`, the `permission` commands and `search` run the validation gate first and
refuse while blocking issues exist; so do the desktop's clone and rename. The permission
commands are described in [permissions.md](permissions.md).
