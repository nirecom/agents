# tests/lib/codex-reviewer-fixture/loop.sh — drives the real review loop with the shared fake codex.
# Sourced after callers.sh, with the fixture repo as cwd.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "loop.sh: source only" >&2; exit 1; fi

CXF_DRAFT="$WORKFLOW_PLANS_DIR/draft.md"
CXF_CAP=2
printf 'none\n' > "$WORKFLOW_PLANS_DIR/tradeoffs.md"
seq 1 40 > "$CXF_DRAFT"
{
    printf '## Concern Delta\n\n## HIGH\n- [HIGH] - | a.txt#1 | correctness | the guard is missing\n'
    printf '\n## MEDIUM\n(none)\n\n## LOW\n(none)\n'
} > "$CXF_TMP/reply.security-code"
printf 'NEEDS_REVISION\n1. [HIGH] the guard is missing\n' > "$CXF_TMP/reply.detail-plan"
cxf_ctl() { printf '%s/%s.control' "$WORKFLOW_STATE_DIR" "$1"; }

# cxf_loop <format> <sid> [args] — one real loop run. Sets L_RC, L_OUT and L_ERR.
cxf_loop() {
    local fmt="$1" sid="$2"
    shift 2
    L_RC=0
    [ "$fmt" = security-code ] || set -- --draft-file "$CXF_DRAFT" "$@"
    ( export PATH="$CXF_BIN:$PATH" HOME="$CXF_TMP/home" AGENTS_MAIN_ROOT="$AGENTS_ROOT"
      run_with_timeout 90 bash "$AGENTS_ROOT/bin/run-codex-review-loop" --format "$fmt" --session-id "$sid" \
        --plans-dir "$WORKFLOW_PLANS_DIR" --accepted-tradeoffs "$WORKFLOW_PLANS_DIR/tradeoffs.md" \
        --repo-root "$CXF_REPO" --cap "$CXF_CAP" "$@" ) > "$CXF_TMP/loop.out" 2> "$CXF_TMP/loop.err" < /dev/null || L_RC=$?
    L_OUT="$(cat "$CXF_TMP/loop.out")"
    L_ERR="$(cat "$CXF_TMP/loop.err")"
}
# cxf_edit <format> — the author's change between two rounds.
cxf_edit() {
    if [ "$1" = security-code ]; then printf 'edit %s\n' "$RANDOM$RANDOM" >> "$CXF_REPO/a.txt"
    else printf 'edit %s\n' "$RANDOM$RANDOM" >> "$CXF_DRAFT"; fi
}
# cxf_records <sid> — the version refs plus every record an invalid review must not touch.
cxf_records() {
    local f
    git -C "${CXF_REPO:?}" for-each-ref --format='%(refname) %(objectname)' refs/agents-review
    for f in "$(cxf_ctl "$1")"/*; do
        case "${f##*/}" in
            *.lock) ;;
            *review-rounds.jsonl|*round-number*|*last-round*|*concern-ledger*|*concern-journal*|*ropped*) printf '%s %s\n' "${f##*/}" "$(cksum < "$f")" ;;
        esac
    done
}
cxf_rounds() { local f; f="$(cxf_ctl "$1")/$2-review-rounds.jsonl"; if [ -f "$f" ]; then grep -c . "$f"; else printf 0; fi; }

# cxf_unusable <format> — round 1 is valid; then every kind of unusable review of an edited target.
cxf_unusable() {
    local fmt="$1" sid="unusable-$1" before kind mcp mode rc reply models calls path
    CXF_CAP=4
    cxf_reset "$CXF_LOG_DIR"
    export CXF_MCP=ok CXF_REPLY_FILE="$CXF_TMP/reply.$fmt"
    cxf_loop "$fmt" "$sid"
    ck "precondition: a valid round 1 asks for a revision" 1 "$L_RC"
    ck "precondition: it is recorded" 1 "$(cxf_rounds "$sid" "$fmt")"
    ck_has "precondition: the reviewed version is recorded" "refs/agents-review/$sid/$fmt" "$(cxf_records "$sid")"
    ck_has "precondition: the concern is in the ledger" "|HIGH|open|" "$(cat "$(cxf_ctl "$sid")"/*-concern-ledger.txt)"
    cxf_edit "$fmt"
    path=draft.md
    [ "$fmt" = security-code ] && path=a.txt
    rc=0
    ( cd "${CXF_REPO:?}" || exit 90
      node "$AGENTS_ROOT/bin/review-baseline" dropped-write --session "$sid" --format "$fmt" --paths "$path" ) > /dev/null || rc=$?
    ck "precondition: a Dropped path is recorded" 0 "$rc"
    before="$(cxf_records "$sid")"
    ck_has "precondition: the records compared below hold the Dropped record" "review-dropped.json" "$before"
    while IFS='|' read -r kind mcp mode rc reply models calls; do
        cxf_reset "$CXF_LOG_DIR"
        # A usable answer of the format, so only the row's own fault makes the review unusable.
        [ "$fmt:$reply" != security-code:APPROVED ] || reply="(none)"
        export CXF_MCP="$mcp" CXF_STDERR="$mode" CXF_RC="$rc" CXF_REPLY="$reply" CXF_MODELS="$models"
        cxf_loop "$fmt" "$sid"
        ck "$kind: reviews codex was asked for" "$calls" "$(cxf_calls "$CXF_LOG_DIR")"
        ck "$kind: the loop hands over to the fallback" 3 "$L_RC"
        ck "$kind: refs, rounds, ledger and Dropped are as before" "" "$(diff <(printf '%s\n' "$before") <(cxf_records "$sid") | paste -sd' ' -)"
        ck_lacks "$kind: the review is not reported as performed" "## Codex Review: PERFORMED" "$L_OUT"
    done <<'TABLE'
codex exit 1|ok|measured|1|APPROVED||1
server gone|closed|measured|0|APPROVED||1
a failed read that was read again|internal ok|measured|0|APPROVED||1
a -32001 that is not in the read record|unrecorded|measured|0|APPROVED||1
stderr empty||empty|0|APPROVED||1
answer empty|ok|measured|0|||1
no model list|ok|measured|0|APPROVED|fail|0
TABLE
}
