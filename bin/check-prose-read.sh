#!/usr/bin/env bash
# Find tests that read a prompt or docs .md as text or count its lines (#1452: the logic lives in
# check-prose-read/cli.js; this adapter keeps the bash entry point).
# Usage: check-prose-read.sh [--rel <rel>] [--head <path> | --source-pool worktree] <file1> [file2 ...]
#        check-prose-read.sh --scan [--root <dir>]
# Exit 0: no HIGH. Exit 1: HIGH found. Exit 2: a usage error, a missing file, or no node on PATH.
set -euo pipefail
if ! command -v node >/dev/null 2>&1; then echo "check-prose-read.sh: node not found on PATH; install Node.js to run the prose-read check" >&2; exit 2; fi
cli="$(dirname "${BASH_SOURCE[0]}")/check-prose-read/cli.js"
if [[ ! -f "$cli" ]]; then echo "check-prose-read.sh: predicate library unavailable ($cli not found)" >&2; exit 2; fi
exec node "$cli" "$@"
