#!/usr/bin/env bash
# Tests: bin/review-plan-codex, bin/lib/codex-review-loop/baseline-pass.sh, bin/lib/review-groups/run.sh, bin/lib/review-plan-codex/grouped-run.sh, bin/build-codex-context
# Tags: TL2, scope:common, review-groups, codex-reviewer, codex-review-loop, test-review, delta-review, index-blob, cc-fallback, pwsh-not-required, test-lang-exception:e2e
#
# A test review past the line limit is split into groups (#3337), in a full round and in a delta round: the diffs
# reach the reviewer only through the file server, from the index version; the fallback gets one input per group with them (#3373).
# The real assemble, loop and review-plan-codex run from a throwaway checkout; only the codex CLI is the shared fake.
# TL3 gap (what this test does NOT catch):
# - a real codex reading the diffs of its group
# Closest-to-action mitigation: none — no bin/check-verification-gate.sh category covers codex; TL3-review-groups-codex.sh runs a real one.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# The fixture pinned both under $FX_TMP; re-export at top level so the isolation gate sees the pin.
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/codex-reviewer-fixture.sh"
# shellcheck source=tests/bin/review-groups-run/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/review-groups-run/_lib.sh"
# shellcheck source=tests/bin/review-groups-test-review/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/review-groups-test-review/_lib.sh"

blob() { git -C "${REPO:?}" rev-parse ":$1"; }
tr_ref() { git -C "${REPO:?}" rev-parse -q --verify "refs/agents-review/$SID/test-review:$1" 2>/dev/null; }
# grouped <label> <group count> <file count> — every group ran, and no prompt carries a diff or a plan body.
grouped() {
    local g text
    assert_eq "$1: codex runs once per group" "$2" "$(cxf_calls "$CXF_LOG_DIR")"
    assert_contains "$1: the scope line counts groups and files" "GROUPED — $2 groups, $3/$3 files" "$L_OUT"
    assert_eq "$1: one status heading" "1" "$(rgt_headings "$L_OUT")"
    for ((g = 1; g <= $2; g++)); do
        text="$(rgt_prompt "$g")"
        assert_contains "$1, group $g: the prompt names tests/a.sh" "tests/a.sh" "$text"
        assert_contains "$1, group $g: the prompt names tests/b.sh" "tests/b.sh" "$text"
        assert_contains "$1, group $g: the prompt has the intent" "$INTENT_TEXT" "$text"
        assert_contains "$1, group $g: the prompt names the plan tool" "read_plan_file" "$text"
        assert_not_contains "$1, group $g: no diff line of a test" "a.sh line" "$text"
        assert_not_contains "$1, group $g: no diff line of the other test" "b.sh line" "$text"
        assert_not_contains "$1, group $g: no outline body" "$PLAN_TEXT" "$text"
    done
}

tr_seed rg-tr
git -C "${REPO:?}" rm -q tests/t.sh
mkdir -p "$REPO/tests"  # git rm took the empty directory too
rgt_file "$REPO/tests/a.sh" 24
rgt_file "$REPO/tests/b.sh" 24
git -C "${REPO:?}" add tests/a.sh tests/b.sh
A_ONE="$(blob tests/a.sh)"

case_begin "a-full-round-is-split-and-reads-the-index-version" "bin/review-plan-codex"
cxf_reset "$CXF_LOG_DIR"
export CXF_MCP="diff-real" CXF_SEEN="$CXF_LOG_DIR/seen" CXF_REPLY_1=$'NEEDS_REVISION\n1. [HIGH] '"$FINDING"
trin
printf 'only in the worktree\n' >> "$REPO/tests/a.sh"  # after the assemble, which refuses an unstaged test
trloop
assert_eq "the finding of one group makes the round NON_APPROVED" "1" "$L_RC"
grouped "full" 2 2
assert_contains "the finding is in the merged answer" "$FINDING" "$L_OUT"
assert_contains "the reviewer reads the staged test" "a.sh line 24" "$(rgt_seen)"
assert_contains "the reviewer reads the test of the other group" "b.sh line 24" "$(rgt_seen)"
assert_not_contains "a line that is not staged is not shown" "only in the worktree" "$(rgt_seen)"
assert_eq "the recorded version is the staged one" "$A_ONE" "$(tr_ref tests/a.sh)"
case_end

case_begin "a-delta-round-and-its-fallback-input-are-split" "bin/lib/codex-review-loop/baseline-pass.sh"
for name in a b; do
    rgt_file "$REPO/tests/$name.sh" 24
    for ((n = 1; n <= 20; n++)); do printf '%s.sh line new-%s\n' "$name" "$n" >> "$REPO/tests/$name.sh"; done
done
git -C "${REPO:?}" add tests/a.sh tests/b.sh
A_TWO="$(blob tests/a.sh)"
trin
trloop --fallback-brief
FB_TEXT="" FB_GROUPS=0
while IFS= read -r f; do
    [ -n "$f" ] || continue
    FB_GROUPS=$((FB_GROUPS + 1))
    FB_TEXT+="$(cat "$f" 2>/dev/null)"$'\n'
done <<< "$(fbs_values "$L_OUT" FALLBACK_INPUT)"
assert_eq "the fallback gets one input per group" "2" "$FB_GROUPS"
assert_contains "the fallback input has the diff of the first test" "+a.sh line new-20" "$FB_TEXT"
assert_contains "the fallback input has the diff of the second test" "+b.sh line new-20" "$FB_TEXT"
assert_not_contains "the fallback input leaves out lines far from the change" "a.sh line 3" "${FB_TEXT:-a.sh line 3}"
cxf_reset "$CXF_LOG_DIR"
export CXF_MCP="diff-real" CXF_SEEN="$CXF_LOG_DIR/seen"
trloop
assert_eq "both groups approve" "0" "$L_RC"
grouped "delta" 2 2
for g in 1 2; do assert_contains "delta, group $g: the prompt has the earlier finding" "$FINDING" "$(rgt_prompt "$g")"; done
assert_contains "the reviewer reads the new lines" "+a.sh line new-20" "$(rgt_seen)"
assert_not_contains "the reviewer reads a diff, not the whole test" "a.sh line 3" "$(rgt_seen)"
assert_eq "the recorded version moves to the staged one" "$A_TWO" "$(tr_ref tests/a.sh)"
case_end

case_begin "a-review-without-a-repo-has-the-plan-in-the-prompt" "bin/build-codex-context"
tr_seed rg-tr3
printf '# Test review input\n\ntests/a.sh\n' > "$P/$SID-tr.md"
cxf_reset "$CXF_LOG_DIR"
L_RC=0
( cd "${REPO:?}" && AGENTS_MAIN_ROOT="$ROOT" bash "$ROOT/bin/run-codex-review-loop" --format test-review --session-id "$SID" \
    --plans-dir "$P" --accepted-tradeoffs "$P/tradeoffs.md" --draft-file "$P/$SID-tr.md" --cap 3 ) >/dev/null 2>"$FX_TMP/trloop.err" || L_RC=$?
assert_eq "the round is approved" "0" "$L_RC"
assert_contains "the prompt has the outline body" "$PLAN_TEXT" "$(rgt_prompt 1)"
assert_not_contains "the prompt names no plan tool" "read_plan_file" "$(rgt_prompt 1)"
case_end

case_begin "only-the-listed-plan-files-are-offered" "bin/lib/review-plan-codex/grouped-run.sh"
CTX="$FX_TMP/context.md"
TARGETS_FILE="$FX_TMP/targets.json"
printf '%s\n' "$INTENT_TEXT" > "$CTX"
printf '[{"name":"outline","path":"%s"}]\n' "$(np "$P/$SID-outline.md")" > "$CTX.plan-files.json"
printf '[{"path":"tests/a.sh","base":"-","blob":"%s"}]\n' "$(blob tests/a.sh)" > "$TARGETS_FILE"
while IFS='|' read -r label flag want; do
    cxf_reset "$CXF_LOG_DIR"
    export CXF_SEEN="$CXF_LOG_DIR/seen"
    if [ "$flag" = yes ]; then set -- --plan-files "$CTX.plan-files.json"; else set --; fi
    ( cd "${REPO:?}" && bash "$ROOT/bin/review-plan-codex" --input "$P/$SID-tr.md" --format test-review --repo-root "$REPO" \
        --targets "$TARGETS_FILE" --context "$CTX" --no-log "$@" ) > "$FX_TMP/rpc.out" 2>"$FX_TMP/rpc.err"
    assert_contains "$label: the review is performed" "## Codex Review: PERFORMED" "$(cat "$FX_TMP/rpc.out")"
    assert_eq "$label: the plan files of the manifest" "$want" \
        "$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).plan_files.length)' "$(np "$CXF_LOG_DIR/seen.manifest")")"
done <<'TABLE'
the list is passed|yes|1
the list only lies next to the context|no|0
TABLE
case_end

finish
