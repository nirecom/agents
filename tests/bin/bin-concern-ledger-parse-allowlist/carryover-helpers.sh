# tests/bin/bin-concern-ledger-parse-allowlist/carryover-helpers.sh
# Tests: bin/lib/concern-ledger.sh
# Tags: concern-ledger, carryover, issue-3267, scope:common, pwsh-not-required
# Sourced by tests/bin/bin-concern-ledger-parse-allowlist.sh before the carryover-*.sh
# fragments (#3267 D4, S11-S14): fixture and helpers those fragments share.

# TL3 gap (filesystem-semantics): the library is sourced and the CLI is run with
# bash directly; the real review wrappers' process tree and an NTFS case-folded
# control dir are not exercised.

CO_ROOT="$TMPDIR_BASE/carryover"
RWC="$AGENTS_ROOT/bin/lib/codex-review-loop/review-wrapper-control.sh"
mkdir -p "$CO_ROOT/work"
cd "$CO_ROOT/work" || exit 1

# Labelled assertions on the suite's reporters.
co_eq() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1 — want=$(printf '%q' "$2") got=$(printf '%q' "$3")"; fi; }
co_has() { if printf '%s' "$3" | grep -Fq -- "$2"; then pass "$1"; else fail "$1 — missing $(printf '%q' "$2") in: $3"; fi; }
co_lacks() { if printf '%s' "$3" | grep -Fq -- "$2"; then fail "$1 — unexpected $(printf '%q' "$2") in: $3"; else pass "$1"; fi; }
co_match() { if printf '%s' "$3" | grep -Eq -- "$2"; then pass "$1"; else fail "$1 — /$2/ does not match: $3"; fi; }

# Single library load; every call runs in its own subshell.
CO_LIB_LOADED=0
if [[ -f "$LIB" ]]; then
    set +u
    if source "$LIB" >/dev/null 2>&1; then CO_LIB_LOADED=1; fi
    set -u
fi
[[ "$CO_LIB_LOADED" -eq 1 ]] || fail "carryover: implementation missing — could not load bin/lib/concern-ledger.sh"
cl() { [[ "$CO_LIB_LOADED" -eq 1 ]] || return 127; ( set +u; "$@" ); }

# Paths: the control-dir layout the CLI resolves (#2434).
ctl_dir() { mkdir -p "$WORKFLOW_STATE_DIR/$1.control"; printf '%s' "$WORKFLOW_STATE_DIR/$1.control"; }
led() { printf '%s/%s-concern-ledger.txt' "$(ctl_dir "$1")" "$2"; }
carrier() { printf '%s/%s-concern-carrier.md' "$(ctl_dir "$1")" "$2"; }

# Ledger-v2 rows: ID|SEV|STATE|FIRST|LAST|SLOT|DISCRIM|ORIGIN|PRODUCERS|FLAGS|TEXT.
mk_ledger() { printf '#concern-ledger-v2|%s|%s|cycle=%s%s\n' "$2" "$3" "$4" "${5:-}" > "$1"; }
add_entry() { printf '%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s\n' "$2" "$3" "$4" "$5" "$6" "$7" "$8" "$9" "${10}" "${11}" "${12}" >> "$1"; }
# add_text_entry <f> <id> <sev> <state> <first> <last> <text> [flags] — body slot + discrim of <text>.
# PP is the plan formats' codex producer (cl_allowed_producers).
PP="review-plan-codex"
add_text_entry() {
    add_entry "$1" "$2" "$3" "$4" "$5" "$6" "$(cl cl_slot_body "$7")" "$(cl cl_discrim "$7")" \
        "$PP" "$PP" "${8:--}" "$7"
}
field() { grep -m1 -- "^$2|" "$1" 2>/dev/null | cut -d'|' -f"$3"; }
state_of() { field "$1" "$2" 3; }
flags_of() { field "$1" "$2" 10; }
entry_count() { grep -cE '^C[0-9]+\|' "$1" 2>/dev/null || true; }
id_for_text() {
    local line
    while IFS= read -r line; do
        [[ "$line" =~ ^C[0-9]+\| ]] || continue
        [[ "$(printf '%s' "$line" | cut -d'|' -f11-)" == "$2" ]] && { printf '%s' "${line%%|*}"; return; }
    done < "$1"
    printf 'NONE'
}

# run_cli <args...> — sets LAST_OUT / LAST_RC; clx <sub> <sid> <fmt> [args] addresses a ledger.
run_cli() { LAST_OUT="$(bash "$CLI" "$@" 2>"$CO_ROOT/last-err.txt")"; LAST_RC=$?; }
clx() { local s="$1" i="$2" f="$3"; shift 3; run_cli "$s" --plans-dir "$WORKFLOW_PLANS_DIR" --session-id "$i" --format "$f" "$@"; }
LAST_OUT=""; LAST_RC=0

# Reviewer reports: anchored delta lines (security) and numbered findings (plan formats).
anchored() { printf '[%s] %s | %s#%s | %s | %s\n' "$1" "$2" "$3" "$4" "$5" "$6"; }
mk_delta_report() {
    local f="$1" l; shift
    { printf '## Codex Review: PERFORMED\n\n## Concern Delta\n'; for l in "$@"; do printf '%s\n' "$l"; done; printf '\n'; } > "$f"
}
mk_numbered_report() {
    local f="$1" l; shift
    { printf '<!-- begin-codex-output -->\n'; for l in "$@"; do printf '%s\n' "$l"; done; printf '<!-- end-codex-output -->\n'; } > "$f"
}
NONE_REPORT="$CO_ROOT/none-delta.txt"
mk_delta_report "$NONE_REPORT" "(none)"

# reduce_round <in> <out> <round> <fmt> <producer@exec@raw[@numbered]>... — as the reducer suite's.
reduce_round() {
    local inl="$1" outl="$2" round="$3" fmt="$4" run spec prod rest exec raw adapter norm plabel
    shift 4
    run="$(mktemp -d "$CO_ROOT/rr-XXXXXX")"; mkdir -p "$run/staging" "$run/norm"
    for spec in "$@"; do
        prod="${spec%%@*}"; rest="${spec#*@}"; exec="${rest%%@*}"; rest="${rest#*@}"; raw="${rest%%@*}"
        if [[ "$rest" == *"@"* ]]; then adapter="${rest#*@}"; else adapter="anchored"; fi
        norm="$run/norm/$prod.txt"; : > "$norm"
        if [[ "$adapter" == "numbered" ]]; then
            CL_PRODUCER="$prod" cl cl_parse_numbered "$raw" "$norm" >/dev/null 2>>"$run/err.txt"; plabel="COMPLETE"
        else
            plabel="$(cl cl_parse_anchored "$raw" "$prod" "$norm" 2>>"$run/err.txt" | head -n1 | tr -d '[:space:]')"
        fi
        cl cl_stage "$run/staging" "$fmt" "$round" "$prod" "$exec" "${plabel:-ABSENT}" "$norm" >/dev/null 2>>"$run/err.txt"
    done
    cl cl_reduce "$inl" "$run/staging/*" "$round" "$fmt" "$outl" >/dev/null 2>>"$run/err.txt"
}

# mk_state <sid> <event-json>... — a v5 state file; seq is numbered from 1.
mk_state() {
    local sid="$1" ev n=0 evs=""; shift
    for ev in "$@"; do
        n=$((n + 1)); [ -n "$evs" ] && evs="$evs,"
        evs="$evs{\"seq\":$n,${ev#\{}"
    done
    printf '{"version":5,"session_id":"%s","created_at":"2026-11-30T00:00:00.000Z","session_start_context":{"cwd":"%s","git_branch":"feature/x","transcript_path":""},"deliverable_type":"wf-code","events":[%s]}\n' \
        "$sid" "$(np "$CO_ROOT/work")" "$evs" > "$WORKFLOW_STATE_DIR/$sid.json"
}
# mk_marker <sid> <marker-file> <accepted_at> — an exit-6 accept marker (bin/accept-exit6-residual shape).
mk_marker() { printf 'accepted_at=%s\nreason=user accepted the residual\nterminal_fp=fp\nterminal_ledger=led\n' "$3" > "$(ctl_dir "$1")/$2"; }

# rwc_open_high <sid> <ledger> — the review wrappers' open-HIGH probe for security-code.
rwc_open_high() {
    ( SESSION_ID="$1"; PLANS_DIR="$WORKFLOW_PLANS_DIR"; set +u
      source "$RWC" >/dev/null 2>&1 || exit 1
      _rwc_open_high security-code "$2" ) 2>/dev/null
}
