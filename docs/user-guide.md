# User guide

Everything AI Workspace does, for the person using it. To install, update or remove it
(Fedora `.rpm`, Ubuntu/Debian/Mint `.deb`, the AppImage for other distributions, or the setup
`.exe` for Windows 11), see the [README](../README.md#quick-start).

Paths are written the Linux way, with `~` for your home folder. On Windows, `~` is
`%USERPROFILE%` (usually `C:\Users\<you>`) and the folders are separated by `\`; the few
places where Windows differs are listed under [On Windows](#on-windows).

- [The workspace](#the-workspace)
- [The window](#the-window)
- [Projects](#projects)
  - [What goes where](#what-goes-where)
- [Models](#models)
- [Running Ollama in Podman](#running-ollama-in-podman)
- [Chat](#chat)
- [What the model reads](#what-the-model-reads)
- [Permissions](#permissions)
- [Search](#search)
- [Archive, clone, rename and delete](#archive-clone-rename-and-delete)
- [Validation](#validation)
- [Choosing the workspace folder](#choosing-the-workspace-folder)
- [When something goes wrong](#when-something-goes-wrong)
  - [Finding the cause of an error](#finding-the-cause-of-an-error)
- [Privacy](#privacy)
- [On Windows](#on-windows)

## The workspace

Everything lives in one folder, `~/AI-Workspace` unless you choose another. The app creates it only when
you press **Initialize the workspace** (it offers that the first time):

```text
~/AI-Workspace/
├── Base/        notes every project shares (about you, your systems, your habits)
├── Projects/    one folder per project
│   ├── home-lab/
│   │   ├── Knowledge/   your notes, decisions and how-tos for the project
│   │   ├── Specs/       plans and requirements for work in progress
│   │   ├── Resources/   reference material, as Markdown excerpts
│   │   ├── Session/     kept by the app: chat notes and permissions
│   │   ├── README.md    the project's description and goal
│   │   └── project.toml its name, description and model
│   └── Archive/  archived projects
├── Config/      workspace.toml: the default model and new-project folders
├── Logs/        a record of every permission change
└── Cache/
```

These are ordinary folders and files. Edit notes with any editor, copy them, back them up;
the app picks up changes the next time it reads them. The app keeps nothing of its own
elsewhere, except which folder to use (see
[Choosing the workspace folder](#choosing-the-workspace-folder)) and your light or dark theme.

## The window

The sidebar lists **Whole workspace** and your projects, by their names (the folder name shows
only when a project's `project.toml` cannot be read). What you select decides the tabs:

| Selected | Tabs |
|---|---|
| Whole workspace | **Overview** (the folder and where it was chosen), **Validation**, **Search**, **Configuration** |
| A project | **Chat** (opened first), **Overview**, **Search**, **Permissions** |

Projects are listed by their names. Right-click a project, or point at it and click **⋯**, for
**Rename**, **Clone**, **Archive** and **Delete**; double-click a name to rename it right there.
A green dot marks the project with an open chat. **Archived (N)** at the bottom shows archived projects;
**Theme** switches between your system's colours, light and dark.

## Projects

**New project** in the sidebar asks for a name and an optional description. The name becomes
the folder: "Home Lab" is `Projects/home-lab`. Names may use letters, digits, spaces, `-` and
`_`; a few are reserved (`Base`, `Projects`, `Cache`, `Logs`, `Config`, `Archive`).

Put Markdown notes (`.md`) anywhere in the project folder. Subfolders are fine, up to three
levels deep: `Knowledge/router/notes.md` is read, a folder below `router/` is not.

### What goes where

The model reads every folder the same way (see [What the model reads](#what-the-model-reads)),
so the names are there to keep your notes in order. This layout works well:

| Where | What to put there |
|---|---|
| `Base/` | Short facts every project needs: about you, your systems, your habits. |
| `README.md` | One paragraph on what the project is and its goal. The app writes it from the description you give. |
| `Knowledge/` | Your own notes, decisions and how-tos. The heart of what the model knows about the project. |
| `Specs/` | Plans and requirements for work in progress. |
| `Resources/` | Reference material you copied in, such as excerpts of documentation or a config file, saved as `.md`. |
| `Session/` | Leave it to the app: it saves chat notes and the chat's permissions (`permissions.toml`) here. |

Two things follow from how the model reads them:

- **Only `.md` files count.** PDFs, Word files, images and plain `.txt` are ignored; convert
  what you want the model to read to Markdown.
- **Everything shares one context budget.** The project's notes are taken first, `README.md`
  and `Knowledge` ahead of the rest; Base and granted notes get the room that is left, and a
  note that does not fit is cut.
- **Leave out the Base notes a project doesn't need.** On the project's **Overview**, next to
  **Base**, **Manage…** shows Base as a tree of folders and notes. Uncheck a whole folder or
  single notes, then **Save**: the project's chats and search no longer read them, while other
  projects still do. It is saved as `base_exclude` in the project's `project.toml`, for example
  `base_exclude = ["Fedora", "Identity/old.md"]`. Keep `Base` short, and keep `Resources`
  to the excerpts you need rather than whole manuals.

## Models

The model is the AI that answers. It runs in [Ollama](https://ollama.com); AI Workspace never
downloads or changes models. Download one with Ollama first:

```bash
ollama pull qwen3:8b
```

- **A project's model:** on the project's **Overview**, **Change** and type or pick a model;
  the models Ollama has installed are suggested. **Use default** goes back to the workspace
  default. It is saved in the project's `project.toml`. If no models are listed, the **?** at
  the end of the hint explains why: each Ollama keeps its own models, and only the one running
  now is asked.
- **The workspace default:** shown in **Configuration**, set as `default_model` in
  `Config/workspace.toml`.

**Context window.** Each chat asks Ollama to run the model with a 32,768-token window, or the
model's largest window if that is smaller. A model whose Modelfile sets `num_ctx` gets that
instead. A larger window needs more memory: if a model no longer loads or gets slow, set a
smaller one for the project in its `project.toml`, for example `context_window = 8192` (or a
larger one, up to what the model supports).

A model you built with your own instructions (an Ollama Modelfile with a `SYSTEM` prompt, such
as a security advisor) keeps them: the chat shows "the model's own instructions are kept", and
your notes are added after its rules. See Ollama's
[Modelfile reference](https://docs.ollama.com/modelfile) to make one.

**llama.cpp.** The app uses only Ollama for now. Support for llama.cpp is planned for 1.4; to
install it now and try it on its own, next to Ollama, see [Installing llama.cpp](llama-cpp.md).

## Running Ollama in Podman

On Linux, instead of installing Ollama, you can run it in a Podman container (not on
Windows, where Podman needs a virtual machine: there, `runtime = "podman"` is refused with a
message saying to use `runtime = "ollama"`); AI Workspace then starts
the container when a chat needs it and stops it when the app closes. The app never downloads
anything itself, so you fetch the image once:

1. Get the image (Podman comes with Fedora Workstation; on Ubuntu or Debian,
   `sudo apt install podman` first):

   ```bash
   podman pull docker.io/ollama/ollama:latest
   ```

2. Open your workspace's configuration file: `Config/workspace.toml` inside your workspace
   folder (`~/AI-Workspace/Config/workspace.toml` unless you chose another folder; **Configuration** in
   the app shows the exact path as "Configuration file"). It has a `runtime = "ollama"` line;
   change it to:

   ```toml
   runtime = "podman"
   ```

   Change the line rather than adding a second one: two `runtime` lines make the file invalid
   ("duplicate key"). In an older workspace without the line, add it near the top, above any
   `[table]`.

3. Start a chat session. The line above the context list says which Ollama answers: "Started
   Ollama in the ai-workspace-ollama container" when the app started it, "Using Ollama in the
   ai-workspace-ollama container, which was already running" when it was running already, or
   "Using an Ollama already running on 127.0.0.1:11434, not the app's Podman container" when
   something else answers. **Configuration** shows the setting: "Runs Ollama with: Podman
   container".
4. While the session is open, download a model into the container:

   ```bash
   podman exec ai-workspace-ollama ollama pull qwen3:8b
   ```

   Models are kept in the Podman volume `ai-workspace-ollama`, so they survive the container
   being stopped. Then choose the model on the project's **Overview** (or as `default_model`).

The container has its own models: those of an installed Ollama are not in it, so download
them again into the container.

The container is reachable only from your own computer (`127.0.0.1:11434`). If an Ollama is
already running there (one you started yourself, in a container or not), the app uses it and
starts nothing. So stop an installed Ollama first (`sudo systemctl stop ollama`), and check
that nothing listens on the port (`ss -tlnp | grep 11434` prints nothing); otherwise the app
quietly uses that one instead.

**Your own models (Modelfiles):** `ollama create` run inside the container cannot see files in
your home folder. While a session has the container running, either use an installed `ollama`
command, which reads the Modelfile on your computer and sends it to the container:

```bash
ollama create sec -f ~/path/to/sec.Modelfile
```

or copy the file in first:

```bash
podman cp ~/path/to/sec.Modelfile ai-workspace-ollama:/tmp/sec.Modelfile
podman exec ai-workspace-ollama ollama create sec -f /tmp/sec.Modelfile
```

The Modelfile's `FROM` line must name a model the container already has, written exactly as
`ollama list` shows it (for example `qwen3:8b`, with a colon); otherwise Ollama tries to
download it and fails with "file does not exist". Check with
`podman exec ai-workspace-ollama ollama list`.

**Graphics card:** add a `[podman]` table at the end of `workspace.toml`:

```toml
[podman]
gpu = "nvidia"   # or "amd"
```

NVIDIA needs the NVIDIA Container Toolkit set up for Podman (install `nvidia-container-toolkit`
and run `sudo nvidia-ctk cdi generate --output=/etc/cdi/nvidia.yaml`; `nvidia-ctk cdi list`
then shows `nvidia.com/gpu=all`); AMD uses Ollama's ROCm image,
which you pull instead with `podman pull docker.io/ollama/ollama:rocm`. Ollama's
[container page](https://docs.ollama.com/docker) describes both. To use another image, set
`image = "…"` in the same table. With a graphics card set, the app turns SELinux labelling off
for its container (Fedora's SELinux otherwise keeps Ollama from using the card; on systems
without SELinux, such as Ubuntu and Debian, the setting does nothing); the container
still sees nothing of your computer but its model volume. `podman exec ai-workspace-ollama
ollama ps` shows `GPU` under PROCESSOR when a model runs on the card.

## Chat

On a project's **Chat**, **Start session**. AI Workspace starts Ollama if it is not running.

- **The context list** above the conversation shows which notes the model was given with the
  latest message (it updates when you send a message, after each reply, and when you grant or
  revoke on **Permissions**), which were left out because their names look
  like secrets, and any note cut short to fit (the model sees that it was cut).
- **Replies** appear as they are written and are formatted (headings, lists, tables, code).
  Links and images in a reply are shown as text and never opened, so nothing reaches the
  internet.
- **Your messages** can use `**bold**`, `_italic_` (or `*italic*`) and `` `code` ``. The
  message box shows the formatting as you type, with the markers dimmed, and the sent message
  shows it without them. Anything else, such as `#` or `1.` at the start of a line, a link or
  `$5`, stays as you typed it.
- **Math** the model writes in LaTeX is typeset: `$…$` within a line (`A $\rightarrow$ B`
  shows an arrow) and `$$…$$` on lines of its own. Dollar amounts such as "$5 and $10" stay
  text, and LaTeX that cannot be read is shown as written. The fonts come with the app.
- **Scrolling:** while you are at the end of the conversation, it follows a reply as it is
  written. Scroll up to read and it stays where you are, also when the reply finishes; scroll
  back down to the end, or send a message, and it follows again.
- **Retry:** if a reply fails, your question stays and **Retry** sends it again.
- **Switching** tabs or projects keeps the chat; it stays open until you end it or close the
  app.
- **End session:** after at least one answer, you can **Draft a note**. The model writes a
  short summary, you edit it, and **Save note and end** saves it in the project's `Session`
  folder, where the next chat reads it. **End without a note** saves nothing.
- **Closing the app** with a chat that has answers asks the same question first, since the
  conversation itself is not kept: **Draft a note** (then **Save note and close**), **Close
  without a note**, or **Keep chatting**. Closed while a reply is still being written, it asks
  at once and the choices work as soon as the reply is done.
- **Where it asks:** both questions appear at the top of the chat, next to **End session**, so
  a long conversation never hides them. The message box stays open: sending another message
  instead of answering means you keep chatting, and the session (and the app) stay open.

Ending a chat also ends any temporary permissions you gave during it.

## What the model reads

The model never opens files itself; AI Workspace gives it a selection with each message:

- Markdown notes in `Base` and in the selected project (its whole folder: `Knowledge`,
  `Specs`, `Resources`, `Session` and the top level alike), up to three levels deep;
- notes you granted for this chat (see [Permissions](#permissions)).

For anything about your workspace, projects or own setup, the model is told to use these notes
and to say when they do not cover something, rather than guess. General questions, such as what
a command does, it may answer from its own knowledge, and it is told to say that the answer is
not from the workspace. Models follow this to different degrees, small ones least, so check what
matters.

Only `.md` files are read. Names that look like secrets are never read, even when granted:
anything with `password`, `secret` or `token` in its name, key files such as `id_rsa` or
`*.pem`, `.env` files, and anything in a folder with such a name. Rename a note if it is
skipped by mistake.

How much fits depends on the context window the chat runs the model with: 32,768 tokens, or
less if the model supports less (see [Models](#models)). The context list shows it. The project
comes first: its `README.md`, then `Knowledge`, then the rest of the project, then `Session`
notes, and only then `Base` and granted notes. Within each, the notes most relevant to your
question come first; a note that does not fit whole is cut and marked.
If a reply stops because the window filled up, the chat keeps it and says it was cut off.

The conversation itself is sent with every message too. When a long chat no longer fits, the
model gets the latest messages and the oldest ones are left out; the chat says so when that
happens. For a fresh start with what matters kept, end the session with a note and start a new
one.

## Permissions

Beyond `Base` and the project, the model reads only what you grant. On a project's
**Permissions**, paste the path of a file or folder and **Grant**. Markdown in it joins the
chat from the next message (a folder's notes up to two levels deep). **Revoke** takes a grant
away from the next message on, and ending the chat removes all temporary grants. What the model
already said about a revoked note stays in the conversation, and it can repeat that; end the
session to start without it. Every change is recorded in
`Logs/permissions-events.log`.

## Search

**Search** finds notes by keywords: in the whole workspace's Base notes, or with a project
selected, also in that project and its granted notes. It searches exactly what the model may
read.

## Archive, clone, rename and delete

All four are in a project's menu (right-click or **⋯** in the sidebar) and on its
**Overview**.

To change a project's **description**, point at it on the Overview and click ✎, or
double-click it; Shift+Enter starts a new line and Enter saves. It changes `description` in
`project.toml`; the project's `README.md` is yours and stays as it is. The next chat starts
from the new description.

- **Archive** moves the project, unchanged, to `Projects/Archive/`. Find it under
  **Archived (N)** and **Restore** it when you need it again.
- **Clone** copies the project, notes and past sessions included, into a new project such as
  "Home Lab (Clone)". The copy starts without temporary permissions.
- **Rename** turns the name into a text box, on the Overview or in the sidebar (double-clicking
  the name, or the ✎ that shows when you point at it on the Overview, does the same). The name
  and the folder change together; the line under the box shows the new folder before you save.
  Enter or clicking elsewhere saves, Escape cancels. Archived projects are restored before
  renaming.
- **Delete** asks first, then moves the project to the Trash, where the Files app can restore
  it. GNOME can empty the Trash after 30 days: Settings → Privacy & Security → File History &
  Trash. If a drive has no Trash, a second warning offers to erase the project permanently.
  On Windows the project goes to the Recycle Bin, where **Restore** puts it back.

An open chat in the project is ended first. When a name is already taken, the app says
"Already exists" and changes nothing.

## Validation

**Validation** (on Whole workspace) checks the workspace's folders and each project's
`project.toml`, and says how to fix each problem. While a serious problem remains, actions
that read project details, such as opening a project's Overview, searching, cloning or
renaming, are refused until it is fixed. Archiving and deleting still work, so a broken project
can be put away.

## Choosing the workspace folder

To use another folder than `~/AI-Workspace`, create it and choose it under **Configuration** →
**Workspace folder**. An open chat is ended first. The choice is saved in
`~/.config/ai-workspace/config.toml` (on Windows `%APPDATA%\ai-workspace\config.toml`):

```toml
workspace_root = "/home/you/ai-local/workspaces"
```

If the `AI_WORKSPACE_HOME` environment variable is set, it decides instead; Configuration says
so and offers **Switch now** to use your saved folder until the app restarts. Delete the config
file to go back to `~/AI-Workspace`. If the folder has no workspace yet, the app creates nothing in it:
**Whole workspace** → **Overview** says so, and **Initialize the workspace** creates the
standard folders and `Config/workspace.toml`.

## When something goes wrong

To see which version you have, open **Whole workspace** → **Overview**. **Version** also shows the
last commit the app was built from, so two builds of the same version can be told apart (changes
not yet committed do not show); click it to copy it into a bug report.

If the window does not open, or the folder has no workspace yet, run `ai-workspace --version` in a terminal (for the AppImage, its
file name with `--version`). It prints the version without opening the window. On Windows, see
[On Windows](#on-windows).

| What you see | What to do |
|---|---|
| The AppImage does not start and mentions FUSE | Install FUSE 2 (`libfuse2` on openSUSE, `fuse2` on Arch, `libfuse2t64` on Ubuntu 24.04 and Debian 13) and start it again. |
| "No local runtime is running" | Install Ollama (see the [README](../README.md#quick-start)), or set up [Ollama in Podman](#running-ollama-in-podman), and start the session again. |
| "The Ollama image … is not downloaded" | Run the `podman pull` command it shows, then start the session again. |
| The chat uses an Ollama you did not expect | Something already answers on `127.0.0.1:11434` (an installed Ollama, or a container you started); stop it, then start the session again. |
| Your downloaded models are missing (`ollama list` is empty, and **Overview** → **Change** lists none) | Each Ollama keeps its own models. Ollama's installer runs it as a system service, with models in `/usr/share/ollama/.ollama/models`; when that service is stopped, AI Workspace starts Ollama as you, with models in `~/.ollama/models`, and Ollama in Podman has its own. Start the service (`sudo systemctl start ollama`) and start the session again, or download the model into the Ollama that runs. |
| "The model '…' is not installed in Ollama" | Run the download command it shows (`ollama pull …`, or `podman exec ai-workspace-ollama ollama pull …` with Ollama in Podman), or choose an installed model on the project's Overview. |
| Replies are very slow | Use a smaller model, or set Ollama up to use your graphics card (Ollama's [GPU page](https://docs.ollama.com/gpu)). |
| A reply stopped halfway | **Retry**. |
| "Ollama stopped answering" | Ollama was stopped during the chat. **End session** and **Start session** (the app starts Ollama again when nothing runs), then **Retry**. |
| After you grant a file mid-chat, the model still says it cannot see it, although the context list shows it | The model is repeating its own earlier answers from this chat (small models do this most). **End session**, **Start session**, grant the file again on **Permissions** (grants last for one session), and ask again before anything else. |
| A note is missing from the context list | It may not be `.md`, its name may look like a secret, or it did not fit: ask about it by name, or use a model with a larger context window. |
| "No answer: request to the AI runtime failed: Ollama answered with error 500: …" | Ollama itself failed, for example while loading the model; the text after the code is Ollama's own reason (such as "llama-server binary not found", a broken Ollama install: install it again). For more, see [Finding the cause of an error](#finding-the-cause-of-an-error). |
| "…validation has blocking issues" | Open **Validation** on Whole workspace and fix what it lists. |
| "Already exists" | Pick another name, or rename or archive the other project first. |

### Finding the cause of an error

The app shows what went wrong in the window. When the cause is inside Ollama, Ollama's own
messages say more. Where they are depends on which Ollama answers (the line above the context
list in a chat says which):

- **An Ollama that was already running** (the chat says so), usually the system service
  Ollama's Linux installer sets up: `sudo journalctl -u ollama -n 50` shows its recent messages, and
  `ollama run <model> "hello"` tries the model directly and prints any error.
- **Ollama started by the app** (no service running; the chat says it started Ollama): its
  messages go to the terminal the app was started from. Close the app, run `ai-workspace` in a
  terminal, and repeat what failed.
- **Ollama in Podman**: `podman logs ai-workspace-ollama` while the session is open.
- **On Windows**, Ollama for Windows writes its messages to `%LOCALAPPDATA%\Ollama\server.log`
  (the Ollama icon in the notification area → **View logs** opens the folder). When the app
  started Ollama itself, start the Ollama app instead and repeat what failed, so the messages
  land there.

Common causes in Ollama's messages: not enough memory for the model (choose a smaller one), a
processor without the instructions Ollama needs (in a virtual machine, give it the host's
processor model, "host-passthrough" in virt-manager), or a damaged download (`ollama rm <model>`,
then `ollama pull <model>`).

The app's own records are in the workspace's `Logs/` folder: `permissions-events.log` lists every
grant, refusal and revocation. The app keeps no other log, and sends nothing anywhere.

## Privacy

AI Workspace connects only to Ollama on your own computer (`127.0.0.1:11434`). It sends no
telemetry, needs no account, and changes files only when you ask: creating, saving a note,
granting, archiving, cloning, renaming or deleting. Removing the app (`sudo dnf remove
ai-workspace`, `sudo apt remove ai-workspace`, deleting the AppImage, or uninstalling on
Windows) leaves your workspace untouched.

**Ollama itself.** Recent Ollama versions contact `ollama.com` on their own when they start,
for model recommendations and a list of cloud models. When the app starts Ollama (`ollama
serve`, or the `ai-workspace-ollama` container), it turns this off with `OLLAMA_NO_CLOUD=1`.
An Ollama you started yourself, such as the `ollama` system service, is used as it is. To turn
it off there too, give the service the same setting. This is a setting of the service, not of
AI Workspace or the workspace:

1. Run `sudo systemctl edit ollama`. An editor opens the service's override file
   (`/etc/systemd/system/ollama.service.d/override.conf`).
2. Type these two lines between the comment lines at the top, then save and close the editor:

   ```ini
   [Service]
   Environment="OLLAMA_NO_CLOUD=1"
   ```

3. Restart the service: `sudo systemctl restart ollama`.
4. `systemctl show ollama --property=Environment` now shows `OLLAMA_NO_CLOUD=1`.

For a container you start yourself, add `--env OLLAMA_NO_CLOUD=1` to `podman run`.

On Windows, the Ollama app reads the setting from your user environment variables:

1. Open Start, search for "environment variables", and choose **Edit environment variables
   for your account**.
2. Under **User variables**, choose **New…**, name it `OLLAMA_NO_CLOUD`, value `1`, and press
   **OK** twice.
3. Quit Ollama (its icon in the notification area → **Quit Ollama**) and start it again from
   the Start menu.

## On Windows

AI Workspace on Windows 11 works as on Linux, with these differences:

- **Folders.** The workspace is `%USERPROFILE%\AI-Workspace` unless you choose another, and
  the saved choice is in `%APPDATA%\ai-workspace\config.toml`. The app itself is installed in
  `%LOCALAPPDATA%\AI Workspace`.
- **Ollama.** Use [Ollama for Windows](https://ollama.com/download/windows). While its app
  runs in the notification area, AI Workspace uses it; when it does not, AI Workspace starts
  `ollama serve` itself, without a window, and stops it (and the model processes it started)
  when the app closes. Both keep models in `%USERPROFILE%\.ollama\models`, so they see the
  same models. Ollama in Podman is Linux only.
- **Installing.** The setup is not signed yet, so SmartScreen may warn the first time: **More
  info** → **Run anyway**. The window uses Microsoft Edge WebView2, which is part of
  Windows 11. The app turns off WebView2's own requests to Microsoft (its feature
  configuration and component updates) so that it connects only to Ollama (ADR-0022);
  WebView2 itself is still updated by Windows.
- **Updating.** Run the new release's setup; it replaces the installed version.
- **Version.** Settings → Apps shows it. In PowerShell,
  `& "$env:LOCALAPPDATA\AI Workspace\ai-workspace.exe" --version | Out-String` prints it; without
  `| Out-String` nothing shows, because the app has no console window.
- **Removing.** Settings → Apps → Installed apps → **AI Workspace** → **Uninstall**. Your
  workspace and `config.toml` stay. If you tick the uninstaller's option to delete the
  application data, it also removes the window's own storage (the theme choice), nothing else.
- **Deleting a project** moves it to the Recycle Bin.
