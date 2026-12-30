#!/usr/bin/env bash
# tests/bin/feat-1761-verdict-replacement.sh
# Tests: bin/github-issues/review-survey-verdict-codex.sh, bin/github-issues/lib/validate-review-verdict.js, bin/lib/last-json-object.js
# Tags: issue-create, verdict, review, codex, replacement, gh-mock, scope:issue-specific, pwsh-not-required, TL2
# TL3 gap: real `codex exec` latency/limits/non-determinism, and /issue-create invoking this at Phase 2.5.
# Mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
set -u

# #2225: a disagreeing review is recorded as `disputed` under review{} in BOTH directions and
# the top level keeps the survey's verdict; every failure folds into "survey verdict + a
# gate-forcing review_result". Last stdout line: review_result: disputed|upheld|invalid|skipped.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
RS="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/review-survey-verdict-codex.sh"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
red()  { fail "$1" "RED-EXPECTED: bin/github-issues/review-survey-verdict-codex.sh not yet created"; }

RS_PRESENT=no; [ -f "$RS" ] && RS_PRESENT=yes

WORK="$(mktemp -d)"; readonly WORK
trap 'rm -rf "$WORK"' EXIT
# A codex usage-limit record in the real state dir would stop the mock from ever being launched.
harness_isolate "$WORK/iso"
MOCKDIR="$WORK/bin"; mkdir -p "$MOCKDIR"

# codex mock: records the prompt it received, then replays $CODEX_MOCK_OUT.
# CODEX_MOCK_SLEEP simulates a hang so the wrapper's timeout can be exercised.
cat > "$MOCKDIR/codex" <<'MOCK'
#!/usr/bin/env bash
cat > "${CODEX_PROMPT_LOG:-/dev/null}"
[ -n "${CODEX_MOCK_SLEEP:-}" ] && sleep "$CODEX_MOCK_SLEEP"
if [ -n "${CODEX_MOCK_OUT:-}" ] && [ -f "$CODEX_MOCK_OUT" ]; then cat "$CODEX_MOCK_OUT"; fi
exit "${CODEX_MOCK_RC:-0}"
MOCK
chmod +x "$MOCKDIR/codex"

# --- survey artifact fixtures (schema v3). CAND = {10, 11}; PARENTS = {99} -------
write_artifact() {  # <path> <survey-verdict> <survey-target> [--no-proposal] [--upper-state]
    local path="$1" v="$2" t="$3"; shift 3
    # same_fix is not free-floating: it is a function of the verdict (only `reopen`
    # asserts that one fix resolves both — every parent-attaching verdict names a meta
    # parent, which is never implemented against), so the fixture derives it rather
    # than letting a caller pass an inconsistent pair.
    local sf=false
    case "$v" in reopen) sf=true ;; esac
    local proposal='"proposal": { "title": "Fix the flaky provenance hook", "background": "BG text", "changes": "CH text" },'
    # Default casing is the lowercase the artifact schema is written in. --upper-state
    # reproduces what `gh issue view --json state` actually answers (#1862), so a
    # fixture built the way a real survey builds one can be exercised end-to-end.
    local S_OPEN="open" S_CLOSED="closed"
    local flag
    for flag in "$@"; do
        case "$flag" in
            --no-proposal) proposal='' ;;
            --upper-state) S_OPEN="OPEN"; S_CLOSED="CLOSED" ;;
        esac
    done
    cat > "$path" <<JSON
{ "schema_version": 3,
  $proposal
  "verdict": "$v", "same_fix": $sf, "target": $t, "children": [], "related": [],
  "reason": "survey reason",
  "relations_mode": "batched", "relation_errors": [],
  "candidates": [
    { "number": 10, "title": "c10", "state": "$S_OPEN", "labels": [], "body": "b10",
      "relation_status": "resolved", "parent_number": 99, "parent_is_meta": true, "has_sub_issues": false },
    { "number": 11, "title": "c11", "state": "$S_CLOSED", "labels": [], "body": "b11",
      "relation_status": "resolved", "parent_number": null, "parent_is_meta": false, "has_sub_issues": false }
  ] }
JSON
}

# run_review <case> <artifact> <codex-out-content> [env assignments...] → RC/OUT/FIRST/LAST/FINAL
run_review() {
    local name="$1" artifact="$2" codexout="$3"; shift 3
    CASE_DIR="$WORK/$name"; mkdir -p "$CASE_DIR"
    printf '%s' "$codexout" > "$CASE_DIR/codex-out.txt"
    FINAL="$CASE_DIR/final.json"
    if [ "$RS_PRESENT" != "yes" ]; then RC=127; OUT=""; FIRST=""; LAST=""; return; fi
    OUT=$(env "$@" \
            CODEX_MOCK_OUT="$CASE_DIR/codex-out.txt" \
            CODEX_PROMPT_LOG="$CASE_DIR/prompt.txt" \
            PATH="$MOCKDIR:$PATH" \
            "$RWT" 40 bash "$RS" --artifact "$artifact" --out "$FINAL" --no-log 2>"$CASE_DIR/stderr.txt")
    RC=$?
    FIRST=$(printf '%s\n' "$OUT" | head -n 1)
    LAST=$(printf '%s\n' "$OUT" | grep -E '^review_result:' | tail -n 1)
}

# final_q <node-expr over `d`>
cat > "$WORK/final-q.js" <<'JS'
try {
  const d = JSON.parse(require("fs").readFileSync(process.argv[2], "utf8"));
  const v = new Function("d", `return (${process.argv[3]});`)(d);
  process.stdout.write(typeof v === "object" ? JSON.stringify(v) : String(v));
} catch (e) { process.stdout.write("parse-error"); }
JS
final_q() {
    [ -f "${FINAL:-/nonexistent}" ] || { printf 'no-final'; return; }
    "$RWT" 12 node "$(node_path "$WORK/final-q.js")" "$(node_path "$FINAL")" "$1" 2>/dev/null
}

assert_case() {  # <label> <want-review_result> <want-final-verdict>
    local label="$1" wantrr="$2" wantv="$3"
    if [ "$RS_PRESENT" != "yes" ]; then red "$label-review_result"; red "$label-final-verdict"; red "$label-exit-0"; return; fi
    [ "$RC" -eq 0 ] && pass "$label-exit-0" || fail "$label-exit-0" "want exit 0 (got $RC)"
    if [ "$LAST" = "review_result: $wantrr" ]; then pass "$label-review_result"
    else fail "$label-review_result" "want 'review_result: $wantrr' as the last line (got: '${LAST:-<none>}')"; fi
    local gv; gv=$(final_q "d.verdict")
    if [ "$gv" = "$wantv" ]; then pass "$label-final-verdict"
    else fail "$label-final-verdict" "want final verdict '$wantv' (got: '$gv')"; fi
}

ART_NONE="$WORK/survey-none.json";     write_artifact "$ART_NONE"   none   null
ART_REOPEN="$WORK/survey-reopen.json"; write_artifact "$ART_REOPEN" reopen 10
ART_NOPROP="$WORK/survey-noprop.json"; write_artifact "$ART_NOPROP" none   null --no-proposal
# Uppercase-state counterparts of ART_NONE / ART_REOPEN (#1862) — same survey verdicts,
# only the candidate `state` casing differs.
ART_NONE_UPPER="$WORK/survey-none-upper.json";     write_artifact "$ART_NONE_UPPER"   none   null --upper-state
ART_REOPEN_UPPER="$WORK/survey-reopen-upper.json"; write_artifact "$ART_REOPEN_UPPER" reopen 10   --upper-state

REVIEW_REOPEN='{"verdict":"reopen","target":10,"children":[],"related":[],"reason":"same root cause as #10","worth_filing":true,"same_fix":true}'
REVIEW_REOPEN_11='{"verdict":"reopen","target":11,"children":[],"related":[],"reason":"same root cause as #11","worth_filing":true,"same_fix":true}'
REVIEW_NONE='{"verdict":"none","target":null,"children":[],"related":[],"reason":"the candidates differ in root cause","worth_filing":true,"same_fix":false}'
REVIEW_BAD='{"verdict":"reopen","target":4242,"children":[],"related":[],"reason":"a number that is not a candidate","worth_filing":true,"same_fix":true}'

case_begin "escalation-none-to-reopen-is-disputed" "bin/github-issues/review-survey-verdict-codex.sh"
run_review a "$ART_NONE" "$REVIEW_REOPEN"
assert_case "A-escalation" "disputed" "none"
if [ "$RS_PRESENT" = "yes" ]; then
    T=$(final_q "d.target + '/' + d.review.target"); [ "$T" = "null/10" ] && pass "A-escalation-target-split" \
        || fail "A-escalation-target-split" "want top-level target null (survey) and review.target 10 (got: $T)"
    T=$(final_q "d.survey && d.survey.verdict"); [ "$T" = "none" ] && pass "A-escalation-survey-preserved" \
        || fail "A-escalation-survey-preserved" "the original survey verdict must be preserved under survey{} (got: $T)"
    T=$(final_q "d.review && d.review.status"); [ "$T" = "disputed" ] && pass "A-escalation-review-status" \
        || fail "A-escalation-review-status" "review.status must record the dispute (got: $T)"
else
    red "A-escalation-target-split"; red "A-escalation-survey-preserved"; red "A-escalation-review-status"
fi
case_end

case_begin "de-escalation-reopen-to-none-is-disputed" "bin/github-issues/review-survey-verdict-codex.sh"
run_review b "$ART_REOPEN" "$REVIEW_NONE"
assert_case "B-deescalation" "disputed" "reopen"
if [ "$RS_PRESENT" = "yes" ]; then
    T=$(final_q "d.target + '/' + d.review.verdict + '/' + d.review.target"); [ "$T" = "10/none/null" ] && pass "B-deescalation-target-kept" \
        || fail "B-deescalation-target-kept" "want survey target 10 kept and review none/null recorded (got: $T)"
else
    red "B-deescalation-target-kept"
fi
case_end

case_begin "agreement-is-upheld" "bin/github-issues/review-survey-verdict-codex.sh"
run_review c "$ART_REOPEN" "$REVIEW_REOPEN"
assert_case "C-agreement" "upheld" "reopen"
case_end

case_begin "invalid-review-keeps-the-survey-verdict" "bin/github-issues/lib/validate-review-verdict.js"
run_review d "$ART_REOPEN" "$REVIEW_BAD"
assert_case "D-invalid" "invalid" "reopen"
if [ "$RS_PRESENT" = "yes" ]; then
    T=$(final_q "d.review && d.review.status"); [ "$T" = "invalid" ] && pass "D-invalid-review-status" \
        || fail "D-invalid-review-status" "review.status must be 'invalid' (got: $T)"
    T=$(final_q "d.target"); [ "$T" = "10" ] && pass "D-invalid-survey-target-held" \
        || fail "D-invalid-survey-target-held" "the survey target must be held when the review is invalid (got: $T)"
else
    red "D-invalid-review-status"; red "D-invalid-survey-target-held"
fi
case_end

case_begin "codex-absent-is-skipped" "bin/github-issues/review-survey-verdict-codex.sh"
if [ "$RS_PRESENT" != "yes" ]; then
    red "E-skipped-first-line"; red "E-skipped-review_result"; red "E-skipped-final-verdict"; red "E-skipped-exit-0"
else
    CASE_DIR="$WORK/e"; mkdir -p "$CASE_DIR"; FINAL="$CASE_DIR/final.json"
    # PATH with the mock dir AND any real codex install dir removed, so `codex` is
    # genuinely absent while node/bash/coreutils stay reachable.
    # Drop EVERY directory that provides a codex executable. There is routinely more
    # than one on PATH (version managers keep parallel shims), and leaving a single
    # one behind runs the real reviewer instead of exercising the skip path — which
    # looks like a passing review rather than a broken fixture.
    NOCODEX_PATH=""
    _OLDIFS="$IFS"; IFS=":"
    for _d in $PATH; do
        [ -n "$_d" ] || continue
        [ "$_d" = "${MOCKDIR:-}" ] && continue
        if [ -x "$_d/codex" ] || [ -f "$_d/codex.exe" ] || [ -f "$_d/codex.cmd" ] || [ -f "$_d/codex.bat" ]; then continue; fi
        NOCODEX_PATH="${NOCODEX_PATH:+$NOCODEX_PATH:}$_d"
    done
    IFS="$_OLDIFS"
    # Dropping that directory can also drop node: version managers ship node and the
    # tools installed under it in one shim directory. The script under test needs node,
    # and losing it would surface as a failed review rather than a skipped one — so node
    # is re-provided from its absolute path.
    NOCODEX_SHIM="$WORK/nocodex-shim"; mkdir -p "$NOCODEX_SHIM"
    printf '#!/usr/bin/env bash\nexec "%s" "$@"\n' "$(command -v node)" > "$NOCODEX_SHIM/node"
    chmod +x "$NOCODEX_SHIM/node"
    NOCODEX_PATH="$NOCODEX_SHIM:$NOCODEX_PATH"
    OUT=$("$RWT" 30 env PATH="$NOCODEX_PATH" bash "$RS" \
            --artifact "$ART_REOPEN" --out "$FINAL" --no-log 2>"$CASE_DIR/stderr.txt")
    RC=$?
    FIRST=$(printf '%s\n' "$OUT" | head -n 1)
    LAST=$(printf '%s\n' "$OUT" | grep -E '^review_result:' | tail -n 1)
    [ "$RC" -eq 0 ] && pass "E-skipped-exit-0" || fail "E-skipped-exit-0" "want exit 0 when codex is absent (got $RC)"
    printf '%s' "$FIRST" | grep -q 'SKIPPED' && pass "E-skipped-first-line" \
        || fail "E-skipped-first-line" "first line must announce SKIPPED (got: '$FIRST')"
    [ "$LAST" = "review_result: skipped" ] && pass "E-skipped-review_result" \
        || fail "E-skipped-review_result" "want 'review_result: skipped' (got: '${LAST:-<none>}')"
    T=$(final_q "d.verdict"); [ "$T" = "reopen" ] && pass "E-skipped-final-verdict" \
        || fail "E-skipped-final-verdict" "the survey verdict must be held when the review is skipped (got: $T)"
    # No reviewer ran, so there is no worth_filing opinion to carry: the field must be
    # an explicit null rather than a defaulted boolean, otherwise the confirm gate would
    # read a fabricated "not worth filing" (or "worth filing") out of a skipped review.
    T=$(final_q "d.review && d.review.worth_filing"); [ "$T" = "null" ] && pass "E-skipped-worth-filing-null" \
        || fail "E-skipped-worth-filing-null" "a skipped review must leave review.worth_filing null (got: $T)"
fi
case_end

case_begin "codex-timeout-is-invalid" "bin/github-issues/review-survey-verdict-codex.sh"
run_review f "$ART_REOPEN" "$REVIEW_NONE" CODEX_MOCK_SLEEP=10 CODEX_TIMEOUT_SECS=2
assert_case "F-timeout" "invalid" "reopen"
case_end

case_begin "missing-proposal-never-calls-codex" "bin/github-issues/review-survey-verdict-codex.sh"
run_review g "$ART_NOPROP" "$REVIEW_NONE"
if [ "$RS_PRESENT" != "yes" ]; then
    red "G-noproposal-first-line"; red "G-noproposal-review_result"; red "G-noproposal-codex-not-called"
else
    printf '%s' "$FIRST" | grep -qi 'FAILED.*proposal' && pass "G-noproposal-first-line" \
        || fail "G-noproposal-first-line" "first line must be 'FAILED — proposal missing …' (got: '$FIRST')"
    [ "$LAST" = "review_result: invalid" ] && pass "G-noproposal-review_result" \
        || fail "G-noproposal-review_result" "want 'review_result: invalid' (got: '${LAST:-<none>}')"
    if [ -s "$WORK/g/prompt.txt" ]; then
        fail "G-noproposal-codex-not-called" "codex was invoked despite the missing proposal"
    else
        pass "G-noproposal-codex-not-called"
    fi
fi
case_end

# (h) `gh issue view --json state` answers OPEN/CLOSED, so this is the casing every
# artifact built from real gh output carries. The artifact gate runs before any
# per-verdict logic, so rejecting that casing does not merely mis-handle reopen —
# it fails the whole wrapper ("FAILED — candidate #10: state must be open or
# closed") and folds every review to invalid, whatever the reviewer said.
case_begin "uppercase-gh-state-escalation-is-reviewed" "bin/github-issues/lib/validate-review-verdict.js"
run_review h1 "$ART_NONE_UPPER" "$REVIEW_REOPEN_11"
assert_case "H1-uppercase-escalation" "disputed" "none"
if [ "$RS_PRESENT" = "yes" ]; then
    # #11 is the CLOSED candidate: it surviving the allowlist and landing as the
    # reviewer's reopen target is the whole point of the fix.
    T=$(final_q "d.review && d.review.target"); [ "$T" = "11" ] && pass "H1-uppercase-target-carried" \
        || fail "H1-uppercase-target-carried" "an uppercase-CLOSED candidate must be usable as the review's reopen target (got: $T)"
    T=$(final_q "d.review && d.review.status"); [ "$T" = "disputed" ] && pass "H1-uppercase-review-status" \
        || fail "H1-uppercase-review-status" "review.status must record the dispute (got: $T)"
    printf '%s' "$FIRST" | grep -q '^## Issue Verdict Review: PERFORMED' && pass "H1-uppercase-first-line-performed" \
        || fail "H1-uppercase-first-line-performed" "the review must actually run, not fail on state casing (got: '$FIRST')"
else
    red "H1-uppercase-target-carried"; red "H1-uppercase-review-status"; red "H1-uppercase-first-line-performed"
fi
case_end

# Agreement counterpart (CPR-ORTH): the same casing must not push an agreeing
# review into a replacement either.
case_begin "uppercase-gh-state-agreement-is-upheld" "bin/github-issues/lib/validate-review-verdict.js"
run_review h2 "$ART_REOPEN_UPPER" "$REVIEW_REOPEN"
assert_case "H2-uppercase-agreement" "upheld" "reopen"
if [ "$RS_PRESENT" = "yes" ]; then
    T=$(final_q "d.review && d.review.status"); [ "$T" = "upheld" ] && pass "H2-uppercase-review-status" \
        || fail "H2-uppercase-review-status" "review.status must be 'upheld' when the reviewer agrees (got: $T)"
else
    red "H2-uppercase-review-status"
fi
case_end

case_begin "prompt-carries-the-proposal-block" "bin/github-issues/review-survey-verdict-codex.sh"
if [ "$RS_PRESENT" != "yes" ]; then
    red "P-prompt-proposal-markers"; red "P-prompt-proposal-title"; red "P-prompt-candidates-markers"; red "P-prompt-untrusted-notice"
else
    P="$WORK/a/prompt.txt"
    if [ -s "$P" ]; then
        grep -qF '[PROPOSAL START]' "$P" && grep -qF '[PROPOSAL END]' "$P" \
            && pass "P-prompt-proposal-markers" || fail "P-prompt-proposal-markers" "prompt lacks [PROPOSAL START]/[PROPOSAL END]"
        grep -qF 'Fix the flaky provenance hook' "$P" \
            && pass "P-prompt-proposal-title" || fail "P-prompt-proposal-title" "prompt does not carry proposal.title"
        grep -qF '[CANDIDATES START]' "$P" && grep -qF '[CANDIDATES END]' "$P" \
            && pass "P-prompt-candidates-markers" || fail "P-prompt-candidates-markers" "prompt lacks [CANDIDATES START]/[CANDIDATES END]"
        grep -qiE 'untrusted|do not follow' "$P" \
            && pass "P-prompt-untrusted-notice" || fail "P-prompt-untrusted-notice" "prompt lacks the untrusted-data notice before the candidate block"
    else
        fail "P-prompt-proposal-markers" "codex was never invoked in case (a) — no prompt captured"
        fail "P-prompt-proposal-title" "codex was never invoked in case (a) — no prompt captured"
        fail "P-prompt-candidates-markers" "codex was never invoked in case (a) — no prompt captured"
        fail "P-prompt-untrusted-notice" "codex was never invoked in case (a) — no prompt captured"
    fi
fi
case_end

# The provenance token is gone, so the final artifact must not keep a vestigial copy of it:
# a stale key would keep downstream readers (and the confirm gate) able to branch on a value
# nothing writes any more. The reviewer's worth_filing boolean is the gate's input instead.
case_begin "final-artifact-carries-worth-filing-not-provenance" "bin/github-issues/review-survey-verdict-codex.sh"
run_review s "$ART_NONE" "$REVIEW_REOPEN"
if [ "$RS_PRESENT" != "yes" ]; then
    red "S-no-provenance-key"; red "S-no-provenance-layer-key"; red "S-review-worth-filing"
else
    T=$(final_q "Object.prototype.hasOwnProperty.call(d, 'provenance')")
    [ "$T" = "false" ] && pass "S-no-provenance-key" \
        || fail "S-no-provenance-key" "the final artifact must no longer carry a top-level 'provenance' key (got: $T)"
    T=$(final_q "Object.prototype.hasOwnProperty.call(d, 'provenance_layer')")
    [ "$T" = "false" ] && pass "S-no-provenance-layer-key" \
        || fail "S-no-provenance-layer-key" "the final artifact must no longer carry 'provenance_layer' (got: $T)"
    T=$(final_q "d.review && d.review.worth_filing")
    [ "$T" = "true" ] && pass "S-review-worth-filing" \
        || fail "S-review-worth-filing" "review.worth_filing must carry the reviewer's boolean verbatim (got: $T)"
fi
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
