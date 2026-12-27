#!/usr/bin/env bash
# tests/bin/codex-reviewer-outcome.sh — codex runs that never count as a review (#2929 Steps 22-25); codex-reviewer-outcome-usable.sh owns those that do.
# Tests: bin/lib/codex-reviewer.sh
# Tags: scope:common, codex, review, mcp, TL2
#
# TL3 gap (what this test does NOT catch):
# - a real codex whose failed MCP call is written differently from the measured stderr
# - a real MCP server that dies or refuses a file (TL3-codex-reviewer-mcp-fs.sh owns both)
# Closest-to-action mitigation: none — no bin/check-verification-gate.sh category covers codex; TL3-codex-reviewer-mcp-fs.sh runs a real one.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
CXF_TMP="$(make_tmp)"
readonly CXF_TMP
trap 'cd / 2>/dev/null; rm -rf "$CXF_TMP"' EXIT
harness_isolate "$CXF_TMP/iso"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_isolate
# shellcheck source=tests/lib/codex-reviewer-fixture/callers.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/callers.sh"
cd "$CXF_REPO" || exit 1

# ck_invalid <name> <who> <reason-prefix> [reviews started] — FAILED with its reason, no PERFORMED, no reply body.
# A code review runs per file group, so its reason names the group; a plan review has no group.
ck_invalid() {
    local group=""
    [ "$2" != code ] || group="group 1/1: "
    ck_has "$1 ($2): $group$3" "## Codex Review: FAILED — $group$3" "$CXF_OUT"
    ck_lacks "$1 ($2): it is not PERFORMED" "PERFORMED" "$CXF_OUT"
    ck_lacks "$1 ($2): the reply is not shown" "$(cxf_approval "$2")" "$CXF_OUT"
    ck "$1 ($2): the reviews codex ran" "${4:-1}" "$(cxf_calls "$CXF_LOG_DIR")"
}

case_begin "an-unusable-run-is-failed-for-plan-and-code" "bin/lib/codex-reviewer.sh"
# name | CXF_MCP | CXF_STDERR | CXF_READ_LOG | callers | reason
while IFS='|' read -r name mcp shape record callers reason; do
    for who in $callers; do
        cxf_reset "$CXF_LOG_DIR"
        export CXF_MCP="$mcp" CXF_STDERR="$shape" CXF_READ_LOG="$record"
        cxf_run "$who" "$CXF_REPO"
        ck_invalid "$name" "$who" "$reason"
    done
done <<'ROWS'
approval refused|approval|measured||plan code|MCP-READ-FAILED: 1
transport closed|closed|measured||plan code|MCP-READ-FAILED: 1
server error -32603|internal|measured||plan|MCP-READ-FAILED: 1
timeout|timeout|measured||plan|MCP-READ-FAILED: 1
two failures|closed internal|measured||plan|MCP-READ-FAILED: 2
failed then completed|closed ok|measured||plan code|MCP-READ-FAILED: 1
a refusal beside a failure|refused closed|measured||plan|MCP-READ-FAILED: 1
empty stderr||empty||plan code|MCP-OUTCOME-UNKNOWN:
stderr without the header|ok|no-header||plan|MCP-OUTCOME-UNKNOWN:
the read record is gone|ok|measured|removed|plan code|MCP-OUTCOME-UNKNOWN:
the read record cannot be read|ok|measured|directory|plan|MCP-OUTCOME-UNKNOWN:
a -32001 that is not recorded|unrecorded|measured||plan code|MCP-OUTCOME-UNKNOWN:
ROWS
case_end

case_begin "without-a-model-no-review-starts" "bin/lib/codex-reviewer.sh"
printf '{"models":[{"slug":"gpt-9-sol-mini","visibility":"list","supported_reasoning_levels":[{"effort":"high"}]}]}\n' > "$CXF_TMP/variants.json"
cxf_short_model_timeout "$CXF_BIN"
while IFS='|' read -r name models callers; do
    for who in $callers; do
        cxf_reset "$CXF_LOG_DIR"
        case "$models" in *.json) export CXF_MODELS="$CXF_TMP/$models" ;; *) export CXF_MODELS="$models" ;; esac
        cxf_run "$who" "$CXF_REPO"
        ck_invalid "$name" "$who" "MODEL-UNRESOLVED: " 0
        ck "$name ($who): the list was asked for once" 1 "$(cxf_model_calls "$CXF_LOG_DIR")"
    done
done <<'ROWS'
the list fails|fail|plan code
the list never answers|hang|plan
only variants are listed|variants.json|plan
ROWS
rm -f "$CXF_BIN/timeout"
case_end

case_begin "an-empty-reply-is-failed" "bin/lib/codex-reviewer.sh"
for who in plan code; do
    cxf_reset "$CXF_LOG_DIR"
    export CXF_REPLY=""
    cxf_run "$who" "$CXF_REPO"
    ck_invalid "empty reply" "$who" "empty reviewer output"
done
case_end

case_begin "the-logs-of-an-unusable-review-name-its-kind" "bin/lib/codex-reviewer.sh"
# name | CXF_MCP | CXF_STDERR | CXF_REPLY | round-log verdict (a shell pattern)
n=0
while IFS='|' read -r name mcp shape reply want; do
    n=$((n + 1))
    cxf_reset "$CXF_LOG_DIR"
    export CXF_MCP="$mcp" CXF_STDERR="$shape" CXF_REPLY="$reply"
    LOG_HOME="$CXF_TMP/log-home-$n" ROUND_DIR="$CXF_TMP/round-log-$n"
    mkdir -p "$LOG_HOME"
    ( export PATH="$CXF_BIN:$PATH" HOME="$LOG_HOME"
      unset CLAUDE_CODE_SESSION_ID
      run_with_timeout 60 bash "$AGENTS_ROOT/bin/review-plan-codex" --input "$CXF_PLAN" --format detail-plan \
        --session-id cxflog --log-dir "$ROUND_DIR" ) > "$CXF_TMP/log.out" 2> "$CXF_TMP/log.err" < /dev/null
    ROUND_ROWS="$(cat "$ROUND_DIR/cxflog-plan.jsonl" 2>/dev/null)"
    VERDICT="$(printf '%s' "$ROUND_ROWS" | node -e 'const l = require("fs").readFileSync(0, "utf8").trim().split("\n").filter(Boolean); console.log(l.length === 1 ? JSON.parse(l[0]).verdict : "(rows: " + l.length + ")")')"
    # shellcheck disable=SC2254
    case "$VERDICT" in $want) pass "$name: the round log verdict is the kind" ;; *) fail "$name: the round log verdict is the kind" "want=$want got=$VERDICT" ;; esac
    LOGGED="$(cat "$LOG_HOME"/.claude/projects/codex-review/*.jsonl 2>/dev/null)"
    ck_has "$name: the codex-review log records a failure" '"status":"failed"' "$LOGGED"
    ck_lacks "$name: the codex-review log holds no reason text" "Transport closed" "$LOGGED"
    ck_lacks "$name: the round log holds no reason text" "Transport closed" "$ROUND_ROWS"
done <<'ROWS'
closed server|closed|measured|APPROVED|FAILED-mcp-read
empty stderr|closed|empty|APPROVED|FAILED-*
empty answer|ok|measured||FAILED-*
ROWS
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
