#!/usr/bin/env bash
# bin/lib/concern-ledger/outcome.sh — #3267 S14: how a review cycle's outcome lands in the ledger.
# Approval closes the open entries, the user's accepts mark them accepted, and the ledger itself
# is kept so the next cycle continues its numbering. Sourced by bin/concern-ledger.

CL_ACCEPT_EVENTS_JS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/accept-events.js"

# cl_max_id <ledger> — the highest concern number, 0 when the ledger holds none.
cl_max_id() {
    local f="$1"
    [ -f "$f" ] || { printf '0\n'; return 0; }
    awk -F'|' '/^C[0-9]+\|/ { n = substr($1, 2) + 0; if (n > m) m = n } END { printf "%d\n", m + 0 }' "$f"
}

# _cl_rewrite_open <ledger> <header-suffix> <dm> <state> — rewrite every open/reopened row:
# MEDIUM rows become accepted with cap-downgrade when <dm> > 0, the rest become <state>.
# A non-empty <header-suffix> replaces the header's accepted_through.
_cl_rewrite_open() {
    local f="$1" suffix="$2" dm="$3" to="$4"
    awk -F'|' -v OFS='|' -v suffix="$suffix" -v dm="$dm" -v to="$to" '
        function addflag(cur, add) {
            if (cur == "" || cur == "-") return add
            if (index("," cur ",", "," add ",") > 0) return cur
            return cur "," add
        }
        NR == 1 && /^#concern-ledger-v2\|/ && suffix != "" {
            sub(/\|accepted_through=[^|]*/, "")
            print $0 suffix
            next
        }
        /^C[0-9]+\|/ && ($3 == "open" || $3 == "reopened") {
            if (dm > 0 && $2 == "MEDIUM") { $3 = "accepted"; $10 = addflag($10, "cap-downgrade") }
            else $3 = to
        }
        { print }
    ' "$f" | sp_publish_stdin "$f"
}

# cl_close_on_approve <ledger> [<downgraded-medium>] — the review approved the input: the open
# entries are fixed (resolved); with downgraded MEDIUMs, the MEDIUMs left open are accepted.
cl_close_on_approve() {
    local f="$1" dm="${2:-0}"
    case "$dm" in ''|*[!0-9]*) dm=0 ;; esac
    [ -f "$f" ] || return 0
    _cl_rewrite_open "$f" "" "$dm" resolved
}

# cl_apply_accepts <ledger> <sid> <control-dir> — when the user accepted this format's residual
# concerns after the header's accepted_through, mark the open entries accepted and advance it.
cl_apply_accepts() {
    local f="$1" sid="$2" ctl="$3" hdr fmt through at frc=0
    [ -f "$f" ] && [ -n "$sid" ] && [ -n "$ctl" ] || return 0
    hdr="$(head -n1 "$f" 2>/dev/null)"
    case "$hdr" in '#concern-ledger-v2|'*) ;; *) return 0 ;; esac
    # Cheap pre-check: no accept can exist without one of these on disk, and node is not free.
    # Only a listing that succeeded and found nothing skips; a failed one falls through to node.
    if ! grep -q 'accept' "${ctl%.control}.json" 2>/dev/null; then
        cl_pattern_file_exists "$ctl/*-exit6-accepted.txt" || frc=$?
        [ "$frc" -eq 1 ] && return 0
    fi
    fmt="$(printf '%s' "$hdr" | cut -d'|' -f2)"
    through="$(printf '%s' "$hdr" | grep -o 'accepted_through=[^|]*')"
    through="${through#accepted_through=}"
    at="$(node "$CL_ACCEPT_EVENTS_JS" --session "$sid" --control-dir "$ctl" --format "$fmt" \
        ${through:+--after "$through"} 2>/dev/null)" || return 0
    [ -n "$at" ] || return 0
    _cl_rewrite_open "$f" "|accepted_through=$at" 0 accepted
}

:  # load-success rc for the entrypoint's source check
