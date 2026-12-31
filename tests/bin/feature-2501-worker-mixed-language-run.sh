#!/usr/bin/env bash
# tests/bin/feature-2501-worker-mixed-language-run.sh
# Tests: bin/worker-dispatch/workers/test-runner.js, bin/lib/test-wrappers/node.js, tests/run-all.sh
# Tags: worker-dispatch, test-runner, test-language-registry, node-test, mixed-language, integration, TL2, scope:issue-specific
#
# #2501 D7 main path in the default run (no RUN_TL3 gate): the real dispatcher drives the real
# tests/run-all.sh over one bash + one node:test file in a fixture repo (not the agents repo, so
# the dispatcher checkout's runner runs with RUN_ALL_TARGET_ROOT=<fixture>, #2473). That checkout
# is a copy that only adds an idle load probe stub: real host lanes (temp HOME), no external load.
# Pester joins only in the TL3 sibling, tests/bin/TL3-worker-dispatch-mixed-language-run.sh.

set -u

# TL3 gap (what this test does NOT catch):
# - the real load probe under the dispatcher's allowlisted child env (stubbed here).
# - a dispatched run waiting for a busy lane, scaling in, or hitting the memory limit.
# Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
# via bin/check-verification-gate.sh category: skill-orchestration.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=../lib/home-userprofile-pin.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/home-userprofile-pin.sh"
# shellcheck source=../lib/load-sample2-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/load-sample2-fixture.sh"

command -v node >/dev/null 2>&1 || { echo "SKIP: node not on PATH"; exit 77; }

TMPD="$(make_tmp)"
readonly TMPD
trap 'rm -rf "$TMPD"' EXIT
harness_isolate "$TMPD/isolate"
unset CLAUDE_CODE_SESSION_ID
# An outer run-all's lane settings must not reach run_shared; the dispatcher drops them anyway.
unset TEST_LANES TEST_LANES_HELD TEST_LANES_CLASS RUN_ALL_CACHE_DIR
# The real .env must never reach the retired-key check of the direct run-all below.
export RUN_ALL_RETIRED_KEYS_CMD=true
# HOME is allowlisted, so this is where the dispatched run keeps its lane state.
mkdir -p "$TMPD/home"
pin_home_and_userprofile "$TMPD/home"
LANE_STATE="$HOME/.claude/run-all"
PROBE_CALLS="$TMPD/probe.calls"
LANE_SEEN="$TMPD/lane.seen"

CO="$TMPD/co"
mkdir -p "$CO/tests/bin"
harness_git_init "$CO"
cp -r "$SCRIPT_CHECKOUT_ROOT/bin" "$CO/bin"
cp -r "$SCRIPT_CHECKOUT_ROOT/hooks" "$CO/hooks"
cp -r "$SCRIPT_CHECKOUT_ROOT/tests/lib" "$CO/tests/lib"
cp "$SCRIPT_CHECKOUT_ROOT/tests/run-all.sh" "$CO/tests/run-all.sh"
cp "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2561-root-names-residue.sh" "$CO/tests/bin/"
# The dispatcher's child env drops TEST_LANES_LOAD_PROBE_CMD, so the copy's probe lib sets it.
ls2_idle_probe "$TMPD/probe"
STUB="$TMPD/probe/counted-probe.sh"
cat >"$STUB" <<STUBSH
#!/usr/bin/env bash
printf 'called\n' >>'$PROBE_CALLS'
RUN_ALL_CACHE_DIR='$LANE_STATE' exec bash '$LS2_IDLE_PROBE'
STUBSH
chmod +x "$STUB"
printf "\nTEST_LANES_LOAD_PROBE_CMD='%s'\n" "$STUB" >>"$CO/bin/lib/test-host-load-probe.sh"
# The runner's root decoy lists the checkout's tracked files.
git -C "$CO" add -A >/dev/null 2>&1
DISPATCH_JS="$CO/bin/worker-dispatch.js"

# --- fixture repo: test files + the harness they source; no runner copy (the shared one runs) ---
FIX="$TMPD/fixrepo"
mkdir -p "$FIX/tests/bin"
harness_git_init "$FIX"
cp -r "$SCRIPT_CHECKOUT_ROOT/tests/lib" "$FIX/tests/lib"
# The harness copy's root decoy reads the retired names from this file; it is not run here.
cp "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2561-root-names-residue.sh" "$FIX/tests/bin/"
RUNNER_LOG="$TMPD/runner.out"

# The fixture's own frontmatter is printed, not spelled at line start (one header per file).
printf '#!/usr/bin/env bash\n# %s: tests/lib/harness.sh\n# %s: fixture, scope:issue-specific\n' Tests Tags >"$FIX/tests/bin/mixed-bash.sh"
cat >>"$FIX/tests/bin/mixed-bash.sh" <<'BASHFIX'
. "$(dirname "${BASH_SOURCE[0]}")/../lib/harness.sh"
BASHFIX
# While this file runs, its run-all holds a lane: record the owner, and give the heartbeat's
# first load tick time to reach the probe before the run ends.
cat >>"$FIX/tests/bin/mixed-bash.sh" <<WITNESS
cat '$LANE_STATE'/slots/lane.*/owner >'$LANE_SEEN' 2>/dev/null
for _ in {1..100}; do [ -s '$PROBE_CALLS' ] && break; sleep 0.1; done
WITNESS
cat >>"$FIX/tests/bin/mixed-bash.sh" <<'BASHFIX'
case_begin "mixed-bash-case" "tests/lib/harness.sh"
assert_eq "$(printf 'a%s' b)" "ab"
case_end
exit $((FAIL > 0 ? 1 : 0))
BASHFIX
cat >"$FIX/tests/bin/mixed.test.js" <<'JSFIX'
const test = require("node:test");
const assert = require("node:assert");
test("mixed js adds", () => { assert.strictEqual(1 + 1, 2); });
JSFIX
cat >"$FIX/tests/bin/broken.test.js" <<'JSFIX'
const test = require("node:test");
const assert = require("node:assert");
test("mixed js breaks", () => { assert.strictEqual(1 + 1, 3); });
JSFIX
# #2473: the worker refuses a target without a tests section, so the fixture commits one.
printf '%s\n' '{"tests":{"dir":"tests","categorization":"by-target","categories":[{"dir":"bin","covers":["bin"]}],"supportDirs":["_archive","lib"],"testHarness":"on","caseMarker":"on"}}' >"$FIX/.agents.json"
git -C "$FIX" add -A >/dev/null 2>&1
git -C "$FIX" -c user.name=t -c user.email=t@example.com commit -q --no-verify -m fixture >/dev/null 2>&1
FIXN="$(np "$FIX")"

DOUT=""
DRC=0
# dispatch <name> <selection-json-items> — one worker call over the fixture, 180 s budget.
dispatch() {
  local pfile="$WORKFLOW_STATE_DIR/mixed-run-$1.control/worker-test-runner.json"
  mkdir -p "${pfile%/*}"
  printf '{"cwd":"%s","test_args":[%s],"timeout_seconds":180,"lanes":1}' "$FIXN" "$2" >"$pfile"
  DRC=0
  DOUT="$(run_with_timeout 200 node "$(np "$DISPATCH_JS")" test-runner "$FIXN" "$(np "$pfile")" 2>&1)" || DRC=$?
}
# run_shared <file>... — the shared runner as the worker starts it (cwd and RUN_ALL_TARGET_ROOT =
# fixture); its full stdout goes to RUNNER_LOG, since log_tail drops PASS case lines by contract.
run_shared() {
  (cd "$FIX" && RUN_ALL_TARGET_ROOT="$FIXN" run_with_timeout 200 bash "$CO/tests/run-all.sh" --lanes 1 "$@") >"$RUNNER_LOG" 2>&1
}
yaml_field() { printf '%s\n' "$DOUT" | sed -n "s/^$1: //p" | head -1; }
# Only the value is read back: a raw contract line in this file's stdout would be read by run-all.
contract_value() { printf '%s\n' "$DOUT" | sed -n 's/^RUN_CONTRACT: //p' | head -1; }
has_line() { grep -qE "$2" "$1" 2>/dev/null && echo 1 || echo 0; }
show_out() { printf '%s\n' "$1" | tail -n 30 | sed 's/^/    | /'; }

dispatch green '"tests/bin/mixed-bash.sh","tests/bin/mixed.test.js"'

case_begin "mixed-bash-and-node-pass-through-worker" "bin/worker-dispatch/workers/test-runner.js"
assert_eq "status=$(yaml_field status) rc=$DRC" "status=pass rc=0"
assert_eq "contract=$(contract_value)" "contract=PASS=2 FAIL=0 SKIP=0 EXECUTED=2 UNRUNNABLE=0 TIMEOUT=0"
[ "$(yaml_field status)" = "pass" ] || show_out "$DOUT"
case_end

# Read before run_shared, which writes the same two witness files.
case_begin "dispatched-run-takes-host-lanes-with-stub-probe" "tests/run-all.sh"
assert_eq "lane-held=$(has_line "$LANE_SEEN" '^kind=run-all$')" "lane-held=1"
assert_eq "stub-probe-called=$(has_line "$PROBE_CALLS" '^called$')" "stub-probe-called=1"
case_end

run_shared tests/bin/mixed-bash.sh tests/bin/mixed.test.js
case_begin "node-file-runs-through-its-wrapper" "bin/lib/test-wrappers/node.js"
assert_eq "js-case-line=$(has_line "$RUNNER_LOG" '^PASS [^ ]*mixed\.test\.js::.*mixed js adds')" "js-case-line=1"
case_end

case_begin "runner-emits-both-languages-case-lines" "tests/run-all.sh"
assert_eq "bash-case-line=$(has_line "$RUNNER_LOG" '^PASS [^ ]*mixed-bash\.sh::mixed-bash-case target=tests/lib/harness\.sh$')" "bash-case-line=1"
assert_eq "bash-file-line=$(has_line "$RUNNER_LOG" '^PASS: .*mixed-bash\.sh$')" "bash-file-line=1"
assert_eq "js-file-line=$(has_line "$RUNNER_LOG" '^PASS: .*mixed\.test\.js$')" "js-file-line=1"
case_end

dispatch red '"tests/bin/mixed-bash.sh","tests/bin/broken.test.js"'

case_begin "failing-node-file-fails-the-mixed-run" "bin/worker-dispatch/workers/test-runner.js"
assert_eq "red status=$(yaml_field status) exit_code=$(yaml_field exit_code)" "red status=fail exit_code=1"
assert_eq "red contract=$(contract_value)" "red contract=PASS=1 FAIL=1 SKIP=0 EXECUTED=2 UNRUNNABLE=0 TIMEOUT=0"
FT=0
printf '%s\n' "$DOUT" | grep -qE '^  - .*broken\.test\.js' && FT=1
assert_eq "red failing_tests names broken.test.js=$FT" "red failing_tests names broken.test.js=1"
[ "$FT" = "1" ] || show_out "$DOUT"
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
exit $((FAIL > 0 ? 1 : 0))
