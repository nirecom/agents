#!/usr/bin/env bash
# Tests: bin/lib/codex-reviewer.sh, bin/lib/codex-core.sh, bin/github-issues/review-survey-verdict-codex.sh, bin/request-off-clearance, bin/lib/codex-launch.sh
# Tags: TL2, scope:issue-specific, issue-3109, codex, review, usage-limit, launch, pwsh-not-required
# #3109: a usage limit met at one launch point of codex holds at all of them, until it is over.
# TL3 gap (what this test does NOT catch):
# - a real usage-limit error of codex; it cannot be reproduced on demand
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
CXF_TMP="$(make_tmp)"; readonly CXF_TMP
trap 'cd / 2>/dev/null; rm -rf "$CXF_TMP"' EXIT
harness_isolate "$CXF_TMP/iso"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_isolate
# shellcheck source=tests/lib/codex-reviewer-fixture/callers.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/callers.sh"
# shellcheck source=tests/bin/review-groups-run/_lib.sh
. "$AGENTS_ROOT/tests/bin/review-groups-run/_lib.sh"

RECORD="$WORKFLOW_STATE_DIR/codex-usage-limit"
export RECORD
LIMIT="You've hit your usage limit. Upgrade to Pro or try again at Dec 10th, 2099 6:21 PM."
NO_CREDIT="Your workspace is out of credits. Ask your workspace owner to refill in order to continue."
WITH_TIME="USAGE-LIMIT: codex has reached its usage limit; reviews return to codex automatically after "
NO_TIME="USAGE-LIMIT: codex has reached its usage limit or is out of credits; the recovery time is unknown, and the next review tries codex again"

rgt_repo base a.sh:5
printf '[{"path":"a.sh","base":"-","blob":"%s"}]' "$(git -C "${CXF_REPO:?}" rev-parse HEAD:a.sh)" > "$CXF_TMP/targets.json"
printf '# Coverage\n\nthe reviewed change\n' > "$CXF_TMP/context.md"
printf '%s' '{"schema_version":3,"proposal":{"title":"T","background":"B","changes":"C"},"verdict":"none","same_fix":false,"target":null,"children":[],"related":[],"reason":"r","relations_mode":"batched","relation_errors":[],"candidates":[]}' > "$CXF_TMP/survey.json"
: > "$CXF_TMP/no-approval"
cat > "$CXF_TMP/core.sh" <<'RUN'
NO_LOG=true
. "$1/bin/lib/codex-core.sh"
codex_core_init "Core Review"
codex_core_run "review this"
RUN
# A fake codex during whose `debug models` or `exec` call another session records a limit.
mkdir -p "$CXF_TMP/late-debug" "$CXF_TMP/late-exec"
cat > "$CXF_TMP/late-debug/codex" <<'LATE'
#!/usr/bin/env bash
here="$(cd "$(dirname "$0")" && pwd)"
if [ "$1" = "${here##*late-}" ]; then printf '{"class":"usage-limit","resetAt":"2099-12-10T00:00:00.000Z"}' > "$RECORD"; fi
exec "$here/../codex-bin/codex" "$@"
LATE
cp "$CXF_TMP/late-debug/codex" "$CXF_TMP/late-exec/codex"
chmod +x "$CXF_TMP/late-debug/codex" "$CXF_TMP/late-exec/codex"
# A `node` in front of the real one, which records its arguments.
NODE_LOG="$CXF_TMP/node.log"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> %q\nexec %q "$@"\n' "$NODE_LOG" "$(command -v node)" > "$CXF_TMP/late-exec/node"
chmod +x "$CXF_TMP/late-exec/node"

# launch <code|plan|tests|confirm|core|verdict|clearance> — one launch point; sets OUT to all it prints.
# VIA, when set, goes in front of the command of tests, core, verdict and clearance.
launch() {
    local cmd=()
    case "$1" in
        code|plan|confirm) cxf_run "$1" "$CXF_REPO"; OUT="$CXF_OUT"$'\n'"$CXF_ERR"; return ;;
        tests) cmd=(bash "$AGENTS_ROOT/bin/review-plan-codex" --input "$CXF_PLAN" --format test-review --repo-root "$CXF_REPO" --targets "$CXF_TMP/targets.json" --context "$CXF_TMP/context.md" --no-log) ;;
        core) cmd=(bash "$CXF_TMP/core.sh" "$AGENTS_ROOT") ;;
        verdict) cmd=(bash "$AGENTS_ROOT/bin/github-issues/review-survey-verdict-codex.sh" --artifact "$CXF_TMP/survey.json" --out "$CXF_TMP/final.json" --no-log) ;;
        clearance) cmd=(env CLAUDE_CODE_SESSION_ID="$CXF_SID" OFFCLR_APPROVAL_INPUT="$CXF_TMP/no-approval" bash "$AGENTS_ROOT/bin/request-off-clearance" --target worktree --category workflow-bug --detail "a hook blocks the step") ;;
    esac
    OUT="$(cd "$CXF_REPO" && export PATH="$CXF_BIN:$PATH" HOME="$CXF_TMP/home" && run_with_timeout 60 ${VIA[@]+"${VIA[@]}"} "${cmd[@]}" 2>&1 < /dev/null)"
}
fresh() { cxf_reset "$CXF_LOG_DIR"; rm -f "$RECORD"; }
seed_limit() { printf '{"class":"usage-limit","resetAt":"%s"}' "$1" > "$RECORD"; }
calls() { cxf_calls "$CXF_LOG_DIR"; }
recorded() { if [ -e "$RECORD" ]; then printf yes; else printf no; fi; }

# holds <launch point> — a record in force: nothing of codex runs, and the reader is told why.
holds() {
    fresh
    seed_limit 2099-12-10T00:00:00.000Z
    launch "$1"
    ck "$1: codex is not called, not even for the model list" "0 0" "$(calls) $(cxf_model_calls "$CXF_LOG_DIR")"
    ck_has "$1: the output has the limit and its time" "$WITH_TIME" "$OUT"
}
# over <launch point> — a record whose time has passed changes nothing.
over() {
    fresh
    seed_limit 2020-01-01T00:00:00.000Z
    launch "$1"
    ck "$1: codex is called once the limit is over" 1 "$(calls)"
}

case_begin "a-record-in-force-stops-the-reviewer-launches" "bin/lib/codex-reviewer.sh"
for who in code plan tests confirm; do holds "$who"; done
case_end

case_begin "a-record-in-force-stops-the-core-launch" "bin/lib/codex-core.sh"
holds core
case_end

case_begin "a-record-in-force-stops-the-verdict-review" "bin/github-issues/review-survey-verdict-codex.sh"
holds verdict
case_end

case_begin "a-record-in-force-stops-the-examiner" "bin/request-off-clearance"
holds clearance
case_end

case_begin "a-record-that-is-over-stops-no-reviewer-launch" "bin/lib/codex-reviewer.sh"
for who in code plan tests confirm; do over "$who"; done
case_end

case_begin "a-record-that-is-over-stops-no-other-launch" "bin/lib/codex-launch.sh"
for who in core verdict clearance; do over "$who"; done
case_end

case_begin "a-limit-met-by-the-reviewer-holds-elsewhere" "bin/lib/codex-reviewer.sh"
fresh
export CXF_RC=1 CXF_ERROR="$LIMIT"
launch plan
ck "plan: codex was tried" 1 "$(calls)"
ck_has "plan: the failure is the usage limit" "FAILED — $WITH_TIME" "$OUT"
launch core
ck "core: the next launch does not try codex" 1 "$(calls)"
case_end

case_begin "a-limit-met-by-the-core-holds-elsewhere" "bin/lib/codex-core.sh"
fresh
export CXF_RC=1 CXF_ERROR="$LIMIT"
launch core
ck "core: codex was tried" 1 "$(calls)"
ck_has "core: the failure is the usage limit" "## Core Review: FAILED — $WITH_TIME" "$OUT"
launch verdict
ck "verdict: the next launch does not try codex" 1 "$(calls)"
case_end

case_begin "the-record-is-shared-in-the-default-state-root" "bin/lib/codex-launch.sh"
fresh
export CXF_RC=1 CXF_ERROR="$LIMIT"
VIA=(env -u WORKFLOW_STATE_DIR USERPROFILE="$(np "$CXF_TMP/home")")
launch core
ck "core: codex was tried" 1 "$(calls)"
if [ -s "$CXF_TMP/home/.workflow-state/codex-usage-limit" ]; then pass "the record is in the state root of the home"; else fail "the record is in the state root of the home" "no such file"; fi
for who in verdict tests; do
    launch "$who"
    ck "$who: the next launch does not try codex" 1 "$(calls)"
    ck_has "$who: the output has the limit" "$WITH_TIME" "$OUT"
done
ck "nothing is written to the pinned state root" no "$(recorded)"
unset VIA
case_end

case_begin "a-limit-without-a-time-does-not-hold" "bin/lib/codex-launch.sh"
for error in "$NO_CREDIT" "You've hit your usage limit. Please try again in 3 hours."; do
    fresh
    export CXF_RC=1 CXF_ERROR="$error"
    launch core
    ck_has "the output says the time is unknown: $error" "$NO_TIME" "$OUT"
    ck "there is no record: $error" no "$(recorded)"
    launch plan
    ck "the next launch tries codex again: $error" 2 "$(calls)"
done
case_end

case_begin "a-record-made-after-the-early-check-stops-the-launch" "bin/lib/codex-reviewer.sh"
fresh
CXF_BIN="$CXF_TMP/late-debug"
launch plan
ck "plan: the model list ran, the review did not" "1 0" "$(cxf_model_calls "$CXF_LOG_DIR") $(calls)"
ck_has "plan: the failure is the usage limit" "FAILED — $WITH_TIME" "$OUT"
CXF_BIN="$CXF_TMP/codex-bin"
case_end

case_begin "a-record-made-during-a-group-stops-the-next-group" "bin/lib/codex-launch.sh"
fresh
CXF_BIN="$CXF_TMP/late-exec"
rgt_repo groups one.txt:20 two.txt:20
export CODEX_REVIEW_MAX_DIFF_LINES=40
launch code
unset CODEX_REVIEW_MAX_DIFF_LINES
ck "only the first of two groups ran" "1 1" "$(calls) $(cxf_model_calls "$CXF_LOG_DIR")"
ck "the prompt of the second group is not built" 1 "$(grep -c 'review-groups/prompt\.js' "$NODE_LOG")"
ck_has "the review fails with the usage limit" "FAILED — group 2/2: $WITH_TIME" "$OUT"
CXF_BIN="$CXF_TMP/codex-bin"
case_end

case_begin "another-failure-keeps-its-text" "bin/lib/codex-core.sh"
for who in core plan code; do
    fresh
    export CXF_RC=7 CXF_ERROR="401 Unauthorized"
    launch "$who"
    ck_has "$who: the exit code and the end of the stderr" "codex exec exit code 7: tokens used 1,300 ERROR: 401 Unauthorized" "$OUT"
    ck_lacks "$who: no class is added" "auth-401" "$OUT"
    ck "$who: there is no record" no "$(recorded)"
done
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
