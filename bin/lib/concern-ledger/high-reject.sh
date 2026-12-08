#!/usr/bin/env bash
# bin/lib/concern-ledger/high-reject.sh — #3229 S3: a HIGH concern is rejected only with the user's
# grant (WORKFLOW_HIGH_REJECT_ACCEPTED, read through bin/check-high-reject-grant); the close carries
# flag user-rejected and leaves one concern-journal row. Sourced by core.sh; functions only.

CL_HR_GRANT_CLI="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." 2>/dev/null && pwd)/check-high-reject-grant"
CL_HR_DIALOG="codex-review-loop.high-reject"

# _cl_hr_header <ledger> — prints "<fmt> <sid>" from the v2 header line.
_cl_hr_header() {
    local h h2 h3
    IFS= read -r h < "$1" 2>/dev/null || return 1
    IFS='|' read -r _ h2 h3 _ <<< "$h"
    [ -n "${h2:-}" ] && [ -n "${h3:-}" ] || return 1
    printf '%s %s' "$h2" "$h3"
}

# cl_high_reject_guard <ledger> <id> — 0 for a non-HIGH row or a granted HIGH row, else 4 with a
# message naming the grant and the dialog. Fail-closed: an unreadable header or a missing CLI is 4.
cl_high_reject_guard() {
    local row sev discrim fmt sid hdr
    row="$(grep -m1 -E "^${2}\|" "$1" 2>/dev/null)" || return 0
    IFS='|' read -r _ sev _ _ _ _ discrim _ <<< "$row"
    [ "$sev" = "HIGH" ] || return 0
    hdr="$(_cl_hr_header "$1")" || hdr=""
    fmt="${hdr%% *}"; sid="${CL_SESSION_ID:-${hdr#* }}"
    if [ -n "$hdr" ] && [ -f "$CL_HR_GRANT_CLI" ] && node "$CL_HR_GRANT_CLI" --session "$sid" --format "$fmt" \
        --discrim "$discrim" >/dev/null 2>&1; then
        return 0
    fi
    printf 'concern-ledger: reject refused — %s is HIGH and needs the user'"'"'s grant: propose the reject with its grounds, ask AskUserQuestion %s, and on approval emit echo "<<WORKFLOW_HIGH_REJECT_ACCEPTED: fmt=%s discrim=%s <reason>>>" before rejecting\n' \
        "$2" "$CL_HR_DIALOG" "${fmt:-<format>}" "$discrim" >&2
    return 4
}

# cl_journal_close_row <ledger> <id> <producer> <reviewer> <kind> — appends one j1 row for a
# closed concern (column contract: bj_journal_lines). A missing journal writer or a failed append
# only warns: the ledger close already happened, and parked rows replay on the next append.
cl_journal_close_row() {
    local row last slot discrim text hdr fmt sid cat th tmp
    declare -F bj_journal_append >/dev/null || { printf 'WARN: concern journal writer not loaded; %s not journaled\n' "$2" >&2; return 0; }
    row="$(grep -m1 -E "^${2}\|" "$1" 2>/dev/null)" || return 0
    IFS='|' read -r _ _ _ _ last slot discrim _ _ _ text <<< "$row"
    hdr="$(_cl_hr_header "$1")" || return 0
    fmt="${hdr%% *}"; sid="${hdr#* }"
    cat="${slot##*:}"; [ "$cat" != "$slot" ] && [ -n "$cat" ] || cat="other"
    th="$(cl_sha256 "$(_cl_norm "$text")")"
    tmp="$(mktemp)" || return 0
    printf 'j1\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t-\t-\t%s\t%s\tunknown\t%s\tunknown\n' \
        "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$sid" "$fmt" "${last:-0}" "$3" "$4" "$5" "$cat" "$discrim" "${th:0:16}" \
        "$(printf '%s' "$text" | _cl_defang_untrusted | tr '\t\r' '  ')" > "$tmp"
    bj_journal_append "$(dirname "$1")" "$fmt" "$tmp" 1 || true
    rm -f "$tmp"
    return 0
}

# cl_high_reject_close <ledger> <id> <reason> — the dismiss write; a HIGH row also gets the
# user-rejected flag and its journal row (the guard has already required the grant).
cl_high_reject_close() {
    local sev
    IFS='|' read -r _ sev _ <<< "$(grep -m1 -E "^${2}\|" "$1" 2>/dev/null)"
    if [ "$sev" != "HIGH" ]; then
        _cl_dismiss_write "$1" "$2" "$3" ""
        return
    fi
    _cl_dismiss_write "$1" "$2" "$3" "" "user-rejected" || return 1
    cl_journal_close_row "$1" "$2" high-reject user rejected
}
