#!/usr/bin/env bash
# find-companion-issues.sh --primary <N> [--exclude <N>[,<N>...]] [--max-candidates <int>] [--target-checkout-root <dir>]
# Open issues that can be settled with <primary>. This part checks the arguments and the remote and lists the
# identifiers (names in the target checkout; omitted, the agents main root); find-companion-issues/main.js does the rest.
# stdout, TSV: <N> <title> <reason> <state> <sibling|not-sibling|unknown> <checked|unverified>, most reasons first,
#   then UNREADABLE <N> <code>, UNREADABLE_REST <count>, NOTICE <code> <detail>. reason = xref | ident:<name> |
#   sibling-of:#<P> | file:<name> | kw:<n>, comma-joined; ident and kw alone make no companion.
# stderr: [companion] REASON=<code> <detail>, and last [companion] GH_CALLS=<n>. Limits: find-companion-issues/limits.js.
# Exit: 0 complete, candidates or not; 1 non-GitHub remote; 2 bad arguments; 3 partial, the rows are valid and a
#   NOTICE or UNREADABLE says what is missing; 4 failed, no candidate rows (a NOTICE says why, if it got that far).
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

PRIMARY=""
EXCLUDE_CSV=""
MAX_CANDIDATES=5
TARGET_CHECKOUT_ROOT=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --primary)
            [[ $# -ge 2 ]] || { echo "[find-companion-issues] $1 needs a value" >&2; exit 2; }
            PRIMARY="${2:-}"
            shift 2
            ;;
        --exclude)
            [[ $# -ge 2 ]] || { echo "[find-companion-issues] $1 needs a value" >&2; exit 2; }
            EXCLUDE_CSV="${2:-}"
            shift 2
            ;;
        --max-candidates)
            [[ $# -ge 2 ]] || { echo "[find-companion-issues] $1 needs a value" >&2; exit 2; }
            MAX_CANDIDATES="${2:-}"
            shift 2
            ;;
        --target-checkout-root)
            [[ -n "${2:-}" ]] || { echo "[find-companion-issues] --target-checkout-root needs a directory" >&2; exit 2; }
            TARGET_CHECKOUT_ROOT="$2"
            shift 2
            ;;
        *)
            echo "[find-companion-issues] unknown argument: $1" >&2
            echo "Usage: find-companion-issues.sh --primary <N> [--exclude <N>[,<N>...]] [--max-candidates <int>] [--target-checkout-root <dir>]" >&2
            exit 2
            ;;
    esac
done

if [[ ! "$PRIMARY" =~ ^0*[1-9][0-9]*$ ]]; then
    echo "[find-companion-issues] --primary <N> required (numeric)" >&2
    exit 2
fi

if [[ ! "$MAX_CANDIDATES" =~ ^0*[1-9][0-9]*$ ]]; then
    echo "[find-companion-issues] --max-candidates must be a positive integer" >&2
    exit 2
fi

# NON_GITHUB gate — must be the very first runtime check.
if command -v is-github-dotcom-remote >/dev/null 2>&1; then
    _NGH_CMD=is-github-dotcom-remote
else
    _NGH_CMD="${SCRIPT_CHECKOUT_ROOT}/bin/is-github-dotcom-remote"
fi
if ! "${_NGH_CMD}" >/dev/null 2>&1; then
    echo "[find-companion-issues] non-GitHub remote — skipping" >&2
    exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/companion-passes.sh
. "$SCRIPT_DIR/lib/companion-passes.sh"
companion_pass_b_identifiers "$TARGET_CHECKOUT_ROOT"

rc=0
bash "$SCRIPT_DIR/lib/companion-launch.sh" extract node "$SCRIPT_DIR/find-companion-issues/main.js" \
    --primary "$PRIMARY" --exclude "$EXCLUDE_CSV" --max-candidates "$MAX_CANDIDATES" <<<"$IDENTIFIER_SET" || rc=$?
[[ -z "${COMPANION_PID_DIR:-}" ]] || rm -f "$COMPANION_PID_DIR/extract.pid"
case "$rc" in
    0|2|3|4) exit "$rc" ;;
    *) echo "[find-companion-issues] the extraction ended with exit code $rc" >&2; exit 4 ;;
esac
