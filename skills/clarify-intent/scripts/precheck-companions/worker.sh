#!/usr/bin/env bash
# worker.sh — the work of ../precheck-companions.sh, which starts it and limits its time.
# Args: --run-id <id> --seed <N> --exclude <csv> [--session <sid>]
# stdout: RUN_ID=, STATUS=, then per candidate 8 tab-separated columns:
#   N title reason state sibling decomp-verdict companion-driven-signals wip
#   and the lines UNREADABLE, UNREADABLE_REST and NOTICE of companion-search.sh as they are.
# --session: the same result as JSON at <session control dir>/companion-precheck.json. The earlier
#   record goes first, so what is there afterwards is this run's; compare run_id to be sure.
# exit: as ../precheck-companions.sh; 2 prints nothing on stdout, the caller does.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LAUNCH="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib/companion-launch.sh"

RUN_ID=""
SEED=""
EXCLUDE_CSV=""
SESSION=""
LEGACY_OUTPUT=""
OUTPUT_FILE=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --run-id|--seed|--exclude|--session|--output-file)
            [[ $# -ge 2 ]] || { echo "[precheck-companions] $1 needs a value" >&2; exit 2; }
            case "$1" in
                --run-id)      RUN_ID="$2" ;;
                --seed)        SEED="$2" ;;
                --exclude)     EXCLUDE_CSV="$2" ;;
                --session)     SESSION="$2" ;;
                --output-file) LEGACY_OUTPUT="$2" ;;
            esac
            shift 2
            ;;
        *) echo "[precheck-companions] unknown argument: $1" >&2; exit 2 ;;
    esac
done

if [[ ! "$RUN_ID" =~ ^[A-Za-z0-9_-]+$ ]]; then
    echo "[precheck-companions] --run-id required" >&2
    exit 2
fi
if [[ -z "$SEED" ]]; then
    echo "[precheck-companions] --seed required" >&2
    exit 2
fi
if [[ ! "$SEED" =~ ^[0-9]+$ ]]; then
    echo "[precheck-companions] --seed must be a positive integer" >&2
    exit 2
fi

# --- BEGIN temporary: plans-dir control files -> workflow control dir migration added 2026-09-28 ---
# deletion-condition: remove after 2026-12-28 (release + 3 months) together with hooks/lib/temporary-migrations/control-dir-split/, bin/migrate-control-dir and the legacy-argument shims; keep guard (c) until then
if [[ -n "$LEGACY_OUTPUT" ]]; then
    if ! LEGACY_HIT="$(bash "$LAUNCH" worker.node node "${SCRIPT_CHECKOUT_ROOT}/hooks/lib/temporary-migrations/control-dir-split/legacy-arg.js" "$LEGACY_OUTPUT" "$SESSION" companion-precheck.json)"; then
        echo "[precheck-companions] --output-file is accepted only as the legacy session-prefixed companion-precheck.json path in the plans dir" >&2
        exit 2
    fi
    SESSION="${LEGACY_HIT%%$'\t'*}"
fi
# --- END temporary: plans-dir control files -> workflow control dir migration ---

# finish <status> <exit code> [lines]
finish() {
    printf 'RUN_ID=%s\nSTATUS=%s\n' "$RUN_ID" "$1"
    [[ -z "${3:-}" ]] || printf '%s\n' "$3"
    exit "$2"
}

if [[ -n "$SESSION" ]]; then
    if ! OUTPUT_FILE="$(bash "$LAUNCH" worker.node node "${SCRIPT_CHECKOUT_ROOT}/bin/workflow-control-dir" --session "$SESSION" --file companion-precheck.json --for-write)"; then
        echo "[precheck-companions] session control directory unresolved for '$SESSION'" >&2
        exit 2
    fi
    OUTPUT_FILE="${OUTPUT_FILE%$'\r'}"
    # A glob needs forward slashes in a Windows path.
    [[ ! "$OUTPUT_FILE" =~ ^[A-Za-z]: ]] || OUTPUT_FILE="${OUTPUT_FILE//\\//}"
    if ! rm -f "$OUTPUT_FILE" "$OUTPUT_FILE".tmp.*; then
        echo "[precheck-companions] cannot remove the earlier record" >&2
        finish failed 4
    fi
fi

# Sibling first, then PATH
COMPANION_SEARCH="${SCRIPT_DIR}/companion-search.sh"
if [[ ! -x "$COMPANION_SEARCH" ]]; then
    COMPANION_SEARCH="$(command -v companion-search.sh)" || {
        echo "[precheck-companions] companion-search.sh not found" >&2
        COMPANION_SEARCH=""
    }
fi
SEARCH_ARGS=("--seed" "$SEED")
[[ -n "$EXCLUDE_CSV" ]] && SEARCH_ARGS+=("--exclude" "$EXCLUDE_CSV")
FOUND=""
RC=4
if [[ -n "$COMPANION_SEARCH" ]]; then
    RC=0
    FOUND="$(bash "$LAUNCH" worker.search bash "$COMPANION_SEARCH" "${SEARCH_ARGS[@]}")" || RC=$?
    FOUND="${FOUND//$'\r'/}"
fi

case "$RC" in
    0) STATUS=complete; [[ $'\n'"$FOUND" =~ $'\n'[0-9] ]] || RC=1 ;;
    1) STATUS=skipped ;;
    3) STATUS=partial ;;
    *) STATUS=failed; RC=4 ;;
esac
# Rows of a failed run are no result; its notices say why it failed.
[[ "$STATUS" != failed ]] || FOUND="$(awk -F'\t' '$1 == "NOTICE"' <<<"$FOUND")"

# The decomposition verdicts are placeholders: the evaluation follows judge-decomposition.md.
DECOMP_VERDICT="wf-code"
ROWS="$(awk -F'\t' -v OFS='\t' -v decomp="$DECOMP_VERDICT" \
    '$1 ~ /^[0-9]+$/ { print $1, $2, $3, $4, $5, decomp, "", $6; next } { print }' <<<"$FOUND")"

write_record() {
    local tmp="$OUTPUT_FILE.tmp.$RUN_ID"
    # shellcheck disable=SC2016 # a jq program
    jq -Rn --arg run_id "$RUN_ID" --arg seed "$SEED" --arg status "$STATUS" --arg decomp "$DECOMP_VERDICT" '
        [inputs | select(length > 0) | split("\t")] as $lines
        | {schema_version: 2, run_id: $run_id, seed: ($seed | tonumber), status: $status,
           notices: [$lines[] | select(.[0] == "NOTICE") | {code: .[1], detail: (.[2] // "")}],
           baseline_verdict: $decomp, baseline_signals: [],
           candidates: [$lines[] | select(.[0] | test("^[0-9]+$"))
             | {number: (.[0] | tonumber), title: .[1], reason: .[2], state: .[3], sibling: .[4], wip: .[5],
                decomp_verdict: $decomp}],
           unreadable: [$lines[] | select(.[0] == "UNREADABLE") | {number: (.[1] | tonumber), reason: .[2]}],
           unreadable_rest: ([$lines[] | select(.[0] == "UNREADABLE_REST") | .[1] | tonumber][0] // 0)}' \
        <<<"$FOUND" > "$tmp" \
        && bash "$LAUNCH" worker.node node -e 'require("node:fs").renameSync(process.argv[1], process.argv[2])' "$tmp" "$OUTPUT_FILE" \
        && return 0
    rm -f "$tmp"
    return 1
}

if [[ -n "$OUTPUT_FILE" ]] && ! write_record; then
    echo "[precheck-companions] cannot write the record" >&2
    finish failed 4
fi
finish "$STATUS" "$RC" "$ROWS"
