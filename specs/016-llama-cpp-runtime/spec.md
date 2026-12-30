# Feature Specification: llama.cpp as a second runtime (1.4)

**Feature Branch**: `[016-llama-cpp-runtime]`

**Created**: 2026-12-29

**Status**: Draft

**Input**: The maintainer, after 1.3.0: v1.4 is the runtime abstraction from the roadmap, with llama.cpp (`llama-server`) as the second runtime next to Ollama. They are installing llama.cpp now on their Fedora laptop to test, and keep Ollama installed too (one runs at a time). The installation guide is `docs/llama-cpp-install.md`. Added after the first draft: the runtime, how it runs and whether the graphics card is used are chosen in the app, not by editing files; a choice that cannot work on this system stays visible, greyed out, with the reason (for example Podman on Windows). Checked against llama.cpp build b13806 (2026-12-29) and Fedora 45's package (b9840). The design is in `plan.md`; the decision will be recorded as ADR-0028 when the first implementation pull request lands.

## Why

Ollama is the only runtime the app can use. llama.cpp is what Ollama is built on: it runs any GGUF file directly, uses integrated graphics through Vulkan where Ollama's packages often run on the CPU, and needs no service. `ARCHITECTURE.md` ("Runtime Abstraction") already says the core must not know which runtime answers; today `RuntimeManager` speaks only Ollama's API, so this is the first time that promise is tested.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Chat through a llama-server that is running (Priority: P1)

Someone started `llama-server` themselves (from the terminal, as in "Trying llama-server before 1.4" below) and set the workspace to use llama.cpp. Chats work as they do with Ollama.

**Why this priority**: It is the smallest useful step and needs nothing from the app but talking to the server.

**Independent Test**: With `runtime = "llama.cpp"` in `Config/workspace.toml` and `llama-server --models-dir ~/llama-models --port 9931` running, open a project's chat and send a message: the reply streams, the model line names the llama.cpp model, the context panel shows the window the server reports.

**Acceptance Scenarios**:

1. **Given** `runtime = "llama.cpp"` and something answering `GET /health` on `127.0.0.1:<port>` (default 9931), **When** a session opens, **Then** the app uses it, says "Using llama.cpp already running on 127.0.0.1:9931", and never stops it.
2. **Given** a message, **When** it is sent, **Then** the request is `POST /v1/chat/completions` with `stream: true`, the project's `model`, the system message (rules and context) and the conversation, and the reply is shown as it arrives (server-sent events, ending at `data: [DONE]`).
3. **Given** the server reports the model's window (`n_ctx`, from `GET /props?model=<model>` or the loaded model's metadata), **When** the context is built, **Then** the budget follows that window as it does for Ollama (ADR-0023); if it reports none, the fixed budget is used and the panel says the window is unknown.
4. **Given** a reply that ends with `finish_reason` `length`, **When** it is shown, **Then** the cut-off note appears, as with Ollama.
5. **Given** the project's model is not one the server lists in `GET /v1/models`, **When** a session opens or a message is sent, **Then** the message names the model and says to put its `.gguf` file in the models folder (not an `ollama pull` command).
6. **Given** a reply that has started, **When** nothing more arrives for five minutes, or the server sends an error event, **Then** the request fails with a message that says llama.cpp, as the Ollama messages do now. **Given** the server is still reading the context (no piece of the reply yet), **Then** there is no time limit while `GET /health` answers; if it stops answering, the request fails. *Provisional, to confirm in review:* the maintainer has not decided this yet (see "Measured on the maintainer's laptop" for why five minutes from the start is too short).

---

### User Story 2 - The app starts llama-server when none is running (Priority: P1)

As with `ollama serve` today, nothing has to be started by hand.

**Why this priority**: Without it, every session needs a terminal; with Ollama the app does this already.

**Independent Test**: With `runtime = "llama.cpp"`, `[llama_cpp] models_dir` set and nothing on port 9931, open a session: the app starts `llama-server`, waits for `/health`, chats, and stops the server when the session ends or the app quits.

**Acceptance Scenarios**:

1. **Given** nothing answers on the port, **When** a session opens, **Then** the app runs `llama-server --models-dir <models_dir> --host 127.0.0.1 --port <port> --ctx-size <window>` with a random API key for this run (`--api-key`, sent as a bearer token on every request), waits up to 30 seconds for `GET /health` to answer, and says "Started llama.cpp".
2. **Given** the app started it, **When** the session ends or the app quits (on Windows too, in a job object as for Ollama), **Then** it is stopped; a server the app did not start is never stopped.
3. **Given** `llama-server` is not installed (not on `PATH` and no `server` path set), **When** a session opens, **Then** the message says llama.cpp is not installed and points to the install guide.
4. **Given** `models_dir` is not set or does not exist, **When** the app would start the server, **Then** it refuses with a message naming the setting, and starts nothing.
5. **Given** the server the app started, **Then** it never downloads anything: the app never passes `-hf` or any other download option.

---

### User Story 3 - Choose a llama.cpp model per project (Priority: P2)

**Acceptance Scenarios**:

1. **Given** the llama.cpp runtime, **When** **Change** is pressed on a project's Overview, **Then** the models suggested are those `GET /v1/models` lists (the `.gguf` file names without `.gguf`), and the hint says they come from the models folder.
2. **Given** a project whose `model` was written for Ollama (such as `qwen3:8b`), **When** the workspace uses llama.cpp, **Then** validation does not fail; the chat says the model is not in the models folder (User Story 1, scenario 5).

---

### User Story 4 - Choose the runtime in the app, not in files (Priority: P1)

Someone switches between Ollama and llama.cpp, between the installed Ollama and Ollama in Podman, and between the graphics card and the CPU, in **Configuration**, without opening `workspace.toml`.

**Why this priority**: Today every one of these choices means editing `Config/workspace.toml` by hand (user guide, "Running Ollama in Podman"); with a second runtime there are more of them.

**Independent Test**: On Windows, open **Configuration**: the Podman choice is shown greyed out with "Unavailable on Windows". On Fedora, choose llama.cpp, pick the models folder, choose **CPU only**, and save: `workspace.toml` has `runtime = "llama.cpp"` and the new keys, its other lines and comments are unchanged, and the next chat runs on llama.cpp without the graphics card.

**How the choices fit together.** Three choices, each depending on the one before. Something already running on the runtime's port is always used as it is (as in 1.3), so these choices apply to what the app starts itself:

| 1. Runtime | 2. How the app starts it | 3. Graphics | Linux | Windows |
| --- | --- | --- | --- | --- |
| Ollama | Installed Ollama (`ollama serve`) | Automatic, or CPU only | yes | yes |
| Ollama | Podman container | CPU only, NVIDIA, or AMD | yes | greyed: "Unavailable on Windows" |
| llama.cpp | Installed `llama-server` | Automatic, or CPU only | yes | yes |

- **A service or app already running** (the `ollama` systemd service, Ollama's Windows tray app, a `llama-server` started by hand) is not a choice in step 2: the app does not start, stop or configure it, because a system service needs administrator rights and belongs to the system. **Configuration** shows it as a status line instead, such as "Ollama is already running on 127.0.0.1:11434; the app uses it as it is", with a short note on what that means for the choices below it.
- **Graphics, Automatic** means the runtime decides: it uses a supported card if it finds one, else the CPU. The app cannot make a runtime use a card it does not support (for example Ollama with most integrated Radeon graphics); the user guide says what to install for that.
- **Graphics, CPU only**: for an Ollama the app starts, and also for one already running, each chat request carries `options.num_gpu = 0` (no layers on the card); for `llama-server` the app starts, `--device none`. For a `llama-server` already running, the graphics were chosen when it was started: the choice is greyed out with "Set when llama-server was started".
- **Podman, graphics**: the existing `[podman] gpu` setting (none, NVIDIA, AMD), shown as three choices.

**Acceptance Scenarios**:

1. **Given** **Configuration**, **When** it opens, **Then** a **Runtime** section shows the three choices above with the current settings selected, and, below them, which runtime answers now (or that none does).
2. **Given** Windows, **Then** the Podman choice is shown greyed out with "Unavailable on Windows" and cannot be selected. **Given** a choice that is possible on this system but whose program is missing (Podman, Ollama or `llama-server` not found), **Then** it stays selectable and says "not installed", with a link to the install steps, so it can be chosen before installing.
3. **Given** llama.cpp, **Then** the section also shows the models folder (a folder picker) and the port (9931 by default); **given** Podman, the image.
4. **Given** a change, **When** **Save** is pressed, **Then** the core writes only the changed keys of `Config/workspace.toml`, keeping its other lines and comments, after the validation gate (as other mutating commands do); **Cancel** changes nothing. The file stays the source of truth: editing it by hand works as before and the section shows what it says.
5. **Given** an open chat, **When** the runtime settings are saved, **Then** the open chat keeps its runtime and a note says the change applies to the next chat; the next session uses the new settings.
6. **Given** the CLI, **Then** it keeps reading the same keys; no new CLI command is needed (`config` may show them).

---

### User Story 5 - Configuration shows the llama.cpp settings (Priority: P2)

1. **Given** **Configuration** with llama.cpp, **Then** it shows "Runs models with: llama.cpp", the models folder and the port (User Story 4).

### Edge Cases

- Another program holds the port and does not answer `/health` as llama.cpp: the session fails with a message naming the port and the setting to change.
- An older `llama-server` that listens on 8080 by default: the app always passes `--port`, so the default does not matter; for a server started by hand, `port` in `[llama_cpp]` must match.
- A model too large for memory: llama.cpp's error is shown, as Ollama's are.
- The graphics driver resets during a request (`device lost on Vulkan0`; seen once, while two benchmarks ran at the same time): the request fails with a message that says the graphics failed and names the **CPU only** choice; the app does not keep waiting.
- Both Ollama and llama.cpp are installed: only the configured runtime is used or started; the other is never touched.
- A server started by hand with `--api-key`: out of scope for 1.4 (see below); the app's message for a `401` says the server needs a key the app does not have.

## Requirements *(mandatory)*

- **FR-001**: `Config/workspace.toml` takes `runtime = "llama.cpp"` and an optional `[llama_cpp]` table: `models_dir` (path), `port` (default 9931), `server` (command or path, default `llama-server`), `gpu` (`"auto"` or `"cpu"`, default `"auto"`), and an optional `[ollama]` table with `gpu` (`"auto"` or `"cpu"`). New keys have defaults; the 1.0 fixture reads unchanged and still means Ollama (ADR-0016).
- **FR-001a**: Every runtime setting can be changed in **Configuration** (User Story 4); the core writes `workspace.toml` keeping unknown keys and comments (`toml_edit`), and only `config.rs` writes it.
- **FR-002**: The core reaches the runtime only through `runtime.rs` (or a `runtime/` module); `session.rs` and `engine.rs` do not know which runtime answers, beyond the names and messages they show.
- **FR-003**: llama.cpp is reached on `127.0.0.1` only, through its OpenAI-compatible API (`/health`, `/v1/models`, `/props`, `/v1/chat/completions`). Nothing new is sent anywhere else, and no telemetry is added.
- **FR-004**: A server the app starts listens on `127.0.0.1` only and requires a per-run random API key, because `llama-server` otherwise accepts requests from any web page in the person's browser (CORS allows all origins).
- **FR-005**: The app never downloads models or llama.cpp itself.
- **FR-006**: Ollama and Ollama in Podman behave exactly as in 1.3 when `runtime` is `"ollama"` or `"podman"`.
- **FR-007**: The oldest supported `llama-server` is the one in the current Fedora release (b9840 on Fedora 45); options the app passes must exist there.
- **FR-008**: The README, user guide (Models, Privacy, When something goes wrong), `docs/runtime.md`, `docs/workspace-format.md` and `docs/llama-cpp-install.md` describe the result; CHANGELOG lines are added.

## Out of scope for 1.4

- Running Ollama and llama.cpp side by side, or a runtime per project: one runtime per workspace.
- A per-project `context_window` with llama.cpp: the window is set when the server starts (`--ctx-size`); a project setting would mean restarting it. The server's window is shown, and the project setting is ignored with a note. Revisit after 1.4.
- Using a hand-started server that needs an API key, or one on another computer.
- Starting, stopping or configuring the `ollama` systemd service or Ollama's Windows app from AI Workspace (User Story 4).
- Choosing one graphics card among several: Automatic or CPU only for now.
- Downloading or converting models, sharing Ollama's model store, and the llama.cpp Podman image.
- Other OpenAI-compatible servers (LM Studio, vLLM). The design should not rule them out.
- macOS (as for every release until there is hardware to test on).

## Open questions

Answered by the maintainer's testing (installed with `docs/llama-cpp-install.md`, tried as in the next section), before the implementation pull requests:

1. Does `--list-devices` find the integrated Radeon with the Vulkan release build, and is it faster than the CPU for a 32k-token context? This decides what the user guide recommends. **Partly answered:** it is found, and reads the context about 2.3 times as fast as the CPU but writes the reply more slowly (measured with 4,096 tokens, not 32k; see below). Automatic stays the default and the Vulkan build the recommendation.
2. Does Fedora 45's `llama-server` (b9840) support `--models-dir` (router mode)? If not, FR-007 decides between a newer minimum build and a single-model mode (`-m <models_dir>/<model>.gguf`, restarted when the model changes). **Open:** router mode works on the release build b13815; b9840 is not tested.
3. Does a 32,768-token window load for a 4B and an 8B model in 32 GB of memory? **Partly answered:** it loads for Qwen3 4B, though only about 1,400 tokens of it were used; 8B is not tested.
4. Does `options.num_gpu = 0` keep current Ollama versions on the CPU, and does `--device none` do the same for Fedora 45's `llama-server`? (Checked in the pull request that adds the choice.) **Open:** zero layers on the card is not the same as CPU only. In llama.cpp, `-ngl 0` ran at the speed of the graphics, while `-dev none` ran at a clearly different one. So `num_gpu = 0` must be shown to keep Ollama off the card, not assumed to; `--device none` looks right but is not tested on b9840.

### Measured on the maintainer's laptop

2026-12-30, Fedora 45, integrated Radeon (RADV RENOIR), llama.cpp b13815 (Vulkan release build), Qwen3 4B `Q4_K_M`, with `llama-bench -p 4096 -n 64 -r 2`:

| Setup | Runs | Reading the context (`pp4096`) | Writing the reply (`tg64`) |
| --- | --- | --- | --- |
| Graphics (`-dev Vulkan0`) | 2 | 55.2 and 61.5 tokens/s | 8.1 and 9.0 tokens/s |
| Graphics, no layers (`-dev Vulkan0 -ngl 0`) | 1 | 59.0 tokens/s | 8.8 tokens/s |
| CPU only (`-dev none`) | 2 | 26.1 and 25.5 tokens/s | 11.6 and 11.1 tokens/s |

Estimated from these, not measured: reading a full 32,768-token context takes about 9 minutes with the graphics and 21 on the CPU, and five minutes is enough for about 17,000 and 8,000 tokens. Larger contexts may read more slowly than this. Reusing the context already read, so that a follow-up message does not read it again, therefore matters more than the choice of graphics.

## Trying llama-server before 1.4

After installing (`docs/llama-cpp-install.md`), these steps show that `llama-server` works on its own and answer the open questions above. Ollama can stay installed; run a model in only one of them at a time, since each loaded model takes its own memory.

1. **A model.** Qwen3 4B in its 2.5 GB `Q4_K_M` file is enough; keep `.gguf` files in one folder outside the workspace (on Windows, download the same address with a browser):

   ```bash
   mkdir -p ~/llama-models
   curl -L -o ~/llama-models/Qwen3-4B-Q4_K_M.gguf \
     https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf
   ```

   A smaller first try: `Qwen/Qwen3-1.7B-GGUF`, file `Qwen3-1.7B-Q8_0.gguf` (1.8 GB).

2. **One model**, with the 32,768-token window the app uses. Always give `--port`: older builds (Fedora's) default to 8080, newer ones to 9931.

   ```bash
   llama-server -m ~/llama-models/Qwen3-4B-Q4_K_M.gguf -c 32768 --host 127.0.0.1 --port 9931
   ```

   When it prints that it is listening on port 9931, in another terminal (`curl.exe` on Windows):

   ```bash
   curl http://127.0.0.1:9931/health
   curl http://127.0.0.1:9931/v1/chat/completions \
     -H "Content-Type: application/json" \
     -d '{"messages":[{"role":"user","content":"Say hello in Finnish."}]}'
   ```

   The first prints `{"status":"ok"}`, the second a JSON answer. `http://127.0.0.1:9931` in a browser is llama.cpp's own chat page. Ctrl+C stops it.

3. **A models folder** (router mode, what the app is planned to start):

   ```bash
   llama-server --models-dir ~/llama-models -c 32768 --host 127.0.0.1 --port 9931
   curl http://127.0.0.1:9931/v1/models
   ```

   Each file is listed by its name without `.gguf` (`Qwen3-4B-Q4_K_M`), "unloaded"; a chat request with that `model` loads it.

4. **Note:** the build and how it was installed (`llama-server --version`); whether `--list-devices` found the graphics and the `tokens per second` the server prints for each answer; whether step 3 works on that build; whether the 32k window loads, and the memory it takes (System Monitor).

Keep `--host 127.0.0.1`: `llama-server` accepts requests from any web page in the browser and has no password unless given `--api-key` (FR-004). With `-m` or `--models-dir` it reads only local files; its `-hf` option downloads from Hugging Face, which the app never uses (FR-005).

## Success Criteria

- **SC-001**: On the maintainer's Fedora laptop and Windows 11 machine, a project chats through llama.cpp started by the app and through one started by hand, with streaming, the context panel and the cut-off note working.
- **SC-002**: With `runtime = "ollama"`, the 1.3 release tests pass unchanged.
- **SC-003**: `docs/checklist/v1.4.0.md` covers both runtimes on Fedora and Windows.
