#!/usr/bin/env bash
# Runs the checks CI runs on Linux (.github/workflows/ci.yml), so a change can be
# verified before it is pushed. Usage: scripts/check.sh [core|shell|interface|e2e|all]
# Without an argument: core and interface.
set -euo pipefail
cd "$(dirname "$0")/.."

core() {
    cargo fmt --all --check
    cargo clippy --locked --workspace --exclude ai-workspace-desktop --all-targets -- -D warnings
    cargo test --locked --workspace --exclude ai-workspace-desktop
}

# Needs WebKitGTK.
shell() {
    cargo clippy --locked -p ai-workspace-desktop --all-targets -- -D warnings
    cargo test --locked -p ai-workspace-desktop
    git diff --exit-code -- desktop/src/lib/bindings
}

interface() {
    (cd desktop && npm ci && npm run lint && npm run typecheck && npm test && npm run build)
}

# Needs Playwright's Chromium: npx playwright install chromium
e2e() {
    (cd desktop && npm ci && npm run e2e)
}

case "${1:-default}" in
    default) core; interface ;;
    core | shell | interface | e2e) "$1" ;;
    all) core; shell; interface; e2e ;;
    *) echo "usage: scripts/check.sh [core|shell|interface|e2e|all]" >&2; exit 2 ;;
esac
