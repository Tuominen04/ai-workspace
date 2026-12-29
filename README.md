# AI Workspace

[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](#license)
[![Release](https://img.shields.io/github/v/release/Tuominen04/ai-workspace?color=brightgreen)](https://github.com/Tuominen04/ai-workspace/releases/latest)
[![CI](https://github.com/Tuominen04/ai-workspace/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Tuominen04/ai-workspace/actions/workflows/ci.yml)

A local AI workspace for Linux and Windows. You keep your notes in project folders; AI Workspace
hands them to a model running on your own computer, so you can ask about your own work.
Nothing leaves your machine: the model runs in [Ollama](https://ollama.com), the files stay
in a folder you choose, and the app connects to nothing but Ollama on `127.0.0.1`.

## How it works

- **Projects.** A workspace is a folder (`~/AI-Workspace`, on Windows
  `%USERPROFILE%\AI-Workspace`, unless you choose another) with a `Base`
  folder of notes every project shares, and a `Projects` folder with one folder per project.
- **Chat.** Open a project and chat. The model reads the project's Markdown notes and the
  Base notes, and nothing else unless you grant it more, for that chat only.
- **Ollama.** Each project can use its own Ollama model, for example a general model for one
  project and your own security advisor for another. At the end of a chat you can save a short
  note, which the next chat reads.

Your files are never changed behind your back: the app only writes when you ask it to.

## Quick start

You need Linux or Windows 11 on x86_64 (a 64-bit Intel or AMD computer):

| System | Download |
|---|---|
| Fedora (current release) | `ai-workspace-<version>.x86_64.rpm` |
| Ubuntu 24.04 LTS or later, Debian 13 or later, Linux Mint 22 or later | `ai-workspace_<version>_amd64.deb` |
| Any other distribution with glibc 2.39 or later (openSUSE, Arch, …) | `ai-workspace-<version>-x86_64.AppImage` |
| Windows 11 (x64), from version 1.2 | `ai-workspace-<version>-x64-setup.exe` |

Older systems (Ubuntu 22.04, Debian 12, Windows 10) and ARM computers are not supported.

### 1. Install Ollama and a model

On Linux, install Ollama from its [Linux download page](https://ollama.com/download/linux) (a
one-line installer), or follow its [manual install](https://docs.ollama.com/linux#manual-install)
steps if you prefer not to run a script. Prefer containers? The
[user guide](docs/user-guide.md#running-ollama-in-podman) shows how to run Ollama in Podman
instead (Linux only).

On Windows, install [Ollama for Windows](https://ollama.com/download/windows). It runs in the
notification area and starts when you sign in; AI Workspace uses it while it runs. Then choose a model from Ollama's [library](https://ollama.com/library?sort=newest), and run
(in a terminal; on Windows, in Command Prompt or PowerShell):

```bash
ollama pull <model>
```

Any model works; Ollama's [model library](https://ollama.com/library) lists them. Larger models
answer better but need more memory. To use a graphics card, see Ollama's
[GPU page](https://docs.ollama.com/gpu); for anything else, its
[documentation](https://docs.ollama.com).

### 2. Install AI Workspace

Download the file for your system from the latest
[release](https://github.com/Tuominen04/ai-workspace/releases), then:

- **Fedora:**

  ```bash
  sudo dnf install ./ai-workspace-<version>.x86_64.rpm
  ```

- **Ubuntu, Debian, Linux Mint:**

  ```bash
  sudo apt install ./ai-workspace_<version>_amd64.deb
  ```

- **AppImage:** make it executable and run it; nothing is installed system-wide.

  ```bash
  chmod +x ai-workspace-<version>-x86_64.AppImage
  ./ai-workspace-<version>-x86_64.AppImage
  ```

  An AppImage needs FUSE 2, which most desktops already have (openSUSE 16 did). If it says
  FUSE is missing, install it (`libfuse2t64` on Ubuntu 24.04 and Debian 13, `fuse2` on Arch,
  `libfuse2` on openSUSE) and run it again.

- **Windows:** run `ai-workspace-<version>-x64-setup.exe`. It installs for your account only,
  without administrator rights, and downloads nothing. The installer is not signed yet, so
  Windows SmartScreen may say "Windows protected your PC": choose **More info**, then **Run
  anyway**.

Open **AI Workspace** from the applications menu or the Start menu (or run `ai-workspace` on
Linux), or start the AppImage.

### 3. First chat

1. The first time, the app says there is no workspace yet: **Initialize the workspace**
   creates `~/AI-Workspace` (on Windows `%USERPROFILE%\AI-Workspace`) with its folders. (To use another folder, choose it first under
   **Configuration**.)
2. **New project** in the sidebar: give it a name, for example "Home Lab".
3. Put some Markdown notes (`.md` files) in its folder, `~/AI-Workspace/Projects/home-lab/`
   (on Windows `%USERPROFILE%\AI-Workspace\Projects\home-lab\`).
4. On the project's **Overview**, **Change** the model to the one you downloaded.
5. Open **Chat**, **Start session**, and ask about your notes.

AI Workspace starts Ollama for you if it is not running.

## Learn more

- [User guide](docs/user-guide.md): every feature, where things are kept, and what to do when
  something goes wrong.
- [Roadmap](ROADMAP.md): what is coming.
- [Vision and design](docs/vision.md) and [development](docs/development.md): for working on
  the project itself.

## Install

The steps above are all there is. To check a download first, see
[verifying a download](docs/release.md#verifying-a-download).

- **Update:** install the new release's file the same way (`dnf install` or `apt install`
  replaces the older version, and so does running the new setup `.exe` on Windows); for the
  AppImage, download the new one and delete the old. The app never updates itself.
- **Remove:** `sudo dnf remove ai-workspace` on Fedora, `sudo apt remove ai-workspace` on
  Ubuntu, Debian and Mint, or delete the AppImage file. On Windows: Settings → Apps →
  Installed apps → **AI Workspace** → **Uninstall**.

Updating or removing leaves your workspace folder, notes and settings untouched.

## License

Dual licensed under [MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE), at your option.
