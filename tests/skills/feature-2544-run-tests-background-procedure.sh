#!/usr/bin/env bash
# tests/skills/feature-2544-run-tests-background-procedure.sh
# Tests: skills/run-tests/scripts/show-dispatch-outcome.sh
# Tags: skills, run-tests, dispatch, background, TL1, TL2, scope:issue-specific, pwsh-not-required, prompt-contract, baseline, recovery
# #2544: a long test-runner dispatch runs in the background; its result is read back from
# the outcome file the dispatcher wrote, rendered as the same YAML a foreground dispatch prints.
# #2688 (last cases): RNT-9 drops the user grant and re-runs on exit 8 / 9 / ingest-pending.
# TL3 gap (what this test does NOT catch; #2688 checks only the prompt's tokens):
# - the real run_in_background completion notice reaching the model
# - the model actually following WD-BG instead of the foreground WD-3/WD-4 path

set -uo pipefail

command -v node >/dev/null 2>&1 || { echo "SKIP: node not available"; exit 77; }

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPROOT="$(make_tmp)"; readonly TMPROOT
trap 'rm -rf "$TMPROOT"' EXIT
harness_isolate "$TMPROOT/iso"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPROOT/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset CLAUDE_CODE_SESSION_ID 2>/dev/null || true
# shellcheck source=tests/lib/dispatch-outcome-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/dispatch-outcome-fixture.sh"

ROOT_N="$(np "$SCRIPT_CHECKOUT_ROOT")"
TOOL_JS="$ROOT_N/tests/lib/workflow-state-tool.js"
SHOW_SCRIPT="$SCRIPT_CHECKOUT_ROOT/skills/run-tests/scripts/show-dispatch-outcome.sh"
# Twelve failing paths: more than any display cap a renderer might apply.
FAILING='["tests/bin/f01.sh","tests/bin/f02.sh","tests/bin/f03.sh","tests/bin/f04.sh","tests/bin/f05.sh","tests/bin/f06.sh","tests/bin/f07.sh","tests/bin/f08.sh","tests/bin/f09.sh","tests/bin/f10.sh","tests/bin/f11.sh","tests/bin/f12.sh"]'
TAIL='["ok 1 - tests/bin/p1.sh","not ok 2 - tests/bin/f01.sh","Results: PASS=3  FAIL=12  SKIP=1"]'

tool() { run_with_timeout 30 node "$TOOL_JS" "$ROOT_N" "$@" 2>/dev/null || echo "ERR:tool-crashed"; }
ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "$3")"; fi; }
has() { case "$2" in *"$3"*) pass "$1" ;; *) fail "$1" "missing $(printf '%q' "$3") in $(printf '%q' "$2")" ;; esac; }
lacks() { case "$2" in *"$3"*) fail "$1" "unexpected $(printf '%q' "$3")" ;; *) pass "$1" ;; esac; }
sid_of() { printf 'bgp-%s-%s' "$1" "$$"; }

# show <sid> — sets OUT and RC; runs from a neutral directory.
show() {
  RC=0
  OUT="$(cd "$TMPROOT" && run_with_timeout 60 bash "$SHOW_SCRIPT" --session "$1" 2>/dev/null)" || RC=$?
  OUT="$(printf '%s' "$OUT" | tr -d '\r')"
}
line_n() { printf '%s\n' "$OUT" | sed -n "${1}p"; }
after_sep() { printf '%s\n' "$OUT" | awk 'seen { print } $0 == "---" && !seen { seen = 1 }'; }
no_duration() { printf '%s\n' "$1" | grep -v '^duration_seconds:'; }
# foreground_yaml — what a foreground dispatch prints for the placed fail result (emit.render).
foreground_yaml() {
  node - "$ROOT_N" "$FAILING" "$TAIL" <<'JS'
const [root, failing, tail] = process.argv.slice(-3);
const emit = require(root + "/bin/worker-dispatch/emit.js");
const reg = require(root + "/hooks/lib/worker-dispatch-registry.js");
process.stdout.write(emit.render(reg.workers["test-runner"], {
  status: "fail", exitCode: 1, durationSeconds: 1, summary: "PASS=3 FAIL=12 SKIP=1",
  failingTests: JSON.parse(failing), logTail: JSON.parse(tail),
  runContract: { pass: 3, fail: 12, skip: 1, executed: 16, unrunnable: 0, timeout: 0 },
}));
JS
}
case_begin "show-outcome-present-renders-the-foreground-yaml" "skills/run-tests/scripts/show-dispatch-outcome.sh"
if [ -f "$SHOW_SCRIPT" ]; then pass "show-dispatch-outcome.sh exists"; else fail "show-dispatch-outcome.sh missing (not implemented yet)"; fi
SID="$(sid_of present)"
STEM="$(dispatch_outcome_place "$SID" 3 fail 3 12 1 "$ROOT_N" "$FAILING" "$TAIL")"
ck "fixture: stem placed" "worker-test-runner-3" "$STEM"
N0="$(tool count "$SID")"
show "$SID"
ck "present: exit 0" "0" "$RC"
ck "present: line 1" "DISPATCH_STEM=$STEM" "$(line_n 1)"
ck "present: line 2" "OUTCOME=present" "$(line_n 2)"
ck "present: line 3" "OUTCOME_REASON=-" "$(line_n 3)"
ck "present: line 4 separator" "---" "$(line_n 4)"
YAML="$(after_sep)"
ck "present: RUN_CONTRACT line first after the separator" "RUN_CONTRACT: PASS=3 FAIL=12 SKIP=1 EXECUTED=16 UNRUNNABLE=0 TIMEOUT=0" "$(printf '%s\n' "$YAML" | sed -n 1p)"
ck "present: all twelve failing tests listed" "12" "$(printf '%s\n' "$YAML" | grep -c "^  - 'tests/bin/f[0-9][0-9]\.sh'$")"
WANT="$(foreground_yaml)"
if [ -n "$WANT" ]; then pass "oracle: foreground render produced YAML"; else fail "oracle: foreground render empty"; fi
ck "present: YAML equals the foreground dispatch except duration_seconds" "$(no_duration "$WANT")" "$(no_duration "$YAML")"
ck "present: one duration_seconds line" "1" "$(printf '%s\n' "$YAML" | grep -c '^duration_seconds: [0-9][0-9]*$')"
ck "present: read-only (no state event)" "$N0" "$(tool count "$SID")"
ck "present: read-only (no ingested marker)" "no" "$(tool ctlhas "$SID" "$STEM.ingested")"
lacks "present: no run_tests status printed" "$OUT" "RUN_TESTS_STATUS"
case_end

case_begin "show-outcome-absent-or-untrusted-prints-no-yaml" "skills/run-tests/scripts/show-dispatch-outcome.sh"
SID="$(sid_of none)"
show "$SID"
ck "no dispatch: exit 0" "0" "$RC"
ck "no dispatch: line 1" "DISPATCH_STEM=none" "$(line_n 1)"
ck "no dispatch: line 2" "OUTCOME=absent" "$(line_n 2)"
ck "no dispatch: line 4 separator" "---" "$(line_n 4)"
ck "no dispatch: nothing after the separator" "" "$(after_sep | tr -d '[:space:]')"
SID="$(sid_of absent)"
STEM="$(dispatch_outcome_place "$SID" 1 pass 2 0 0 "$ROOT_N")"
ck "fixture: outcome removed" "ok" "$(tool ctlrm "$SID" "$STEM.outcome.json")"
show "$SID"
ck "not yet written: exit 0" "0" "$RC"
ck "not yet written: line 1" "DISPATCH_STEM=$STEM" "$(line_n 1)"
ck "not yet written: line 2" "OUTCOME=absent" "$(line_n 2)"
ck "not yet written: nothing after the separator" "" "$(after_sep | tr -d '[:space:]')"
lacks "not yet written: no RUN_CONTRACT" "$OUT" "RUN_CONTRACT:"
SID="$(sid_of untrusted)"
STEM="$(dispatch_outcome_place "$SID" 1 pass 2 0 0 "$ROOT_N")"
ck "fixture: payload bytes replaced" "ok" "$(tool ctl "$SID" "$STEM.json" '{"test_args":[],"cwd":"elsewhere","timeout_seconds":300}')"
show "$SID"
ck "untrusted: exit 0" "0" "$RC"
ck "untrusted: line 1" "DISPATCH_STEM=$STEM" "$(line_n 1)"
ck "untrusted: line 2" "OUTCOME=untrusted" "$(line_n 2)"
REASON="$(line_n 3)"
case "$REASON" in OUTCOME_REASON=-|OUTCOME_REASON=) fail "untrusted: reason left blank" "line=$REASON" ;; OUTCOME_REASON=*) pass "untrusted: reason named" ;; *) fail "untrusted: line 3 is no reason header" "line=$REASON" ;; esac
ck "untrusted: nothing after the separator" "" "$(after_sep | tr -d '[:space:]')"
lacks "untrusted: no pass status leaks" "$OUT" "status: pass"
RC=0
(cd "$TMPROOT" && run_with_timeout 60 bash "$SHOW_SCRIPT" --session "bad/sid" >/dev/null 2>&1) || RC=$?
ck "malformed session id: exit 2" "2" "$RC"
case_end

# ---- #2688: next-action.js output (behavioural) ----
# rx_has / rx_lacks <name> <ere> <text> — case-insensitive regex presence / absence.
rx_has() { if printf '%s' "$3" | grep -qiE -- "$2"; then pass "$1"; else fail "$1" "nothing matches /$2/"; fi; }
rx_lacks() { if printf '%s' "$3" | grep -qiE -- "$2"; then fail "$1" "/$2/ is still present"; else pass "$1"; fi; }
NEXT_ACTION_JS="$SCRIPT_CHECKOUT_ROOT/skills/run-tests/scripts/next-action.js"
# na_out <args> — next-action.js stdout+stderr from a neutral cwd; "" while the script is absent.
na_out() { [ -f "$NEXT_ACTION_JS" ] && (cd "$TMPROOT" && run_with_timeout 60 node "$NEXT_ACTION_JS" "$@" 2>&1 | tr -d '\r'); }

case_begin "next-action-accept-forms" "skills/run-tests/scripts/show-dispatch-outcome.sh"
printf 'baseline unobserved; accept with WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED\n' >"$TMPROOT/baseline.err"
UNOBS="$(na_out --baseline-exit 1 --session sid-2544 --worktree /tmp/wt --stderr-file "$TMPROOT/baseline.err")"
UNRUN="$(na_out --status unrunnable --session sid-2544 --worktree /tmp/wt)"
# #3093: the dedicated baseline-unobserved sentinel is retired; block rows take the generic unrunnable exit.
rx_lacks "#3093: the retired baseline-unobserved accept is never surfaced" 'BASELINE_UNOBSERVED_ACCEPTED|run-tests-baseline-unobserved' "$UNOBS"
rx_has "#3093: a baseline exit 1 points block rows at the generic unrunnable accept" \
  'WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: step=run_tests kind=run-tests-unrunnable( over-limit)? <reason>' "$UNOBS"
rx_has "#3262: the unrunnable accept carries step=run_tests kind=run-tests-unrunnable" \
  'WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: step=run_tests kind=run-tests-unrunnable( over-limit)? <reason>' "$UNRUN"
rx_has "#3262: the user approves the accept sentinel in its ask dialog" 'ask (dialog|rule)' "$UNRUN"
rx_has "#3262: the accept sentinel runs as a standalone Bash call" 'standalone Bash call' "$UNRUN"
rx_has "#3262: over-limit only at the reentry limit" 'over-limit[^.]*reentry limit' "$UNRUN"
rx_lacks "#3262: the accept form is never a RUN= line" '^RUN=.*_ACCEPTED' "$UNOBS$UNRUN"
case_end

case_begin "next-action-baseline-exit-8-reruns" "skills/run-tests/scripts/show-dispatch-outcome.sh"
rx_has "#2688: baseline exit 8 re-runs the baseline command" \
  '^RUN=.*bin/run-tests-baseline' "$(na_out --baseline-exit 8 --session sid-2544 --worktree /tmp/wt)"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
