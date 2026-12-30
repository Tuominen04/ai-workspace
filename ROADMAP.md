# Roadmap

---

## v0.1

Foundation

Goal

Run one command.

Select workspace.

Open AI.

Features

- CLI
- Workspace discovery
- Start Ollama
- Start UI
- Shutdown

---

## v0.2

Workspace Manager

Features

- Workspace metadata
- Configuration
- Validation
- Project creation

---

## v0.3

Permissions

Features

- Temporary permissions
- Session permissions
- Permission viewer

---

## v0.4

Context Builder

Features

- Base loading
- Project loading
- Prompt assembly

---

## v0.5

Search

Filesystem search

Relevant document loading

---

## v0.6

Release packaging

Fedora `.rpm` built from a version tag.

Command renamed to `ai-workspace`.

The next user-interface step is a Tauri desktop app (ADR-0009), started
after the engine was split from the CLI (ADR-0008) and ahead of project
agents.

---

## v0.7

Desktop app

A Tauri desktop app on the core library (ADR-0008, ADR-0009): projects,
validation, search, chat, permissions, configuration, workspace folder.

It is the only thing released, as the `ai-workspace` package and command;
the command line stays in the repository as a developer tool (ADR-0010,
ADR-0011).

---

## v0.8

Project agents

A project's agent is an Ollama model, chosen per project; the model's own
instructions are kept (ADR-0012). The context is sized from the model's
window and long files are cut with a visible marker; names that look like
secrets are never read. A session note is offered when a chat ends and saved
only on request. Replies stream, a failed reply can be retried (ADR-0013),
and the model reads Markdown from Base, the whole project and active
temporary grants (ADR-0014).

---

## v0.9

Project management

Create (done in v0.7)

Delete (to the desktop Trash)

Archive and restore (`Projects/Archive/`)

Clone

Rename (folder and display name)

All from a project's right-click menu or Overview. The desktop app also gained tabs per
selection (a project opens on its chat) and an Archived view in the sidebar.

See ADR-0015 and `specs/008-project-management/`.

---

## v0.10

Documentation

Complete user documentation: a short README for someone who downloads a release (what it is,
Ollama, quick start) and a user guide (`docs/user-guide.md`) covering every feature, where
things are kept and what to do when something goes wrong. The vision text moves to
`docs/vision.md`. Shipped as documentation only, without a release: the package does not
contain these files.

---

## v1.0

Stable release (ADR-0016, `specs/009-stable-release/`)

Ollama in Podman: a `runtime = "podman"` setting lets the app start Ollama as a Podman
container (published on 127.0.0.1 only, models in a volume, CPU by default, NVIDIA or AMD
optional) and stop it again. The app never downloads the image or models.

Stable workspace format: the folder layout and every file the app reads or writes are written
down and frozen for 1.x; a 1.0 workspace is kept as a test fixture.

Released after a real-Ollama test pass on the current Fedora, covering both runtimes, with no
known bugs open.

Already in place: the workspace manager, permission model, Context Builder and Fedora RPM.
The developer command line stays unreleased.

The test pass (`docs/checklist/v1.0.0.md`) also brought: long chats that keep working, a
sidebar that stays in place, a prompt to save a note when closing the app, a context list that
follows grants and messages, plain messages for a missing model or a stopped Ollama, a GPU that
works under SELinux, and a workspace created only on **Initialize**.

---

## v1.1

Linux packages (ADR-0017, `specs/010-linux-packages/`)

A `.deb` for Ubuntu, Debian and Linux Mint, and an AppImage for other distributions, next to
the Fedora `.rpm`, each smoke-tested by the release workflow and covered by the signed build
provenance. Tested on Ubuntu 24.04 (`.deb` and AppImage), Debian 13 (`.deb` with Ollama in
Podman) and openSUSE Leap 16.1 (AppImage) (`docs/checklist/v1.1.0.md`). Windows and macOS follow
later, each with its own spec.

The test pass also brought: the chat shows Ollama's own reason when it fails (not only the
status code), and the user guide says where Ollama's messages are and what to do when a model
repeats its earlier answers.

---

## v1.2

Windows (ADR-0020, `specs/012-windows/`)

A per-user setup `.exe` for Windows 11 on x64, unsigned for now, next to the Linux files. The
app uses Ollama for Windows; Ollama in Podman stays Linux only. CI tests the core and the app
on Windows, and the release tests run on the maintainer's Windows 11 machine
(`docs/checklist/v1.2.0.md`). macOS follows later with its own spec.

---

## v1.3

Context and chat (`docs/checklist/v1.3.0.md`)

Chats run with a 32,768-token context window and say when a reply is cut off; the project's
own notes reach the model before Base, and a project can leave Base folders or notes out
(**Manage…** on its Overview). A project's name and description are edited in place, and
projects are called by their names everywhere. Chat replies typeset LaTeX math with fonts that
come with the app, and your own messages show bold, italic and code. The HTTP client moved to
ureq 3.

---

## v1.4

Runtime abstraction (`specs/016-llama-cpp-runtime/`)

llama.cpp (`llama-server`) as a second runtime next to Ollama, chosen per workspace: the app
uses a running `llama-server` or starts one on a folder of `.gguf` models, on `127.0.0.1` only,
and each project picks a model from that folder. The runtime, how it is started and whether the
graphics card is used are chosen in **Configuration** instead of by editing files; choices that
cannot work on the system, such as Podman on Windows, are shown greyed out with the reason. The runtime code is split so the core does not
know which runtime answers. Ollama and Ollama in Podman work as before. Installing llama.cpp
to test it: `docs/llama-cpp-install.md`; trying it: the spec.
