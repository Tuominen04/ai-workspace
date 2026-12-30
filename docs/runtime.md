# Runtime

How the app reaches the model: Ollama on `127.0.0.1:11434`, the only runtime so far. The code
is `RuntimeManager` in `crates/ai-workspace-core/src/runtime.rs`; nothing else in the app
talks to Ollama. Supporting llama.cpp as a second runtime is planned for v1.4
([spec](../specs/016-llama-cpp-runtime/spec.md); installing it to test:
[llama-cpp-install.md](llama-cpp-install.md)); how the core stays independent of the runtime is in
[ARCHITECTURE.md](../ARCHITECTURE.md), "Runtime Abstraction".

## Is Ollama already running?

When a session opens, the app sends `GET /api/version` to `127.0.0.1:11434`. If anything
answers, the app uses it and never starts or stops it: the Ollama service, the Windows tray
app, or a container you started yourself. Only when nothing answers does the app start Ollama,
as below, and then it stops what it started when the session ends.

## Starting Ollama (ADR-0016)

`runtime` in `Config/workspace.toml` says how Ollama is started when nothing answers on
`127.0.0.1:11434`; whatever already answers there is always used instead.

- `"ollama"` (the default): `ollama serve`, stopped again when the session ends.
- `"podman"`: the Ollama image as the container `ai-workspace-ollama`, with
  `podman run --detach --rm --pull=never --publish 127.0.0.1:11434:11434
  --volume ai-workspace-ollama:/root/.ollama <image>`, plus `--device nvidia.com/gpu=all`
  for `gpu = "nvidia"` or `--device /dev/kfd --device /dev/dri` (and the `rocm` image) for
  `gpu = "amd"`. With either, also `--security-opt=label=disable`: Fedora's SELinux
  labelling otherwise keeps Ollama in the container from using the card, and it runs on the
  CPU without saying so. Only this container, only with a GPU; it still sees nothing of the
  computer but its model volume. A missing image is reported with its `podman pull` command; the app never
  pulls. A container the app started is stopped (and so removed) when the session ends; a
  leftover stopped container of that name is removed first; any other container is never
  touched. The volume keeps the models.

Either way the app then waits until Ollama answers an HTTP request (`GET /api/version`), up
to 30 seconds for the container and 10 for `ollama serve`, before the session asks it
anything. An open port is not enough: rootless Podman opens the published port as soon as the
container starts, before Ollama inside listens, and a request then is reset. Something that
already holds the port gets the same wait, so a container still starting up is used once it
answers.

An Ollama the app starts gets `OLLAMA_NO_CLOUD=1` (in the container too), so it does not
contact `ollama.com` on its own (ADR-0019). An Ollama that was already running keeps its own
settings; the [user guide](user-guide.md#privacy) says how to set the variable for it.

## On Windows (ADR-0020)

- `ollama serve` is started without a console window, inside a job object, so the model
  runners Ollama starts stop with it when the session ends or the app quits.
- `runtime = "podman"` is refused with an error that says so: Podman needs a virtual machine
  on Windows, and the app does not manage one.

## A model's own instructions (ADR-0012)

When a session opens, the runtime asks Ollama about the session's model
(`POST /api/show`). If the model's Modelfile has a `SYSTEM` prompt, every
request's system message is that prompt first, unchanged, followed by the
workspace context. Ollama uses a request's system message instead of the
Modelfile's, so without this the model's rules would be dropped. A model
without a `SYSTEM` prompt gets the context alone, as before. If Ollama cannot
be asked, the session goes on with the context alone, and both front ends say
so (the CLI's `Model:` line, the desktop chat's model line).

The context starts with the app's own rules (`CONTEXT_RULES` in `context.rs`): facts about the
workspace come from the context and are not guessed, and general questions may be answered from
the model's own knowledge, marked as not from the workspace.

## Streamed replies (ADR-0013)

Chat requests use `stream: true`: Ollama sends the reply as newline-delimited
JSON pieces, and the app reads them as they come. The request waits up to 10
seconds to connect and up to 5 minutes for each next piece (room for a large
model to load before its first word), with no limit on the whole answer. A
piece carrying `error`, or a stream that ends without `done`, fails the
request. The desktop app shows the reply as it grows; the command line prints
it when it is complete. Everything still goes only to `127.0.0.1:11434`.
