#!/usr/bin/env bash
# Tests: bin/review-code-codex, bin/lib/review-groups/manifest.js, bin/review-plan-codex, bin/lib/review-plan-codex/inputs.sh, bin/lib/review-plan-codex/plan-input.sh, bin/lib/review-plan-codex/grouped-run.sh, bin/lib/review-groups/run.sh, bin/supervisor-findings-codex, hooks/lib/supervisor-codex-input/cli.js
# Tags: TL2, scope:issue-specific, issue-3109, codex, review, usage-limit, supervisor, test-lang-exception:e2e, pwsh-not-required
# #3109: while a usage limit holds, a wrong input still gets its own diagnosis, and a right one stops before any
# work on its size or its prompt.
# TL3 gap (what this test does NOT catch):
# - a real usage-limit error of codex; it cannot be reproduced on demand
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
CXF_TMP="$(make_tmp)"; readonly CXF_TMP
LOCKED="$CXF_TMP/locked.md"
trap 'cd / 2>/dev/null; cxf_make_readable "$LOCKED"; rm -rf "$CXF_TMP"' EXIT
harness_isolate "$CXF_TMP/iso"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_isolate
# shellcheck source=tests/lib/codex-reviewer-fixture/callers.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/callers.sh"
# shellcheck source=tests/bin/review-groups-run/_lib.sh
. "$AGENTS_ROOT/tests/bin/review-groups-run/_lib.sh"
cd "$CXF_REPO" || exit 1
# shellcheck source=tests/lib/codex-reviewer-fixture/loop.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/loop.sh"

RECORD="$WORKFLOW_STATE_DIR/codex-usage-limit"
LIMITED="USAGE-LIMIT: codex has reached its usage limit; reviews return to codex automatically after "
printf '{"class":"usage-limit","resetAt":"2099-12-10T00:00:00.000Z"}' > "$RECORD"

printf 'the design\n' > "$LOCKED"
printf '{"name":"outline"}' > "$CXF_TMP/bad-list.json"
printf '# Coverage\n\nthe reviewed change\n' > "$CXF_TMP/context.md"
rgt_repo change a.sh:20
printf '[{"path":"a.sh","base":"-","blob":"%s"}]' "$(git -C "${CXF_REPO:?}" rev-parse HEAD:a.sh)" > "$CXF_TMP/targets.json"
WORK_REPO="$CXF_REPO"

# tests_review <targets> [args] — one grouped test review; sets CXF_OUT.
tests_review() {
    local targets="$1"
    shift
    cxf_run plan "$WORK_REPO" --format test-review --repo-root "$WORK_REPO" --targets "$targets" --context "$CXF_TMP/context.md" "$@"
}

case_begin "code-review-stops-before-the-line-limit" "bin/review-code-codex"
export CODEX_REVIEW_MAX_DIFF_LINES=5
rgt_code
unset CODEX_REVIEW_MAX_DIFF_LINES
ck_has "the review fails with the usage limit" "## Codex Review: FAILED — $LIMITED" "$CXF_OUT"
ck_lacks "no file is called too long" "oversize" "$CXF_OUT"
ck_lacks "no coverage is called cut" "TRUNCATED" "$CXF_OUT"
case_end

case_begin "code-review-without-a-codex-run-ignores-the-limit" "bin/review-code-codex"
rgt_repo empty
rgt_code
ck_has "an empty diff is skipped as before" "## Codex Review: SKIPPED — empty diff" "$CXF_OUT"
CXF_REPO="$WORK_REPO"
mkdir -p "$CXF_TMP/inputs"
rgt_code --group-inputs-out "$CXF_TMP/inputs"
ck_has "the inputs of the fallback review are written" "## Codex Review: INPUT-WRITTEN" "$CXF_OUT"
if [ -s "$CXF_TMP/inputs/manifest.json" ]; then pass "their manifest is there"; else fail "their manifest is there"; fi
case_end

case_begin "code-review-names-a-malformed-plan-file-list" "bin/lib/review-groups/manifest.js"
rgt_code --plan-files "$CXF_TMP/bad-list.json"
ck_has "code review" "## Codex Review: FAILED — not a list of plan files: " "$CXF_OUT"
tests_review "$CXF_TMP/targets.json" --plan-files "$CXF_TMP/bad-list.json"
ck_has "grouped test review" "## Codex Review: FAILED — not a list of plan files: " "$CXF_OUT"
case_end

case_begin "an-unreadable-context-is-named" "bin/lib/review-plan-codex/inputs.sh"
if cxf_make_unreadable "$LOCKED"; then
    rgt_code --context "$LOCKED"
    ck_has "code review" "## Codex Review: FAILED — unreadable --context input: " "$CXF_OUT"
    cxf_run plan "$WORK_REPO" --context "$LOCKED"
    ck_has "plan review" "## Codex Review: FAILED — unreadable --context input: " "$CXF_OUT"
else
    skip "the file can still be read by this user"
fi
cxf_make_readable "$LOCKED"
case_end

case_begin "plan-review-stops-before-the-line-limit" "bin/lib/review-plan-codex/plan-input.sh"
export CODEX_REVIEW_MAX_PLAN_LINES=2
cxf_run plan "$WORK_REPO"
unset CODEX_REVIEW_MAX_PLAN_LINES
ck_has "the review fails with the usage limit" "## Codex Review: FAILED — $LIMITED" "$CXF_OUT"
ck_lacks "the plan is not called too long" "OVER-LIMIT" "$CXF_OUT"
case_end

case_begin "grouped-test-review-names-malformed-targets" "bin/lib/review-plan-codex/grouped-run.sh"
tests_review "$CXF_TMP/bad-list.json"
ck_has "the targets are named" "not a list of targets: " "$CXF_OUT"
ck_lacks "the usage limit is not the reason" "USAGE-LIMIT" "$CXF_OUT"
case_end

case_begin "grouped-test-review-stops-before-the-line-limit" "bin/lib/review-plan-codex/grouped-run.sh"
export CODEX_REVIEW_MAX_DIFF_LINES=5
tests_review "$CXF_TMP/targets.json"
unset CODEX_REVIEW_MAX_DIFF_LINES
ck_has "the review fails with the usage limit" "FAILED — $LIMITED" "$CXF_OUT"
ck_lacks "no file is called too long" "oversize" "$CXF_OUT$CXF_ERR"
ck_lacks "no coverage is called cut" "TRUNCATED" "$CXF_OUT"
case_end

case_begin "the-plan-loop-falls-back-as-on-any-failure" "bin/review-plan-codex"
cxf_reset "$CXF_LOG_DIR"
cxf_loop detail-plan limited
ck "the fallback exit code" 3 "$L_RC"
ck "codex is not called" "0 0" "$(cxf_calls "$CXF_LOG_DIR") $(cxf_model_calls "$CXF_LOG_DIR")"
ck_has "the output has the limit" "$LIMITED" "$L_OUT$L_ERR"
case_end

# A `node` in front of the real one, which records its arguments.
NODE_LOG="$CXF_TMP/node.log"
REAL_NODE="$(command -v node)"
mkdir -p "$CXF_TMP/node-bin"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> %q\nexec %q "$@"\n' "$NODE_LOG" "$REAL_NODE" > "$CXF_TMP/node-bin/node"
chmod +x "$CXF_TMP/node-bin/node"
printf '%s\n' '{"type":"user","origin":{"kind":"human"},"message":{"role":"user","content":"x"},"uuid":"u1","timestamp":"2026-01-01T00:00:00Z"}' > "$CXF_TMP/transcripts/t.jsonl"

# supervise [args] — one alert-mode run; sets SUP and leaves the node calls in NODE_LOG.
supervise() {
    : > "$NODE_LOG"
    SUP="$(cd "$WORK_REPO" && export PATH="$CXF_TMP/node-bin:$CXF_BIN:$PATH" HOME="$CXF_TMP/home" NO_LOG=true && run_with_timeout 60 bash "$AGENTS_ROOT/bin/supervisor-findings-codex" --mode alert --sid "$CXF_SID" --wsid UNAVAILABLE "$@" 2>/dev/null)"
}
# assemblies <with|without> — how often the input tool ran with or without --check-only.
assemblies() {
    if [ "$1" = with ]; then grep 'supervisor-codex-input' "$NODE_LOG" | grep -c -- '--check-only'
    else grep 'supervisor-codex-input' "$NODE_LOG" | grep -vc -- '--check-only'; fi
}

case_begin "the-supervisor-names-a-wrong-transcript" "hooks/lib/supervisor-codex-input/cli.js"
supervise
ck_has "no --transcript" $'STATUS: FAILED\nreason: input assembly failed: supervisor-codex-input: --transcript is required' "$SUP"
supervise --transcript "$(np "$CXF_TMP/absent.jsonl")"
ck_has "no such file" $'STATUS: FAILED\nreason: input assembly failed: supervisor-codex-input: transcript not found: ' "$SUP"
supervise --transcript "$(np "$CXF_TMP/transcripts")"
ck_has "a directory" $'STATUS: FAILED\nreason: input assembly failed: ' "$SUP"
case_end

case_begin "the-supervisor-stops-before-the-input-is-assembled" "bin/supervisor-findings-codex"
supervise --transcript "$(np "$CXF_TMP/transcripts/t.jsonl")"
ck_has "the run fails with the usage limit" $'STATUS: FAILED\nreason: '"$LIMITED" "$SUP"
ck "the input is checked once" 1 "$(assemblies with)"
ck "the input is not assembled" 0 "$(assemblies without)"
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
