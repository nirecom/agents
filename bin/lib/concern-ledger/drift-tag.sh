#!/usr/bin/env bash
# bin/lib/concern-ledger/drift-tag.sh — the single owner of the [glossary-drift …]
# concern tag (#2529). A tagged concern is never rejected; only cl_accept closes it,
# and only when bin/check-glossary-ledger-rescan finds its term no longer drifting (#3314).
# Every failure on the accept path refuses (rc 4).
# Sourced by bin/lib/concern-ledger.sh; no `set -e` (a sourced library).

CL_DRIFT_TAG_PREFIX='[glossary-drift '
CL_DRIFT_TERM_RE='\[glossary-drift term=([^]|]+)\]'
CL_DRIFT_ACCEPT_LABEL='accepted(glossary-drift)'
# The rescan ships beside this library, so it is resolved from this file's own
# checkout — never from the main worktree, which may predate it while a linked worktree adds it.
CL_DRIFT_RESCAN_CLI="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." 2>/dev/null && pwd)/check-glossary-ledger-rescan"

# cl_is_drift_tagged <text> — 0 when the text carries the tag, 1 otherwise.
cl_is_drift_tagged() {
    case "$1" in *"$CL_DRIFT_TAG_PREFIX"*) return 0 ;; esac
    return 1
}

# cl_drift_term <text> — the tag's term (term= as the first field), or nothing.
cl_drift_term() {
    if [[ "$1" =~ $CL_DRIFT_TERM_RE ]]; then printf '%s' "${BASH_REMATCH[1]}"; fi
    return 0
}

# _cl_drift_row <ledger> <id> — the target row, or rc 1 when absent.
_cl_drift_row() {
    [ -f "$1" ] || return 1
    local row
    row="$(grep -m1 -E "^${2}\|" "$1" 2>/dev/null)" || return 1
    [ -n "$row" ] || return 1
    printf '%s' "$row"
}

# cl_guard_reject <ledger> <id> — 4 when the target concern is tagged, else 0.
# The rescan is never consulted: reject of a tagged concern is refused unconditionally.
cl_guard_reject() {
    local row rest
    row="$(_cl_drift_row "$1" "$2")" || return 0
    IFS='|' read -r _ _ _ _ _ _ _ _ _ _ rest <<< "$row"
    cl_is_drift_tagged "$rest" && return 4
    return 0
}

# _cl_drift_clear <text> <sid> <format> — 0 when the rescan finds the tag's term no longer
# drifting. Its stderr reaches the user: it names the cause and the way out.
_cl_drift_clear() {
    local term
    term="$(cl_drift_term "$1")"
    if [ -z "$term" ] || [ -z "$2" ] || [ -z "$3" ]; then
        printf 'concern-ledger: the [glossary-drift …] tag has no readable term, or no session or format was given\n' >&2
        return 1
    fi
    node "$CL_DRIFT_RESCAN_CLI" --session "$2" --format "$3" --term "$term" >/dev/null || return 1
}

# cl_accept <ledger> <id> <reason> <sid> <format> — close a tagged concern whose term no
# longer drifts. 0 written; 2 the concern is untagged; 4 refused (no ledger, no row, no term,
# still drifting, or undecided); 1 write failure. CL_DRIFT_HELD=1 when the rescan refused.
cl_accept() {
    local ledger="$1" id="$2" reason="$3" sid="${4:-}" format="${5:-}"
    local row rest upstream=1
    CL_DRIFT_HELD=0
    row="$(_cl_drift_row "$ledger" "$id")" || return 4
    IFS='|' read -r _ _ _ _ _ _ _ _ _ _ rest <<< "$row"
    cl_is_upstream_tagged "$rest" && upstream=0
    if cl_is_drift_tagged "$rest"; then
        # shellcheck disable=SC2034  # read by bin/review-loop-upstream
        _cl_drift_clear "$rest" "$sid" "$format" || { CL_DRIFT_HELD=1; return 4; }
    elif [ "$upstream" -ne 0 ]; then
        return 2
    fi
    # #2814: an [upstream-inconsistency …] concern closes on the user's recorded C; one that
    # also carries the glossary-drift tag has passed its rescan above.
    if [ "$upstream" -eq 0 ]; then cl_upstream_accept "$ledger" "$id" "$reason" "$sid" "$format"; return $?; fi
    _cl_dismiss_write "$ledger" "$id" "$reason" "$CL_DRIFT_ACCEPT_LABEL" || return 1
    return 0
}

:  # load-success rc for the entrypoint's source check
