# Releases

A release of AI Workspace is four files of the desktop app (`docs/desktop.md`): three for
Linux, installed as the `ai-workspace` command (ADR-0010, ADR-0017), and a setup `.exe` for
Windows (ADR-0020). They are attached to a GitHub release together with a `SHA256SUMS` file
and their signed build provenance:

| File | For |
|---|---|
| `ai-workspace-<version>.x86_64.rpm` | Fedora |
| `ai-workspace_<version>_amd64.deb` | Ubuntu 24.04+, Debian 13+, Linux Mint 22+ |
| `ai-workspace-<version>-x86_64.AppImage` | Other x86_64 distributions with glibc 2.39+ and FUSE 2 |
| `ai-workspace-<version>-x64-setup.exe` | Windows 11 x64, installed for the current user (unsigned) |

The command-line front end is not released; it is run from source. The files are built by
`.github/workflows/release.yml`, which calls `.github/workflows/packages.yml`; nobody builds
a release by hand.

Installing a release is covered in the [README](../README.md#install).

## Verifying a download

Download your file and `SHA256SUMS` into the same folder, then:

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

`--ignore-missing` skips the files you did not download. Expected output, for example:

```text
ai-workspace_<version>_amd64.deb: OK
```

`FAILED` means the file is not the one the release process produced. Do not
install it; download it again.

### Checking where it was built

From 1.0.1, each package comes with signed build provenance: a statement, signed through
Sigstore, that the file was built by this repository's release workflow from the tag's commit.
With the GitHub command-line tool (`sudo dnf install gh` on Fedora, `sudo apt install gh` on
Ubuntu and Debian, `winget install GitHub.cli` on Windows; then `gh auth login`):

```bash
gh attestation verify <file> --repo Tuominen04/ai-workspace
```

with `<file>` the `.rpm`, `.deb`, AppImage or setup `.exe` you downloaded (the `.exe` from
1.2).

It ends with `Verification succeeded!` for a genuine package. The same signed statement is
attached to the release: as `ai-workspace-<version>.x86_64.rpm.sigstore.json` up to 1.0.1, and
from 1.1 as `ai-workspace-<version>.sigstore.json`, one statement covering every package of
the release (the `.rpm`, the `.deb` and the AppImage, and from 1.2 the setup `.exe`). Pass it with `--bundle` to check against that file instead of
GitHub's copy.

## Cutting a release

0. Run the [release checklist](checklist/release-checklist.md) against the commit to be tagged,
   with real Ollama on the current Fedora, and its short Linux section on the test machines
   (Ubuntu 24.04 and Debian 13 with the `.deb`, openSUSE with the AppImage; spec 010) and its
   Windows 11 section with the setup `.exe` (spec 012). Most of it is the release tests, one
   command per machine (`npm run app-tests -- --model <model>
   --podman --stop-ollama` in `desktop/`, spec 011, `desktop/app-tests/README.md`), whose reports
   are attached; the rest is a short manual part. For 1.0 and later this is required (ADR-0016):
   the filled-in copy is kept as `docs/checklist/v<version>.md` and linked from the version
   bump pull request, and no issue labelled `bug` may be open.
1. Set the new `version` under `[workspace.package]` in the root `Cargo.toml`,
   run `cargo build` so `Cargo.lock`
   follows, rename `## [Unreleased]` in `CHANGELOG.md` to `## [<version>] - <date>` (add an
   empty `## [Unreleased]` above it and update the links at the bottom), and merge that to
   `main`.
2. Tag the merged commit and push the tag:

   ```bash
   git checkout main && git pull
   git tag v<version>
   git push origin v<version>
   ```

3. Wait for the **Release** workflow (`gh run watch`). It ends with a **draft**
   release holding the four packages, `SHA256SUMS` and the provenance.
4. Read the draft. Download the packages from it and try them if you want to.
5. Write the release notes in the draft (a summary with download and install steps; the
   version's section of `CHANGELOG.md` is a starting point), then publish it:

   ```bash
   gh release edit v<version> --draft=false
   ```

The workflow never publishes on its own. Until step 5 the release is a draft
and is not shown as the latest release.

## What stops a release

The workflow ends without creating anything when:

- a release for the tag already exists (the existing one is left unchanged);
- the tagged commit is not on `main`;
- the tag does not equal `version` in the root `Cargo.toml` (the message states both);
- any test fails, or `Cargo.lock` is out of date;
- the `.rpm` does not install on Fedora, or the `.deb` on Ubuntu 24.04 or Debian 13,
  or either is not `ai-workspace <version>`, does not provide the `ai-workspace`
  command or its menu entry, or the binary is missing a library;
- the AppImage does not extract, or its binary is missing a library that it should
  carry itself;
- `ai-workspace --version` from any of the four packages does not print
  `ai-workspace <version>`.

To retry after fixing the cause, delete the tag
(`git push --delete origin v<version>` and `git tag -d v<version>`) and push
it again from the fixed `main`.

## What the workflow does

Three jobs:

- **checks** (read-only access): the release does not exist yet, the tag is on
  `main` and equals the version.
- **build** (read-only access, `packages.yml`): on Linux and on Windows, runs
  `cargo test --locked --workspace` (the core, the command line and the
  desktop shell) and builds the packages with `npm ci && npm run tauri build`
  in `desktop/`. It checks the `.rpm` in a Fedora container, the `.deb` in Ubuntu
  24.04 and Debian 13 containers and the extracted AppImage in a Debian
  container; on the Windows runner it installs the setup `.exe` silently for the
  runner's user, checks the app, its licences, the Start menu entry and the
  Settings → Apps entry, uninstalls it silently and checks that a workspace folder
  and settings file are left as they were. A last job writes one `SHA256SUMS` for
  all four files. The same workflow runs on pull requests that change the
  packaging, and on release pull requests (those with the filled-in checklist,
  `docs/checklist/v<version>.md`), so the files can be downloaded from that run
  and tried before a release. A newer push to the same pull request cancels the
  older run; a run for a tag is never cancelled. Those pull requests also run the release tests on
  Ubuntu, Fedora and Windows (`app-tests.yml`, a trial, spec 015); read their reports, but
  they do not replace the checklist.
- **draft** (write access): takes the finished files, attests their build
  provenance and creates the draft release. It checks out no code and runs no
  project code.

## Building the package locally

For checking the package, not for releasing it (needs the packages listed in
`docs/desktop.md`):

```bash
cd desktop
npm ci
npm run tauri build
rpm -qip "../target/release/bundle/rpm/AI Workspace-"*.rpm   # name, version, license
rpm -qlp "../target/release/bundle/rpm/AI Workspace-"*.rpm   # the installed files
dpkg-deb -I ../target/release/bundle/deb/*.deb                # name, version, dependencies
```

The AppImage step needs FUSE, or `APPIMAGE_EXTRACT_AND_RUN=1` in the environment as the
workflow sets it.

On Windows (with the Visual Studio Build Tools, Rust and Node), the same `npm ci` and
`npm run tauri build` in `desktop/` write the installer to
`target\release\bundle\nsis\`.

The package is described by the `bundle` section of
`desktop/src-tauri/tauri.conf.json`; on Windows, Tauri merges
`desktop/src-tauri/tauri.windows.conf.json` over it (the NSIS target, installing for the
current user, not downloading WebView2, the `.ico` icon and the licence files). Its name `ai-workspace` comes from
`productName` ("AI Workspace") and the installed binary's from `mainBinaryName`;
Tauri names the files after the product, and the workflow renames them to the names in
the table above. The version comes from the workspace.
