#!/bin/bash
# install/linux/global-gitignore.sh — agents installer: global gitignore setup
#
# Applies the agents-managed block to the global ignore layer (the default
# ~/.config/git/ignore and the core.excludesFile target) by delegating to
# bin/global-ignore-apply, the single owner of the block (#3166).
# Without node it warns and skips; the next SessionStart applies the block.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI="$SCRIPT_DIR/../../bin/global-ignore-apply"

if ! command -v node >/dev/null 2>&1; then
    echo "install.sh: WARN: node not found; global ignore block not applied (SessionStart applies it later)." >&2
    exit 0
fi

node "$CLI"
