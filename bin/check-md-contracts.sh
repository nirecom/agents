#!/usr/bin/env bash
# bin/check-md-contracts.sh — the md-contract gate (#1452): values, literals and tables that prompt
# and doc files share with the code owning them. Design: docs/architecture/claude-code/md-contracts-check.md.
# Usage: check-md-contracts.sh [--staged | --root <dir>] [--only <check>]
# Exit: 0 clean, 1 violation (one "<check>: <file>: <message>" line each), 2 usage error or unreadable input.
set -euo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
exec node "$SCRIPT_CHECKOUT_ROOT/bin/check-md-contracts/main.js" "$@"
