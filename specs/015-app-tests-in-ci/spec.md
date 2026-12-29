# Feature Specification: Release App Tests in CI

**Created**: 2026-12-28

**Status**: Trial. Decisions are in ADR-0025, which amends ADR-0018.

## What and why

The release tests (spec 011) run only by hand on the maintainer's machines, which means four
machines before every release. Running them on GitHub's runners, against the packages built
for the release pull request, could replace much of that work.

## Scope

- They run on pull requests that build the packages (packaging changes and release pull
  requests) and when the Packages workflow is started by hand. Never on a tag, so they cannot
  stop a release.
- Ubuntu 24.04 with the `.deb` and Fedora 44 with the `.rpm`, each in a virtual display, and
  Windows with the setup `.exe` (on `windows-2022`; see ADR-0025). GitHub has no Fedora runner, so Fedora runs in a container on
  the Ubuntu runner. There is no systemd in it, so, as on Windows, Ollama runs as `ollama serve`
  and the checks that stop it skip.
- A pinned Ollama, checked against its SHA-256, and the model `qwen3:1.7b` on the CPU.
- The reports, and a screenshot and the window's text for each failed check, are kept as
  workflow artifacts.

## Out of scope

- Making the jobs required checks.
- Podman, Debian, openSUSE and the AppImage.
- Removing anything from the release checklist: that follows once the jobs have proved
  reliable over a few releases.

## How we know it works

- All three jobs finish within 45 minutes and write a report.
- A check that fails there also fails on the maintainer's machine, or the cause is understood.
- `npm run app-tests` still refuses to start under `CI` unless the workflow asks for it, and
  `npm test`, `npm run e2e` and `cargo test` still do not collect the tests.
