# Installing llama.cpp

[llama.cpp](https://github.com/ggml-org/llama.cpp) runs a model from a single `.gguf` file.
Its server, `llama-server`, is the second runtime planned for AI Workspace 1.4
([spec](../specs/016-llama-cpp-runtime/spec.md)). **AI Workspace 1.3 does not use it yet**:
this page is for installing it now and trying it on its own, so that 1.4 can be tested on real
machines. The app's own steps (choosing the runtime, the models folder) will be added to the
[user guide](user-guide.md) with 1.4.

## Next to Ollama

llama.cpp and Ollama can both stay installed. They are separate programs with their own
models and their own ports: Ollama answers on `127.0.0.1:11434`, and on this page
`llama-server` answers on `127.0.0.1:9931`. Run one at a time on a laptop, though: each loaded
model takes its own memory (a 4B model about 3 GB, an 8B model about 6 GB, more with a large
context window). Ollama unloads an idle model after five minutes; to free it at once, run
`ollama stop <model>`, or stop the service with `sudo systemctl stop ollama`.

Models are not shared: Ollama keeps its downloads in its own store, and llama.cpp reads plain
`.gguf` files. The same model has to be downloaded once for each.

## Fedora and other Linux

There are two ways. The release build from llama.cpp is recommended on a computer with
integrated Radeon graphics (such as a ThinkPad with a Ryzen 5000U), because it can use the
graphics through Vulkan. Fedora's own package is easier to keep up to date but older, and it
is built for the CPU and AMD's ROCm, which does not support most integrated graphics.

### The release build (Vulkan, recommended)

1. Install the two system libraries it needs (Fedora Workstation and KDE usually have both
   already):

   ```bash
   sudo dnf install vulkan-loader libgomp
   ```

   On Ubuntu or Debian: `sudo apt install libvulkan1 libgomp1`.

2. Download and unpack the latest Linux Vulkan build. The
   [releases page](https://github.com/ggml-org/llama.cpp/releases) lists them; the file is
   `llama-<build>-bin-ubuntu-vulkan-x64.tar.gz` and works on Fedora too. For example, build
   b13806:

   ```bash
   mkdir -p ~/.local/opt && cd ~/.local/opt
   curl -LO https://github.com/ggml-org/llama.cpp/releases/download/b13806/llama-b13806-bin-ubuntu-vulkan-x64.tar.gz
   tar -xzf llama-b13806-bin-ubuntu-vulkan-x64.tar.gz
   ln -sfn ~/.local/opt/llama-b13806 ~/.local/opt/llama.cpp
   mkdir -p ~/.local/bin
   ln -sf ~/.local/opt/llama.cpp/llama-server ~/.local/bin/llama-server
   ```

   `~/.local/bin` is on your `PATH` on Fedora (open a new terminal if `llama-server` is not
   found). To update later, unpack a newer build and point the `llama.cpp` link at it.

3. Check it, and see whether it finds the graphics:

   ```bash
   llama-server --version
   llama-server --list-devices
   ```

   `--list-devices` should list a `Vulkan0` device, such as "AMD Radeon Graphics (RADV
   RENOIR)". If it lists none, llama.cpp still works on the CPU, only slower.

### Fedora's package

```bash
sudo dnf install llama-cpp
llama-server --version
```

Fedora 45 has build b9840. It brings the ROCm libraries with it (a large download). Run
`dnf list 'llama-cpp*'` first: if a `llama-cpp-vulkan` package is listed, install that one
instead for integrated graphics. Check the devices with `llama-server --list-devices` as above.

Older builds, such as Fedora's, listen on port 8080 when no port is given; newer ones on 9931.
The commands below always give `--port 9931`, so they work the same with either.

## Windows 11

Either install it with winget, which keeps it updated:

```powershell
winget install llama.cpp
```

or download `llama-<build>-bin-win-vulkan-x64.zip` from the
[releases page](https://github.com/ggml-org/llama.cpp/releases), unpack it to a folder such as
`%LOCALAPPDATA%\llama.cpp`, and run `llama-server.exe` from there. Open a new terminal after
installing, then check with `llama-server --version` and `llama-server --list-devices`.

## A model to test with

A small model is enough to see that it works. Qwen3 4B, in its 2.5 GB `Q4_K_M` file, answers
well on a laptop's CPU and fits in a 32,768-token window in 32 GB of memory. Keep your `.gguf`
files in one folder, outside your AI Workspace folder (the workspace is for notes):

```bash
mkdir -p ~/llama-models
curl -L -o ~/llama-models/Qwen3-4B-Q4_K_M.gguf \
  https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf
```

On Windows, download the same address with your browser into a folder such as
`%USERPROFILE%\llama-models`.

For a faster first try, `Qwen/Qwen3-1.7B-GGUF` has a 1.8 GB file (`Qwen3-1.7B-Q8_0.gguf`).
Any GGUF model from [Hugging Face](https://huggingface.co/models?library=gguf) works; the
`Q4_K_M` file of a model is the usual choice.

## Try it

Start the server with the model and a 32,768-token window, the window AI Workspace uses:

```bash
llama-server -m ~/llama-models/Qwen3-4B-Q4_K_M.gguf -c 32768 --host 127.0.0.1 --port 9931
```

Wait until it prints "listening on http://localhost:9931" (loading the model takes a few
seconds). Then, in another terminal:

```bash
curl http://127.0.0.1:9931/health
curl http://127.0.0.1:9931/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Say hello in Finnish."}]}'
```

The first should print `{"status":"ok"}`, the second a JSON answer. You can also open
`http://127.0.0.1:9931` in a browser for llama.cpp's own chat page. On Windows, use
`curl.exe` and the model's Windows path.

Stop the server with Ctrl+C.

### A whole models folder

AI Workspace 1.4 is planned to start `llama-server` with your models folder, so each project
can pick a model from it. To try that now, start it without `-m`:

```bash
llama-server --models-dir ~/llama-models -c 32768 --host 127.0.0.1 --port 9931
curl http://127.0.0.1:9931/v1/models
```

Each `.gguf` file is listed by its name without `.gguf`, such as `Qwen3-4B-Q4_K_M`, as
"unloaded"; a chat request with `"model": "Qwen3-4B-Q4_K_M"` loads it first.

### What to note when testing

These answers help settle the open points of the
[1.4 spec](../specs/016-llama-cpp-runtime/spec.md):

- Which build and which way you installed it (`llama-server --version`).
- Whether `--list-devices` found the graphics, and roughly how fast a reply comes (the server
  prints `tokens per second` for each answer).
- The names `/v1/models` gives for the files in your models folder.
- Whether a 32,768-token window loads, and how much memory it takes (System Monitor).

## Privacy

`llama-server` with `-m` or `--models-dir`, as above, reads only local files and connects to
nothing. Its `-hf` option downloads from Hugging Face; AI Workspace will never use it. Keep
`--host 127.0.0.1` (the default): llama.cpp's server accepts requests from any web page your
browser opens on the same computer and has no password unless you give `--api-key`, so do not
listen on other addresses.

## Removing it

- Release build: `rm -r ~/.local/opt/llama-b* ~/.local/opt/llama.cpp ~/.local/bin/llama-server`.
- Fedora's package: `sudo dnf remove llama-cpp`.
- Windows: `winget uninstall llama.cpp`, or delete the unpacked folder.
- Models: delete the models folder.
