#!/usr/bin/env bash
# tests/bin/TL3-worker-dispatch-run-tests.sh
# Tests: bin/worker-dispatch.js, bin/worker-dispatch/workers/test-runner.js, bin/worker-dispatch/emit.js, bin/worker-dispatch/spawn.js, tests/run-all.sh, hooks/workflow-run-tests.js
# Tags: worker-dispatch, test-runner, real-environment, yaml, log-tail, sentinel, TL3, scope:common, test-lang-exception:e2e
# TL3 — single real seam: the real bin/worker-dispatch.js drives the real
# tests/run-all.sh through the real bash, against the real PLANS_DIR. Nothing is
# stubbed; the sibling TL2 files cannot cover the real run-all.sh output format,
# real PLANS_DIR resolution, or the real spawnSync env allowlist against a real PATH.
# Deliberately NOT TL4: the workflow-init → Final Report pipeline is out of scope (#1543).
# Gate: RUN_TL3=on. Exits 77 (SKIP in tests/run-all.sh) otherwise.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] || exit 77
"$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off && exit 77
command -v git >/dev/null 2>&1 || exit 77

DISPATCH_JS="$SCRIPT_CHECKOUT_ROOT/bin/worker-dispatch.js"

PASS=0
FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
assert_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then pass "$name"
    else fail "$name — want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; fi
}
run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then timeout "$secs" "$@"
    else perl -e 'alarm shift; exec @ARGV' "$secs" "$@"; fi
}
nodepath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }

if [ ! -f "$DISPATCH_JS" ]; then
    fail "tl3/dispatcher-present — implementation missing: bin/worker-dispatch.js"
    echo ""
    echo "Total: PASS=$PASS FAIL=$FAIL"
    exit 1
fi

# Real main worktree root (this file may run from a linked worktree).
TARGET_MAIN_ROOT_RAW="$(git -C "$SCRIPT_CHECKOUT_ROOT" worktree list --porcelain 2>/dev/null | sed -n '1s/^worktree //p')"
[ -n "$TARGET_MAIN_ROOT_RAW" ] || TARGET_MAIN_ROOT_RAW="$SCRIPT_CHECKOUT_ROOT"
TARGET_MAIN_ROOT="$(nodepath "$TARGET_MAIN_ROOT_RAW")"

PLANS_RAW="${WORKFLOW_PLANS_DIR:-$HOME/.workflow-plans}"
mkdir -p "$PLANS_RAW" || exit 77
PLANS="$(nodepath "$PLANS_RAW")"

TMPD="$(mktemp -d)"
STAMP="tl3wd-$$"
STATE_RAW="$TMPD/state"
CTRL_RAW="$STATE_RAW/$STAMP.control"
mkdir -p "$CTRL_RAW"
PAYLOAD=""
PAYLOAD_N=0
trap 'rm -rf "$TMPD"' EXIT

# Sacrificial fixture suite: kept OUTSIDE tests/ so tests/run-all.sh never picks
# it up on its own, and so the real suite's runtime is not paid here.
FIXTURE="$TMPD/tl3-fixture-pass.sh"
cat > "$FIXTURE" <<'FIX'
#!/usr/bin/env bash
echo "fixture ok"
exit 0
FIX
FIXTURE_FAIL="$TMPD/tl3-fixture-fail.sh"
cat > "$FIXTURE_FAIL" <<'FIXF'
#!/usr/bin/env bash
echo "fixture deliberately failing"
exit 1
FIXF
chmod +x "$FIXTURE" "$FIXTURE_FAIL"

yaml_field() { sed -n "s/^$2: //p" "$1" | head -1; }

dispatch_test_runner() {
    local out="$1"; shift
    local args_json="$1"
    # A payload is one-shot, so each dispatch gets its own file.
    PAYLOAD_N=$((PAYLOAD_N + 1))
    PAYLOAD="$CTRL_RAW/worker-test-runner-$PAYLOAD_N.json"
    printf '{"test_args":%s,"cwd":"%s","timeout_seconds":300}' "$args_json" "$(nodepath "$SCRIPT_CHECKOUT_ROOT")" > "$PAYLOAD"
    run_with_timeout 420 env "WORKFLOW_PLANS_DIR=$PLANS" "WORKFLOW_STATE_DIR=$(nodepath "$STATE_RAW")" \
        node "$(nodepath "$DISPATCH_JS")" test-runner "$TARGET_MAIN_ROOT" "$(nodepath "$PAYLOAD")" > "$out" 2>"$out.err"
    return $?
}

PLANS_BEFORE="$(cd "$PLANS_RAW" && find . -type f | LC_ALL=C sort)"

# ===========================================================================
# Group A — passing suite: real YAML contract
# ===========================================================================
OUT="$TMPD/pass.yaml"
RC=0
dispatch_test_runner "$OUT" "[\"$(nodepath "$FIXTURE")\"]" || RC=$?
assert_eq "tl3/pass/exit-0" "0" "$RC"
assert_eq "tl3/pass/status" "pass" "$(yaml_field "$OUT" status)"
assert_eq "tl3/pass/exit-code" "0" "$(yaml_field "$OUT" exit_code)"
if grep -q '^failing_tests: \[\]$' "$OUT"; then pass "tl3/pass/failing-tests-empty-literal"
else fail "tl3/pass/failing-tests-empty-literal — 'failing_tests: []' absent"; fi
if grep -q '^log_tail: |$' "$OUT"; then pass "tl3/pass/log-tail-block-scalar"
else fail "tl3/pass/log-tail-block-scalar — 'log_tail: |' absent"; fi
if grep -qE '^duration_seconds: [0-9]+$' "$OUT"; then pass "tl3/pass/duration-int"
else fail "tl3/pass/duration-int — duration_seconds not an integer"; fi

TAIL_LINES="$(sed -n '/^log_tail: |$/,$p' "$OUT" | tail -n +2 | grep -c . || true)"
if [ "${TAIL_LINES:-0}" -le 40 ]; then pass "tl3/pass/log-tail-max-40"
else fail "tl3/pass/log-tail-max-40 — $TAIL_LINES lines"; fi

SUM_LEN="$(yaml_field "$OUT" summary | awk '{print length($0)}' | head -1)"
if [ "${SUM_LEN:-0}" -le 300 ]; then pass "tl3/pass/summary-max-300"
else fail "tl3/pass/summary-max-300 — $SUM_LEN chars"; fi

# ===========================================================================
# Group B — failing suite: status fail, real run-all.sh FAIL line is parsed
# ===========================================================================
OUT2="$TMPD/fail.yaml"
RC2=0
dispatch_test_runner "$OUT2" "[\"$(nodepath "$FIXTURE_FAIL")\"]" || RC2=$?
assert_eq "tl3/fail/exit-0" "0" "$RC2"
assert_eq "tl3/fail/status" "fail" "$(yaml_field "$OUT2" status)"
if grep -q '^failing_tests: \[\]$' "$OUT2"; then
    fail "tl3/fail/failing-tests-populated — empty list despite a failing test"
elif grep -qE '^\s+- ' "$OUT2"; then
    pass "tl3/fail/failing-tests-populated"
elif grep -q 'parse-degraded' "$OUT2"; then
    # The plan forbids silently returning [] — an unparsable format must say so.
    pass "tl3/fail/failing-tests-populated (parse-degraded declared)"
else
    fail "tl3/fail/failing-tests-populated — neither entries nor 'parse-degraded'"
fi

# ===========================================================================
# Group D — the real generator against the real detector (#1378 / #1798)
# Well-formed worker output (Groups A/B) is not the same as output READABLE by the
# hook: #1378 was both sides passing their own suites while the contract crossed the
# seam in a shape the parser's anchor rejected. Here the REAL YAML is fed to the REAL
# hook with the REAL dispatch command string, built from the values the dispatcher
# was invoked with so it cannot drift from what /run-tests RNT-1 actually issues.
# ===========================================================================
D_STATE="$TMPD/hook-state"
D_PLANS="$TMPD/hook-plans"
mkdir -p "$D_STATE" "$D_PLANS"
# Fixture isolation: the hook gets its own state AND plans dir (dual-pin), and no
# inherited session id — this file otherwise runs inside a live session whose
# real state file must not be touched.
D_SID="tl3rt-$$-$RANDOM"
# A subshell rather than `env -u`: this platform's `env` stops accepting options
# once a VAR=value assignment has been seen, so the -u forms would be parsed as
# the command name.
d_node() {
    (
        export WORKFLOW_STATE_DIR="$D_STATE"
        export WORKFLOW_PLANS_DIR="$(nodepath "$D_PLANS")"
        unset CLAUDE_CODE_SESSION_ID
        run_with_timeout 60 node "$@"
    )
}
d_node -e '
require(process.argv[1] + "/hooks/workflow-state").markStep(process.argv[2], "write_tests", "complete");
' "$(nodepath "$SCRIPT_CHECKOUT_ROOT")" "$D_SID" >/dev/null 2>&1 || true

D_CMD="node \"$(nodepath "$DISPATCH_JS")\" test-runner \"$TARGET_MAIN_ROOT\" \"$(nodepath "$PAYLOAD")\""
D_PAYLOAD_JSON="$TMPD/hook-stdin.json"
d_node -e '
const fs = require("fs");
fs.writeFileSync(process.argv[1], JSON.stringify({
  tool_name: "Bash",
  tool_input: { command: process.argv[2] },
  tool_response: { exit_code: 0, stdout: fs.readFileSync(process.argv[3], "utf8") },
  session_id: process.argv[4],
}));
' "$(nodepath "$D_PAYLOAD_JSON")" "$D_CMD" "$(nodepath "$OUT")" "$D_SID" >/dev/null 2>&1 || true

if [ -f "$D_PAYLOAD_JSON" ]; then
    d_node "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-run-tests.js" < "$D_PAYLOAD_JSON" >/dev/null 2>&1 || true
    D_STATUS="$(d_node -e '
try {
  const s = require(process.argv[1] + "/hooks/workflow-state").readState(process.argv[2]);
  console.log(s && s.steps && s.steps.run_tests ? s.steps.run_tests.status : "absent");
} catch (e) { console.log("absent"); }
' "$(nodepath "$SCRIPT_CHECKOUT_ROOT")" "$D_SID" 2>/dev/null)"
    assert_eq "tl3/roundtrip/real-worker-output-completes-run_tests" "complete" "$D_STATUS"
else
    fail "tl3/roundtrip/real-worker-output-completes-run_tests — could not build hook stdin"
fi

# ===========================================================================
# Group E — the outcome file agrees with the stdout YAML (#2544)
# A background dispatch is read back from the outcome file, not from stdout, so both
# must carry the same verdict; duration_seconds is rounded, so skipped.
# ===========================================================================
E_STATE="$TMPD/outcome-state"
E_SID="tl3oc-$$"
E_STEM="worker-test-runner-1"
mkdir -p "$E_STATE/$E_SID.control"
E_PAYLOAD="$E_STATE/$E_SID.control/$E_STEM.json"
printf '{"test_args":["%s"],"cwd":"%s","timeout_seconds":300}' "$(nodepath "$FIXTURE_FAIL")" "$(nodepath "$SCRIPT_CHECKOUT_ROOT")" > "$E_PAYLOAD"
OUT3="$TMPD/outcome.yaml"
RC3=0
(
    export WORKFLOW_STATE_DIR="$(nodepath "$E_STATE")"
    export WORKFLOW_PLANS_DIR="$(nodepath "$D_PLANS")"
    unset CLAUDE_CODE_SESSION_ID
    run_with_timeout 420 node "$(nodepath "$DISPATCH_JS")" test-runner "$TARGET_MAIN_ROOT" "$(nodepath "$E_PAYLOAD")" > "$OUT3" 2>"$OUT3.err"
) || RC3=$?
assert_eq "tl3/outcome/exit-0" "0" "$RC3"
assert_eq "tl3/outcome/yaml-status-fail" "fail" "$(yaml_field "$OUT3" status)"
E_OUTCOME="$E_STATE/$E_SID.control/$E_STEM.outcome.json"
if [ -f "$E_OUTCOME" ]; then
    pass "tl3/outcome/file-written"
    E_CMP="$(node -e '
const fs = require("fs");
const yaml = fs.readFileSync(process.argv[1], "utf8").replace(/\r/g, "").split("\n");
const o = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const w = o.worker_result || {};
const field = (k) => { const l = yaml.find((x) => x.startsWith(k + ": ")); return l === undefined ? "(none)" : l.slice(k.length + 2); };
const unq = (s) => s.replace(/^\x27|\x27$/g, "").replace(/\x27\x27/g, "\x27");
const contract = yaml.find((x) => x.startsWith("RUN_CONTRACT: "));
const rc = w.run_contract;
const yFailing = [];
let on = false;
for (const l of yaml) {
  if (l === "failing_tests:") { on = true; continue; }
  if (on && l.startsWith("  - ")) { yFailing.push(unq(l.slice(4))); continue; }
  on = false;
}
const rows = [
  ["status", field("status"), String(o.status)],
  ["exit_code", field("exit_code"), String(o.exit_code)],
  ["summary", unq(field("summary")), String(w.summary)],
  ["run_contract", contract ? contract.slice(14) : "(none)", rc ? `PASS=${rc.pass} FAIL=${rc.fail} SKIP=${rc.skip} EXECUTED=${rc.executed}` : "(none)"],
  ["failing_tests", JSON.stringify(yFailing), JSON.stringify(w.failing_tests)],
];
process.stdout.write(rows.map((r) => r[0] + "=" + (r[1] === r[2] ? "same" : "yaml:" + r[1] + " outcome:" + r[2])).join("\n"));
' "$(nodepath "$OUT3")" "$(nodepath "$E_OUTCOME")" 2>&1)"
    for k in status exit_code summary run_contract failing_tests; do
        assert_eq "tl3/outcome/$k-agrees-with-yaml" "same" "$(printf '%s\n' "$E_CMP" | sed -n "s/^$k=//p")"
    done
else
    fail "tl3/outcome/file-written — no $E_STEM.outcome.json in the control dir"
fi

# ===========================================================================
# Group C — containment: no log files written, no sentinel leakage
# ===========================================================================
PLANS_AFTER="$(cd "$PLANS_RAW" && find . -type f | LC_ALL=C sort)"
EXTRA="$(comm -13 <(printf '%s\n' "$PLANS_BEFORE") <(printf '%s\n' "$PLANS_AFTER") | grep -v "$STAMP" || true)"
assert_eq "tl3/containment/no-new-plans-files" "" "$EXTRA"

LEAK=0
for f in "$OUT" "$OUT2" "$OUT.err" "$OUT2.err" "$OUT3" "$OUT3.err"; do
    [ -f "$f" ] || continue
    if grep -qiE '<<[[:space:]]*WORKFLOW' "$f"; then LEAK=1; fi
done
assert_eq "tl3/containment/no-sentinel-in-output" "0" "$LEAK"

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $((FAIL > 0 ? 1 : 0))
