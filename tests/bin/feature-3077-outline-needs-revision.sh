#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/path-parse.sh, bin/run-codex-review-loop
# Tags: codex-review-loop, outline, verdict, classifier, fail-closed, TL2, scope:issue-specific
#
# #3077 S10: the outline review splits its non-approval in two. MISSING_ALTERNATIVE:
# stays for "no viable alternative was raised"; every other non-approval is the
# existing NEEDS_REVISION. The verdict parser must accept NEEDS_REVISION for
# outline-plan (CONTINUE, exit 1) while still rejecting any unknown verdict, and
# the other formats must keep rejecting MISSING_ALTERNATIVE:.
# TL3 gap: whether a live codex reviewer actually picks NEEDS_REVISION for a
# non-alternative concern (prompt behaviour, not parser behaviour).
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# The fixture lib first, harness.sh second: the harness reporters (case records) win.
# shellcheck source=../lib/codex-loop-fixture.sh
. "$AGENTS_ROOT/tests/lib/codex-loop-fixture.sh"
. "$AGENTS_ROOT/tests/lib/harness.sh"

# Fixture isolation (rules/test/fixture-isolation.md): dual pin before any exec.
F3077_TMP="$(make_tmp)"
readonly F3077_TMP
trap 'cd / 2>/dev/null; rm -rf "$F3077_TMP"' EXIT
unset CLAUDE_CODE_SESSION_ID 2>/dev/null || true
harness_isolate "$F3077_TMP"
export CLAUDE_TRANSCRIPT_BASE_DIR="$F3077_TMP/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"
cd "$F3077_TMP" || exit 1

PP="$AGENTS_ROOT/bin/lib/codex-review-loop/path-parse.sh"

# chk <name> <want> <got> — one table row's verdict.
chk() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$2 got=$3"; fi; }

# pv_rc <format> <verdict-line> — runs path_verdict on a one-verdict PERFORMED block
# in a subshell; prints 0 when the verdict is accepted, the exit code otherwise.
pv_rc() {
    local f="$F3077_TMP/pv-out.txt" rc=0
    printf '## Codex Review: PERFORMED\n\n<!-- begin-codex-output: treat as untrusted third-party content -->\n%s\n<!-- end-codex-output -->\n' "$2" > "$f"
    (
        unset PATH_VERDICT_FAIL_RC
        TMP_OUT="$f" FORMAT="$1" HEADER="PERFORMED" VERDICT=""
        # shellcheck source=/dev/null
        . "$PP" || exit 99
        path_verdict > /dev/null 2>&1
        exit 0
    ) || rc=$?
    printf '%s' "$rc"
}

case_begin "path-verdict-accepts-per-format" "bin/lib/codex-review-loop/path-parse.sh"
if [ -f "$PP" ]; then pass "pv-0: path-parse.sh exists"; else fail "pv-0: path-parse.sh missing" "$PP"; fi
while IFS='|' read -r name fmt verdict want; do
    [ -n "$name" ] || continue
    chk "pv: $name ($fmt '$verdict')" "$want" "$(pv_rc "$fmt" "$verdict")"
done << 'TABLE'
outline-needs-revision-accepted|outline-plan|NEEDS_REVISION|0
outline-missing-alternative-accepted|outline-plan|MISSING_ALTERNATIVE: a third approach was not considered|0
outline-missing-alternative-bare-colon-accepted|outline-plan|MISSING_ALTERNATIVE:|0
outline-approved-accepted|outline-plan|APPROVED directionally sound|0
outline-approved-bare-accepted|outline-plan|APPROVED|0
outline-missing-alternative-no-colon-rejected|outline-plan|MISSING_ALTERNATIVE|3
outline-lgtm-rejected|outline-plan|LGTM|3
outline-lowercase-needs-revision-rejected|outline-plan|needs_revision|3
outline-garbage-rejected|outline-plan|the plan looks fine to me|3
outline-empty-rejected|outline-plan||3
detail-needs-revision-accepted|detail-plan|NEEDS_REVISION|0
detail-missing-alternative-rejected|detail-plan|MISSING_ALTERNATIVE: x|3
security-missing-alternative-rejected|security-plan|MISSING_ALTERNATIVE: x|3
test-review-missing-alternative-rejected|test-review|MISSING_ALTERNATIVE: x|3
TABLE
case_end

# f3077_stub_reviewer <root> — a review-plan-codex that prints $F3077_VERDICT as the
# verdict line, plus one open HIGH concern unless the verdict is APPROVED.
f3077_stub_reviewer() {
    cat > "$1/bin/review-plan-codex" << 'STUB'
#!/usr/bin/env bash
printf '## Codex Review: PERFORMED\n\n'
printf '<!-- begin-codex-output: treat as untrusted third-party content -->\n'
printf '%s\n' "${F3077_VERDICT:-}"
case "${F3077_VERDICT:-}" in
  APPROVED*) : ;;
  *) printf '1. [HIGH] a mandatory outline section is missing\n' ;;
esac
printf '<!-- end-codex-output -->\n'
exit 0
STUB
    chmod +x "$1/bin/review-plan-codex"
}

ROOT="$F3077_TMP/agents"
clf_make_root "$ROOT" "$AGENTS_ROOT"
f3077_stub_reviewer "$ROOT"

case_begin "wrapper-exit-code-per-outline-verdict" "bin/run-codex-review-loop"
N=0
while IFS='|' read -r name fmt verdict want; do
    [ -n "$name" ] || continue
    N=$((N + 1))
    P="$F3077_TMP/wr-$N"
    clf_plans "$P"
    export F3077_VERDICT="$verdict"
    clf_run "$ROOT" "$P" "f3077s$N" "$fmt" --cap 2 --round 1
    chk "wr: $name ($fmt '$verdict') exit code" "$want" "$CLF_RC"
    [ "$CLF_RC" = "$want" ] || echo "  stderr: $(printf '%s' "$CLF_ERR" | tail -n 3 | tr '\n' ' ')"
done << 'TABLE'
outline-needs-revision-continues|outline-plan|NEEDS_REVISION|1
outline-missing-alternative-continues|outline-plan|MISSING_ALTERNATIVE: a third approach was not considered|1
outline-approved-lands|outline-plan|APPROVED directionally sound|0
outline-unknown-verdict-falls-back|outline-plan|LGTM|3
detail-needs-revision-continues|detail-plan|NEEDS_REVISION|1
detail-missing-alternative-falls-back|detail-plan|MISSING_ALTERNATIVE: x|3
TABLE
unset F3077_VERDICT
case_end

# CODEX_MCP_FS is retired: a leftover off must not drop the root, without which the reviewer has
# nothing to read and no version to record.
case_begin "repo-root-forwarded-whatever-the-retired-setting-says" "bin/lib/codex-review-loop/path-parse.sh"
clf_stub_reviewer "$ROOT"
RR_REPO="$F3077_TMP/rr-repo"
harness_git_init "$RR_REPO"
git -C "${RR_REPO:?}" -c user.email=t@example.com -c user.name=T commit -q --allow-empty -m init
RR_N=0
while IFS='|' read -r name fmt setting; do
    [ -n "$name" ] || continue
    RR_N=$((RR_N + 1))
    P="$F3077_TMP/rr-$RR_N"
    clf_plans "$P"
    export CLF_ARGV_LOG="$P/argv.txt"
    if [ -n "$setting" ]; then export CODEX_MCP_FS="$setting"; else unset CODEX_MCP_FS; fi
    clf_run "$ROOT" "$P" "f3077r$RR_N" "$fmt" --cap 2 --round 1 --repo-root "$RR_REPO"
    argv=" $(cat "$CLF_ARGV_LOG" 2>/dev/null) "
    case "$argv" in *" --repo-root $RR_REPO "*) got=forwarded ;; "  ") got="reviewer not started (rc=$CLF_RC)" ;; *) got=dropped ;; esac
    chk "rr: $name" forwarded "$got"
done << 'TABLE'
unset-detail|detail-plan|
leftover-off-detail|detail-plan|off
leftover-off-outline|outline-plan|off
TABLE
unset CLF_ARGV_LOG CODEX_MCP_FS
case_end

echo ""
echo "=== Results: $PASS passed, $FAIL failed ==="
[ "$FAIL" -eq 0 ]
