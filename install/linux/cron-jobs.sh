#!/usr/bin/env bash
# cron-jobs.sh - installer step: has bin/cron-jobs bring this PC's cron jobs timer in line with its settings (#3383)
# Usage: ./cron-jobs.sh
# The timer always runs the main checkout (AGENTS_MAIN_ROOT, else git's main worktree), never a linked worktree.
# reconcile exits 0 when done and 3 when it cannot settle now and the timer's next run will; both pass this step.
# Windows counterpart: install/win/cron-jobs.ps1.

set -euo pipefail

CHECKOUT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=bin/lib/main-worktree.sh
. "$CHECKOUT/bin/lib/main-worktree.sh"

root="${AGENTS_MAIN_ROOT:-}"
if [[ -z "$root" ]] && ! root="$(main_worktree_of "$CHECKOUT")"; then
    echo "cron-jobs: no AGENTS_MAIN_ROOT and $CHECKOUT is not a git checkout; cannot name the main checkout. Set AGENTS_MAIN_ROOT and run the installer again." >&2
    exit 1
fi
node_cmd="${CRON_JOBS_NODE:-}"
if [[ "$node_cmd" != /* || ! -x "$node_cmd" ]]; then node_cmd=node; fi
if ! command -v "$node_cmd" >/dev/null 2>&1; then
    echo "cron-jobs: node was not found on PATH; the cron jobs timer is left as it is. Install node, or set CRON_JOBS_NODE to its absolute path, and run the installer again." >&2
    exit 1
fi

cd "$root"
rc=0
"$node_cmd" bin/cron-jobs reconcile --from installer || rc=$?
case "$rc" in
    0 | 3) ;;
    *)
        echo "cron-jobs: bin/cron-jobs reconcile failed (exit code: $rc)" >&2
        exit 1
        ;;
esac
