# Installing llama.cpp

How to install [llama.cpp](https://github.com/ggml-org/llama.cpp) and its server,
`llama-server`. AI Workspace 1.3 does not use it yet; support is planned for 1.4
([spec](../specs/016-llama-cpp-runtime/spec.md), which also has the steps for trying it before
then).

## Linux (Fedora, Ubuntu, Debian)

There are two ways. The release build from llama.cpp is recommended on a computer with
integrated Radeon graphics (such as a ThinkPad with a Ryzen 5000U), because it can use the
graphics through Vulkan. Fedora's own package is easier to keep up to date but older, and it
is built for the CPU and AMD's ROCm, which does not support most integrated graphics.

### Release build (Vulkan, recommended)

1. Install the two system libraries it needs (Fedora Workstation and KDE usually have both
   already):

   ```bash
   sudo dnf install vulkan-loader libgomp
   ```

   On Ubuntu or Debian: `sudo apt install libvulkan1 libgomp1`.

2. Download and unpack the latest Linux Vulkan build. The
   [releases page](https://github.com/ggml-org/llama.cpp/releases) lists them; the file is
   `llama-<build>-bin-ubuntu-vulkan-x64.tar.gz` and works on Fedora too. For example, build
   b13815:

   ```bash
   mkdir -p ~/.local/opt && cd ~/.local/opt
   curl -LO https://github.com/ggml-org/llama.cpp/releases/download/b13815/llama-b13815-bin-ubuntu-vulkan-x64.tar.gz
   tar -xzf llama-b13815-bin-ubuntu-vulkan-x64.tar.gz
   ln -sfn ~/.local/opt/llama-b13815 ~/.local/opt/llama.cpp
   mkdir -p ~/.local/bin
   ln -sf ~/.local/opt/llama.cpp/llama-server ~/.local/bin/llama-server
   ```

   `~/.local/bin` is on your `PATH` on Fedora and Ubuntu (open a new terminal if
   `llama-server` is not found). To update later, unpack a newer build and point the
   `llama.cpp` link at it.

### Fedora package (.rpm)

```bash
sudo dnf install llama-cpp
```

Fedora 45 has build b9840. It brings the ROCm libraries with it (a large download). Run
`dnf list 'llama-cpp*'` first: if a `llama-cpp-vulkan` package is listed, install that one
instead for integrated graphics.

## Windows 11

Either install it with winget, which keeps it updated:

```powershell
winget install llama.cpp
```

or download `llama-<build>-bin-win-vulkan-x64.zip` from the
[releases page](https://github.com/ggml-org/llama.cpp/releases), unpack it to a folder such as
`%LOCALAPPDATA%\llama.cpp`, and run `llama-server.exe` from there. Open a new terminal after
installing.

## Checking the installation

```bash
llama-server --version
llama-server --list-devices
```

`--version` prints the build number. `--list-devices` should list a `Vulkan0` device, such as
"AMD Radeon Graphics (RADV RENOIR)"; if it lists none, llama.cpp still works on the CPU, only
slower.

## Removing llama.cpp

- Release build on Linux: `rm -r ~/.local/opt/llama-b* ~/.local/opt/llama.cpp ~/.local/bin/llama-server`.
- Fedora package: `sudo dnf remove llama-cpp`.
- Windows: `winget uninstall llama.cpp`, or delete the unpacked folder.
