# shellcheck shell=bash
# tests/hooks/feature-1665-run-outcome/common.sh
# Tests: hooks/workflow-run-tests/outcome.js, hooks/workflow-run-tests.js
# Tags: workflow, run-tests, run-outcome, helpers, TL1, TL2, scope:issue-specific
#
# Shared helpers + fixture isolation of feature-1665-run-outcome.sh and its split-off
# -unrunnable-contract.sh and -legacy-and-accept.sh; sourced before any case group.

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; [ -n "${2:-}" ] && echo "    detail: $2"; FAIL=$((FAIL + 1)); return 0; }

assert_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then pass "$name"
    else fail "$name" "want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; fi
}
assert_ne() {
    local name="$1" unwanted="$2" got="$3"
    if [ "$unwanted" != "$got" ]; then pass "$name"
    else fail "$name" "must-not-be=$(printf '%q' "$unwanted") got=$(printf '%q' "$got")"; fi
}
assert_contains() {
    local name="$1" needle="$2" hay="$3"
    case "$hay" in
        *"$needle"*) pass "$name" ;;
        *) fail "$name" "missing=$(printf '%q' "$needle") in=$(printf '%q' "$hay")" ;;
    esac
}

# rules/test.md: every test run is wrapped in a timeout so a hang cannot block
# the suite. 120s is the repo default; individual node invocations get 30s.
run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then timeout "$secs" "$@"
    else perl -e 'alarm shift; exec @ARGV' "$secs" "$@"; fi
}

_COMMON_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
# Node on Windows cannot require() a Git Bash /c/... path (it maps to C:\c\...).
nodepath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }
AGENTS_WIN="$(nodepath "$_COMMON_SCRIPT_CHECKOUT_ROOT")"

RUN_TESTS_HOOK="$_COMMON_SCRIPT_CHECKOUT_ROOT/hooks/workflow-run-tests.js"
OUTCOME_JS="$AGENTS_WIN/hooks/workflow-run-tests/outcome.js"
EXEC_MODEL_JS="$AGENTS_WIN/hooks/workflow-run-tests/exec-model.js"
WD_WRITE_JS="$AGENTS_WIN/hooks/enforce-worktree/worker-dispatch-write.js"
PROBE_JS="$(nodepath "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)")/lib-outcome-probe.js"

TMPD="$(mktemp -d 2>/dev/null || echo "${TMPDIR:-/tmp}/f1665-ro-$$")"
mkdir -p "$TMPD"
trap 'rm -rf "$TMPD"' EXIT

# Fixture isolation (rules/test/fixture-isolation.md): DUAL-PIN the workflow dir
# and the plans dir — pinning only WORKFLOW_STATE_DIR routes hook state into the
# fixture while a supervisor emitter on the same path still appends to the
# developer's real ~/.workflow-plans. Clear the inherited live session ids so a
# hook can never resolve, and mutate, the session running this suite. Exported
# once here so every child `node` inherits both.
export WORKFLOW_STATE_DIR="$TMPD/workflow-state"
export WORKFLOW_PLANS_DIR="$TMPD/workflow-plans"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR"
unset CLAUDE_CODE_SESSION_ID

# Neutral fixture repo: hooks that shell out to git must not resolve the real
# worktree. core.hooksPath is disabled so the installed pre-commit hook cannot
# fire inside it.
FIXTURE_REPO="$TMPD/repo"
mkdir -p "$FIXTURE_REPO"
( cd "$FIXTURE_REPO" && git init -q . >/dev/null 2>&1 \
    && git config core.hooksPath /dev/null >/dev/null 2>&1 ) || true

# --- outcome.js probe (TL1) -------------------------------------------------
# probe <mode> <json-input> → the module's answer as a printable string.
# Modes: resolve | trusted | parse | values (see lib-outcome-probe.js).
# Prints ERR:<reason> when outcome.js is missing or does not export the entry —
# which is the EXPECTED RED signal before the module lands.
probe() {
    run_with_timeout 30 node "$PROBE_JS" "$AGENTS_WIN" "$1" "$2" 2>/dev/null \
        || echo "ERR:probe-crashed"
}

# --- real-hook drivers (TL2) ------------------------------------------------

# hook_payload <command> <exit_code> <stdout> <sid> <cwd> → PostToolUse JSON
hook_payload() {
    run_with_timeout 30 node -e '
const payload = {
  tool_name: "Bash",
  tool_input: { command: process.argv[1], cwd: process.argv[5] },
  tool_response: { exit_code: parseInt(process.argv[2], 10), stdout: process.argv[3] },
  session_id: process.argv[4]
};
process.stdout.write(JSON.stringify(payload));
' "$1" "$2" "$3" "$4" "$5" 2>/dev/null
}

# drive_hook <command> <exit_code> <sid> <stdout> [<entry-js>] → hook stdout JSON
# entry-js defaults to the hook itself; i-identity-throw.sh passes a wrapper that
# pre-poisons the provenance-identity module in the require cache.
drive_hook() {
    local entry="${5:-$RUN_TESTS_HOOK}"
    printf '%s' "$(hook_payload "$1" "$2" "$4" "$3" "$AGENTS_WIN")" \
        | run_with_timeout 30 node "$entry" 2>/dev/null || true
}

# _wd_payload <contract-line-or-empty> <status> <exit_code> → emit.js's rendered worker payload.
# The log tail carries NO `RUN_CONTRACT:` line: #1902's stdoutAttributed() counts contract lines over
# the WHOLE stdout, so one there makes the payload unattributable (f-log-tail-scope.sh tests that).
_wd_payload() {
    if [ -n "$1" ]; then printf '%s\n' "$1"; fi
    printf 'status: %s\nexit_code: %s\nduration_seconds: 4\n' "$2" "$3"
    printf "summary: 'worker run'\nfailing_tests: []\nlog_tail: |\n  PASS: alpha\n  PASS: beta\n"
}

# hook_message_text <hook-stdout-json> → systemMessage, then a newline and the
# hookSpecificOutput.additionalContext when there is one; (none) with no systemMessage.
# A demotion shows only its head in systemMessage; the guidance is in additionalContext.
hook_message_text() {
    run_with_timeout 30 node -e '
let o = null;
try { o = JSON.parse(process.argv[1]); } catch (e) {}
const head = o && typeof o.systemMessage === "string" ? o.systemMessage : null;
const h = o && o.hookSpecificOutput;
const ctx = h && typeof h.additionalContext === "string" ? h.additionalContext : "";
process.stdout.write(head === null ? "(none)" : (ctx ? `${head}\n${ctx}` : head));
' "$1" 2>/dev/null || echo "(none)"
}

# assert_green_status <name> <sid> <hook-stdout-json> — a green run completes run_tests, or is held
# pending by run-parts-open: the worker route's selection is unknown (#3063), so a lone green part
# holds the merge window open. Any other status or reason fails.
assert_green_status() {
    local st msg
    st="$(step_field "$2" run_tests status)"
    msg="$(hook_message_text "$3")"
    if [ "$st" = "complete" ]; then pass "$1"
    elif [ "$st" = "pending" ] && case "$msg" in *"(run-parts-open)"*) true ;; *) false ;; esac; then
        pass "$1 (held by run-parts-open: selection unknown)"
    else fail "$1" "status=$st message=$(printf '%q' "$msg")"; fi
}

# --- state readers ----------------------------------------------------------

# _state_get <sid> <key> <default> → what readState() answers for the key. One node run dumps
# every answer for the sid as <RS>key=value<US>; it runs again only when the state file changed.
_STATE_RS=$'\x1e' _STATE_US=$'\x1f'
_state_get() {
    local f="$WORKFLOW_STATE_DIR/$1.json" d="$TMPD/dump-$1" all mark="$_STATE_RS$2="
    [ -f "$f" ] || { printf '%s' "$3"; return 0; }
    if [ ! -f "$d.src" ] || [ "$(<"$f")" != "$(<"$d.src")" ]; then
        run_with_timeout 30 node -e '
const fs = require("fs");
const [agents, sid, src, dump] = process.argv.slice(1);
const rec = {};
const raw = fs.readFileSync(src);
const s = require(agents + "/hooks/workflow-state").readState(sid);
for (const [step, e] of Object.entries((s && s.steps) || {})) {
  for (const [k, v] of Object.entries(e || {})) if (v !== undefined && v !== null) rec[step + "." + k] = v;
}
const evs = s && Array.isArray(s.events) ? s.events : [];
for (const e of evs) if (e && e.kind === "step_annotation") rec["prov:" + e.step + "." + e.key] = e.provenance;
rec.events = evs.length;
// run_parts holds null-prototype objects, which String() cannot convert.
const text = (v) => { try { return String(v); } catch { return JSON.stringify(v); } };
fs.writeFileSync(dump + ".txt", Object.entries(rec).map(([k, v]) => "\x1e" + k + "=" + text(v) + "\x1f").join(""));
fs.writeFileSync(dump + ".src", raw);
' "$AGENTS_WIN" "$1" "$(nodepath "$f")" "$(nodepath "$d")" 2>/dev/null || { printf '%s' "$3"; return 0; }
    fi
    all="$(<"$d.txt")"
    case "$all" in
        *"$mark"*) all="${all#*"$mark"}"; printf '%s' "${all%%"$_STATE_US"*}" ;;
        *) printf '%s' "$3" ;;
    esac
}

# step_field <sid> <step> <field> → value | (absent)
# A tombstoned (null-valued) annotation disappears from the projection, so
# `(absent)` is exactly what "outcome cleared" looks like on disk.
step_field() { _state_get "$1" "$2.$3" "(absent)"; }

# annotation_provenance <sid> <step> <key> → provenance of the LAST such
# annotation event | (absent). Provenance lives on the event, not the projection.
annotation_provenance() { _state_get "$1" "prov:$2.$3" "(absent)"; }

# event_count <sid> → integer count of recorded events (0 when no state file).
event_count() { _state_get "$1" events 0; }

# seed_step <sid> <step> <status> [<annotation-key> <annotation-value>]
# `write_tests complete` on a fresh sid is the common base: marked once, then copied per sid.
seed_step() {
    local f="$WORKFLOW_STATE_DIR/$1.json" base="$TMPD/seed-base.json" text
    if [ "$2:$3:${4:-}" = "write_tests:complete:" ] && [ ! -e "$f" ]; then
        if [ ! -f "$base" ]; then
            _mark_step f1665-seed write_tests complete
            mv "$WORKFLOW_STATE_DIR/f1665-seed.json" "$base"
        fi
        text="$(<"$base")"
        printf '%s\n' "${text//f1665-seed/$1}" >"$f"
        return 0
    fi
    _mark_step "$@"
}
_mark_step() {
    run_with_timeout 30 node -e '
const extra = {};
if (process.argv[5]) extra[process.argv[5]] = process.argv[6];
require(process.argv[1] + "/hooks/workflow-state")
  .markStep(process.argv[2], process.argv[3], process.argv[4], extra);
' "$AGENTS_WIN" "$1" "$2" "$3" "${4:-}" "${5:-}" >/dev/null 2>&1 || true
}

# --- canonical commands -----------------------------------------------------
# Real paths in THIS repo, so provenance-identity.js's filesystem check verifies
# them. Nothing here attacks emitter identity — the outcome axis is under test.
RUNALL_CMD="bash $AGENTS_WIN/tests/run-all.sh"
DISPATCH_CMD="node $AGENTS_WIN/bin/worker-dispatch.js test-runner $AGENTS_WIN $TMPD/s.control/worker-test-runner.json"
