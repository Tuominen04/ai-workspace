# AI Workspace 1.1.0

Linux packages beyond Fedora. The app works the same as in 1.0, and it now also ships for Ubuntu, Debian and Mint, and as an AppImage for other distributions.

## Downloads

| Your system | File |
|---|---|
| Fedora | `ai-workspace-1.1.0.x86_64.rpm` |
| Ubuntu 24.04+, Debian 13+, Linux Mint 22+ | `ai-workspace_1.1.0_amd64.deb` |
| Other distributions with glibc 2.39 or later (openSUSE, Arch, …) | `ai-workspace-1.1.0-x86_64.AppImage` |

- **Fedora:** `sudo dnf install ./ai-workspace-1.1.0.x86_64.rpm` (this also upgrades from 1.0.x)
- **Ubuntu, Debian, Mint:** `sudo apt install ./ai-workspace_1.1.0_amd64.deb`
- **AppImage:** `chmod +x ai-workspace-1.1.0-x86_64.AppImage`, then run it. Nothing is installed system-wide. It needs FUSE 2; if it won't start, see the Troubleshooting section of the user guide.

The app reads your workspace and notes as they are, so there's nothing to migrate.

## What's new

- **`.deb` and AppImage packages** next to the Fedora `.rpm` (ADR-0017). Each package is smoke-tested in containers before a release.
- **Verifiable downloads:** a `SHA256SUMS` file (`sha256sum -c --ignore-missing SHA256SUMS`), and one signed provenance statement, `ai-workspace-1.1.0.sigstore.json`, that covers all three files: `gh attestation verify <file> --repo Tuominen04/ai-workspace`.

## Fixes

- **Ollama stays offline.** The app now starts Ollama with `OLLAMA_NO_CLOUD=1`, both `ollama serve` and the Podman container, so it no longer contacts ollama.com for model recommendations (ADR-0019). An Ollama you started yourself is left alone. If it runs as a system service, the Privacy section of the user guide shows how to set the variable there.
- **Ollama's own error message is shown.** When Ollama fails a request, the chat now shows its reason (for example, "Ollama answered with error 500: error starting llama-server: llama-server binary not found") instead of only the status code.
- **No more SELinux alerts with Podman.** Programs the app starts (Ollama, Podman) now inherit only their standard streams. Before, they also inherited the graphics card's render device, which made SELinux raise an alert for every Podman session on Fedora.

## Documentation

- The README and the user guide cover installing, updating and removing each package.
- New user-guide entries: where to find the cause of an error, and why the model can repeat earlier answers after a file is shared mid-chat.

## Under the hood

- Release tests (spec 011, ADR-0018) drive the real app through WebDriver on the maintainer's machine before each release. They cover workspaces, projects, search, theme, chat, error handling, Ollama in Podman, and a check that nothing connects outside the machine.
- Pull requests that change only documentation skip the CI work.
- Dependencies are updated.

**Full Changelog**: https://github.com/Tuominen04/ai-workspace/compare/v1.0.1...v1.1.0
