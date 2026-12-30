# Implementation Plan: llama.cpp as a second runtime (1.4)

**Spec**: `specs/016-llama-cpp-runtime/spec.md` · **Decision**: ADR-0028 (written with pull request 1)

## Approach

### One runtime interface, two backends

Today `RuntimeManager` in `runtime.rs` (986 lines) mixes three things: starting and stopping
Ollama (`ollama serve` or Podman), Ollama's HTTP API (`/api/chat`, `/api/tags`, `/api/show`),
and the types the session uses (`ChatMessage`, `ChatOptions`, `ChatReply`, `ModelInfo`).

Split it into a `runtime/` module:

- `runtime/mod.rs`: the shared types, unchanged for callers, and `RuntimeManager`, which holds a
  `Backend` and the process it started, if any. Its public methods keep their meaning:
  `ensure_runtime`, `stream_chat`, `installed_models`, `show_model`.
- `runtime/ollama.rs`: today's Ollama code, moved, behavior unchanged (FR-006).
- `runtime/llama_cpp.rs`: `llama-server` (start, `/health`, `/v1/models`, `/props`,
  `/v1/chat/completions` with server-sent events).
- `runtime/process.rs`: what both share: `child_command`, the Windows job object, waiting for an
  HTTP answer, stopping what was started.

`Backend` is an `enum { Ollama(OllamaSettings), LlamaCpp(LlamaCppSettings) }` dispatched with
`match`, not a trait object: there are two backends, both known at compile time, and a `match`
keeps each one's differences visible (an OpenAI-compatible backend for other servers can be a
third variant later). `session.rs` and `engine.rs` keep calling `RuntimeManager` and only ask
it for names to show: `runtime_label()` ("Ollama", "llama.cpp") and `model_hint(model)` (the
`ollama pull` command or "put `<model>.gguf` in `<models_dir>`"), replacing the Ollama wording
they carry now (`pull_command` and the "not installed in Ollama" message in `error.rs`).

### Configuration

`config.rs`: `Runtime` gains `LlamaCpp`, serialized as `"llama.cpp"` (`#[serde(rename)]`), and
`WorkspaceConfig` gains `#[serde(default)] llama_cpp: LlamaCppSettings { models_dir:
Option<PathBuf>, port: u16 (9931), server: Option<String> }`, not written when default.
`models_dir` accepts `~`. Reading the 1.0 fixture is unchanged (`format_tests.rs`).
`docs/workspace-format.md` lists the new keys.

### Mapping llama.cpp's API to what the session needs

| Session needs | Ollama (today) | llama.cpp |
| --- | --- | --- |
| Is it running? | `GET /api/version` | `GET /health` (200 ok, 503 still loading) |
| Installed models | `GET /api/tags` | `GET /v1/models` (`id` of each entry) |
| Window and max window | `POST /api/show` | `GET /props?model=<id>` → `default_generation_settings.n_ctx`; `/v1/models` `meta.n_ctx_train` when loaded |
| Model's own instructions | Modelfile `SYSTEM` | none (`ModelInfo.system = None`) |
| Chat | `POST /api/chat`, NDJSON | `POST /v1/chat/completions`, `stream: true`, SSE `data:` lines, `[DONE]` |
| Cut off | `done_reason: "length"` | `finish_reason: "length"` |
| Window per request | `options.num_ctx` | not sent: fixed by `--ctx-size` at start |

The ten-second connect wait stays. The five-minute wait for the next piece starts with the first
piece; before it, the request waits as long as `/health` answers (spec, User Story 1, scenario 6;
provisional). Pull request 2 checks that `llama-server` answers `/health` while it reads a long
context.

### Starting llama-server

`llama-server --models-dir <dir> --host 127.0.0.1 --port <port> --ctx-size 32768 --api-key
<random>` (router mode: models load on their first request). The key is 32 random bytes,
hex, from the OS (`getrandom` is already in `Cargo.lock`; make it a direct dependency of the
core), kept only in memory and sent as `Authorization: Bearer`. Wait up to 30 seconds
for `/health`, as for the Podman container. Stop as `ollama serve` is stopped. If the open
question on Fedora 45's build (spec, question 2) shows no router mode, fall back to
`-m <dir>/<model>.gguf` and restart when the model changes.

### Runtime settings in the app (User Story 4)

- `config.rs`: `RuntimeChoices` (runtime, how it starts, graphics, models folder, port, Podman
  image) read from `WorkspaceConfig`, and `save_runtime_choices` that edits
  `Config/workspace.toml` with `toml_edit` (already in `Cargo.lock` through `toml`; make it a
  direct dependency), so the person's comments and unknown keys survive. Only `config.rs`
  writes the file, as now.
- `engine.rs`: `Engine::runtime_options()` returns each choice with `available: bool` and a
  reason ("Unavailable on Windows", "Podman is not installed", "Set when llama-server was
  started") and what answers now; `Engine::set_runtime_choices(...)` runs the validation gate,
  then saves. Program lookups (is `podman`, `ollama`, `llama-server` on `PATH`) live in
  `runtime/process.rs`.
- Graphics: `ChatOptions` gains `num_gpu: Option<u32>`, sent as `options.num_gpu = 0` for
  Ollama with CPU only; `llama-server` gets `--device none`.
- Desktop: a **Runtime** section in `ConfigPanel.tsx` with three radio groups (runtime, how it
  starts, graphics), disabled options with their reason beside them, a folder picker for the
  models folder, **Save**/**Cancel**. Two `src-tauri` commands, one core call each.
- Tests: the file keeps a comment and an unknown key after saving; Podman is refused on
  Windows by the core too (not only greyed out in the interface); the gate blocks saving;
  `num_gpu` is sent; the e2e stub shows the greyed Podman choice on Windows.

### Desktop

`dto.rs` and the bindings carry the runtime label and the model hint; `ConfigurationPanel`
shows "Runs models with: llama.cpp", the models folder and the port; the model picker's hint
and **?** text name the models folder for llama.cpp. The e2e stub engine gets a llama.cpp
case. No new `invoke`s beyond what the bindings regenerate.

## Pull requests, in order

0. **This one**: the spec, this plan and `docs/llama-cpp-install.md` (documentation only).
1. **Split `runtime.rs`, no behavior change**: the `runtime/` module (`mod.rs`, `ollama.rs`,
   `process.rs`). A pure move: the public paths and all behavior stay. ADR-0028 and
   `ARCHITECTURE.md` (Module details). `Backend` and the label and hint methods arrive with
   pull request 2, where there are two backends to tell apart.
2. **llama.cpp, using a running server** (User Story 1): config keys, `runtime/llama_cpp.rs`,
   CLI output. Tests in `runtime_tests.rs` against a small local HTTP server in the test (as
   the existing `slow_server`): health, models, window, SSE streaming, `length`, error event,
   missing model; `format_tests.rs` still reads the fixture; a config test for the new keys.
3. **Starting and stopping llama-server** (User Story 2): start arguments, API key, wait,
   stop, Windows job object, the not-installed and no-models-folder messages. Tests for the
   argument list and the refusals; starting a real server is left to the release tests.
4. **Runtime settings in the app** (User Story 4): choices, saving with comments kept, the
   graphics choice, the **Runtime** section in Configuration, tests as above. The user guide's
   "Running Ollama in Podman" steps change from editing the file to choosing it in the app.
5. **Desktop and documentation** (User Stories 3 and 5): model picker, messages; README,
   user guide, `docs/runtime.md`, CHANGELOG; e2e case.
6. **Release tests**: app tests (`desktop/app-tests`) gain a llama.cpp run where a
   `llama-server` and a small model are available (skipped otherwise, as the stopped-Ollama
   checks are in the Fedora container); `docs/checklist/v1.4.0.md`.

Each pull request runs `scripts/check.sh` (with `shell`/`e2e` for 4, 5 and 6).
