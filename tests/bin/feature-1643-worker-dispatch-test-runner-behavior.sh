#!/usr/bin/env bash
# tests/bin/feature-1643-worker-dispatch-test-runner-behavior.sh
# Tests: bin/worker-dispatch/workers/test-runner.js, bin/worker-dispatch.js
# Tags: worker-dispatch, test-runner, status-derivation, parser, bounds, table-driven, TL2, scope:issue-specific

# Issue #1643 — the test-runner worker's status, failing-test list (uncapped
# since #2431) and bounded log tail carry the right values, not just the right shape.
# The suite process is canned via tests/feature-1643-worker-dispatch-lib/spawn-stub.js.

# TL3 gap: real tests/run-all.sh output-format drift and a real OS-level timeout
# kill; covered by tests/bin/TL3-worker-dispatch-run-tests.sh and the
# WORKFLOW_USER_VERIFIED preflight (bin/check-verification-gate.sh skill-orchestration).

set -u

if command -v timeout >/dev/null 2>&1 && [ -z "${_WD1643_TR_INNER:-}" ]; then
    _WD1643_TR_INNER=1 timeout 420 bash "$0" "$@"
    exit $?
fi

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DISPATCH_JS="$SCRIPT_CHECKOUT_ROOT/bin/worker-dispatch.js"
PRELOAD="$SCRIPT_CHECKOUT_ROOT/tests/feature-1643-worker-dispatch-lib/spawn-stub.js"
nodepath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }

PASS=0
FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; [ -n "${2:-}" ] && echo "    detail: $2"; FAIL=$((FAIL + 1)); }
assert_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then pass "$name"
    else fail "$name" "want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; fi
}
assert_has() {
    local name="$1" needle="$2" hay="$3"
    case "$hay" in
        *"$needle"*) pass "$name" ;;
        *) fail "$name" "want substring '$needle' in '$hay'" ;;
    esac
}
run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then timeout "$secs" "$@"
    else perl -e 'alarm shift; exec @ARGV' "$secs" "$@"; fi
}

# --- ambient sanitization (M-ambient), self-contained ------------------------

# The five RUN_ALL_* / FEATURE_644_PHASE knobs all change what the suite does,
# so a value inherited from the developer's shell could rewrite these verdicts.

# CAVEAT: GNU `env` stops parsing options at the first NAME=VALUE, so every
# `-u NAME` flag must precede every pass-through assignment. The array below is
# always splatted FIRST for exactly that reason; senv() is the same rule for
# call sites that do not already build an `env` invocation of their own.
AMBIENT_ENV_FLAGS=(-u TEST_MAX_LANES_PER_HOST -u RUN_ALL_DEADLINE -u RUN_ALL_PROGRESS -u RUN_ALL_REAP -u FEATURE_644_PHASE)
AMBIENT_VARS="TEST_MAX_LANES_PER_HOST RUN_ALL_DEADLINE RUN_ALL_PROGRESS RUN_ALL_REAP FEATURE_644_PHASE"
AMBIENT_HOSTILE=(TEST_MAX_LANES_PER_HOST=99 RUN_ALL_DEADLINE=1 RUN_ALL_PROGRESS=verbose RUN_ALL_REAP=off FEATURE_644_PHASE=6)
senv() { env "${AMBIENT_ENV_FLAGS[@]}" "$@"; }
unset TEST_MAX_LANES_PER_HOST RUN_ALL_DEADLINE RUN_ALL_PROGRESS RUN_ALL_REAP FEATURE_644_PHASE
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
for _v in TEST_MAX_JOBS_PER_RUN TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_MAINTENANCE; do AMBIENT_ENV_FLAGS+=(-u "$_v"); AMBIENT_VARS+=" $_v"; unset "$_v"; done
AMBIENT_HOSTILE+=(TEST_MAX_JOBS_PER_RUN=99 TEST_MAX_JOBS_PER_HOST=99)
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---

if [ ! -f "$DISPATCH_JS" ] || [ ! -f "$PRELOAD" ]; then
    fail "0: fixture prerequisites missing" "dispatcher=$DISPATCH_JS stub=$PRELOAD"
    echo ""
    echo "Total: PASS=$PASS FAIL=$FAIL"
    exit 1
fi

TMPD="$(mktemp -d 2>/dev/null || echo "${TMPDIR:-/tmp}/wd-tr-$$")"
mkdir -p "$TMPD"
trap 'rm -rf "$TMPD"' EXIT

mk_repo() {
    local d="$1"
    mkdir -p "$d"
    git -C "$d" init -q -b main
    git -C "$d" config user.email "test@example.com"
    git -C "$d" config user.name "Test"
    git -C "$d" config core.hooksPath /dev/null
    echo init > "$d/README.md"
    git -C "$d" add README.md >/dev/null 2>&1
    git -C "$d" commit -q --no-verify -m initial >/dev/null 2>&1
}

MAIN_RAW="$TMPD/mainrepo"; mk_repo "$MAIN_RAW"; mkdir -p "$MAIN_RAW/tests"
printf '#!/usr/bin/env bash\nexit 0\n' > "$MAIN_RAW/tests/run-all.sh"
printf '%s\n' '{"tests":{"dir":"tests","categorization":"flat","testHarness":"off","caseMarker":"off"}}' > "$MAIN_RAW/.agents.json"
# Second repo deliberately WITHOUT .agents.json — the runner-error branch (#2473: an
# uninitialized target stops before any script lookup or spawn).
BARE_RAW="$TMPD/barerepo"; mk_repo "$BARE_RAW"

PLANS_RAW="$TMPD/plans"; mkdir -p "$PLANS_RAW"
WF_PIN="$(nodepath "$TMPD/wf")"; mkdir -p "$TMPD/wf"   # #2558: worker logs live under the workflow dir
MAIN="$(nodepath "$MAIN_RAW")"
BARE="$(nodepath "$BARE_RAW")"
PLANS="$(nodepath "$PLANS_RAW")"
CANNED="$TMPD/canned.json"
CALLLOG="$TMPD/calls.jsonl"

DOUT=""; DRC=0
# write_payload <label> <json> — one-shot, and test-runner takes only a sequence in the name:
# the file count gives each payload a new one; <label> names the row for the reader.
write_payload() { local d="$TMPD/wf/wd-fixture.control" p; mkdir -p "$d"; p="$d/worker-test-runner-$(ls "$d" | wc -l | tr -d ' ').json"; printf '%s' "$2" > "$p"; nodepath "$p"; }
field_of() {
    local v
    v="$(printf '%s\n' "$DOUT" | sed -n "s/^$1: //p" | head -1)"
    v="${v%\'}"; v="${v#\'}"
    printf '%s' "$v"
}
# Rules JSON is built by node so multi-line stdout survives intact.
dispatch_tr() {
    local root="$1" pfile="$2"
    : > "$CALLLOG"
    DRC=0
    DOUT="$(run_with_timeout 90 env "${AMBIENT_ENV_FLAGS[@]}" -u CLAUDE_CODE_SESSION_ID "WORKFLOW_PLANS_DIR=$PLANS" "WORKFLOW_STATE_DIR=$WF_PIN" \
        "WD_SPAWN_MODULE=$(nodepath "$SCRIPT_CHECKOUT_ROOT/bin/worker-dispatch/spawn.js")" \
        "WD_CANNED=$(nodepath "$CANNED")" \
        "WD_CALL_LOG=$(nodepath "$CALLLOG")" \
        node -r "$(nodepath "$PRELOAD")" "$(nodepath "$DISPATCH_JS")" test-runner "$root" "$pfile" 2>/dev/null)" || DRC=$?
}
# set_run <exit-status> <line>... — writes the canned suite output.
set_run() {
    local status="$1"; shift
    node -e '
const fs=require("fs");
const status=Number(process.argv[2]);
const stdout=process.argv.slice(3).join("\n")+"\n";
fs.writeFileSync(process.argv[1], JSON.stringify([{status, stdout}]));
' "$(nodepath "$CANNED")" "$status" "$@"
}
set_timeout_run() {
    printf '%s' '[{"timedOut":true,"status":null,"stdout":"partial output line\n"}]' > "$CANNED"
}
tail_lines() { printf '%s\n' "$DOUT" | sed -n '/^log_tail: |$/,$p' | tail -n +2 | grep -c '' | tr -d ' '; }
failing_count() { printf '%s\n' "$DOUT" | grep -c '^  - ' | tr -d ' '; }

main_payload() { write_payload tr-main "{\"cwd\":\"$MAIN\",\"timeout_seconds\":30}"; }

# ===========================================================================
# Group 1 — status derivation
# ===========================================================================
group_pass() {
    set_run 0 "Results: PASS=3  FAIL=0  SKIP=1"
    dispatch_tr "$MAIN" "$(main_payload)"
    assert_eq "pass/exit0" "0" "$DRC"
    assert_eq "pass/status" "pass" "$(field_of status)"
    assert_eq "pass/exit-code" "0" "$(field_of exit_code)"
    # The worker reports what the suite itself said, not a re-count of its own.
    assert_eq "pass/summary-carries-the-results-tally" "PASS=3 FAIL=0 SKIP=1" "$(field_of summary)"
    assert_eq "pass/failing-tests-empty" "[]" "$(field_of failing_tests)"
}

group_fail() {
    set_run 1 "FAIL: tests/alpha.sh (exit 1)" "FAIL: tests/beta.sh (exit 3)" "Results: PASS=1  FAIL=2  SKIP=0"
    dispatch_tr "$MAIN" "$(main_payload)"
    assert_eq "fail/exit0" "0" "$DRC"
    assert_eq "fail/status" "fail" "$(field_of status)"
    assert_eq "fail/exit-code" "1" "$(field_of exit_code)"
    assert_eq "fail/failing-tests-listed" "2" "$(failing_count)"
    assert_has "fail/names-the-first-suite" "tests/alpha.sh" "$DOUT"
    assert_has "fail/names-the-second-suite" "tests/beta.sh" "$DOUT"
}

# A failing suite that yields no parseable FAIL lines must SAY so — a bare
# `failing_tests: []` next to `status: fail` reads as "nothing failed".
group_parse_degraded() {
    set_run 1 "something went wrong" "Results: PASS=0  FAIL=1  SKIP=0"
    dispatch_tr "$MAIN" "$(main_payload)"
    assert_eq "degraded/status" "fail" "$(field_of status)"
    assert_eq "degraded/failing-tests-empty" "[]" "$(field_of failing_tests)"
    assert_has "degraded/summary-explains-the-empty-list" "parse-degraded" "$(field_of summary)"
}

group_timeout() {
    local p
    p="$(write_payload tr-to "{\"cwd\":\"$MAIN\",\"timeout_seconds\":7}")"
    set_timeout_run
    dispatch_tr "$MAIN" "$p"
    assert_eq "timeout/exit0" "0" "$DRC"
    assert_eq "timeout/status" "timeout" "$(field_of status)"
    assert_eq "timeout/exit-code-is-minus-one" "-1" "$(field_of exit_code)"
    assert_has "timeout/summary-names-the-budget" "7s budget" "$(field_of summary)"
}

group_runner_error() {
    local p
    p="$(write_payload tr-bare "{\"cwd\":\"$BARE\",\"timeout_seconds\":30}")"
    set_run 0 "never reached"
    dispatch_tr "$BARE" "$p"
    assert_eq "runnererr/exit0" "0" "$DRC"
    assert_eq "runnererr/status" "runner-error" "$(field_of status)"
    assert_eq "runnererr/exit-code-is-minus-one" "-1" "$(field_of exit_code)"
    assert_has "runnererr/summary-names-the-missing-settings" ".agents.json tests section missing — run /migrate" "$(field_of summary)"
    # Nothing may be spawned when the target has no tests section.
    assert_eq "runnererr/no-process-started" "0" "$(grep -c '' "$CALLLOG" | tr -d ' ')"
}

# ===========================================================================
# Group 2 — log tail is bounded; the failing-test list is not (#2431)
# ===========================================================================
group_bounds() {
    local args=() i
    for i in $(seq 1 15); do args+=("FAIL: tests/s$i.sh (exit 1)"); done
    for i in $(seq 1 100); do args+=("log line $i"); done
    args+=("PASS tests/a b/x.sh::spaced-2501" "Results: PASS=0  FAIL=15  SKIP=0")
    set_run 1 "${args[@]}"
    dispatch_tr "$MAIN" "$(main_payload)"
    assert_eq "bounds/spaced-path-case-line-dropped" "0" "$(printf '%s\n' "$DOUT" | grep -c 'spaced-2501')"
    assert_eq "bounds/status" "fail" "$(field_of status)"
    assert_eq "bounds/failing-tests-uncapped-all-15-kept" "15" "$(failing_count)"
    assert_eq "bounds/log-tail-capped-at-40" "40" "$(tail_lines)"
    # The tail is the END of the output, so the Results line must be in it and
    # the very first log line must not.
    assert_has "bounds/tail-keeps-the-last-lines" "Results: PASS=0  FAIL=15  SKIP=0" "$DOUT"
    if printf '%s\n' "$DOUT" | grep -qE '^  log line 1$'; then
        fail "bounds/tail-drops-the-oldest-lines" "line 1 of 100 survived a 40-line tail"
    else
        pass "bounds/tail-drops-the-oldest-lines"
    fi
}

# ===========================================================================
# Group 3 — test_args reach the suite verbatim, behind the worker's own lead argv
# ===========================================================================

# The worker owns two argv positions of its own (#1832): a `--deadline` derived
# from the caller's timeout budget, so the suite gives up before the worker does,
# and an optional `--lanes <n>` from the `lanes` payload field. Both sit AHEAD of
# test_args, which still reach the suite byte-for-byte and in order.
argv_of() {
    node -e '
const fs=require("fs");
let raw="";
try { raw=fs.readFileSync(process.argv[1],"utf8").trim(); } catch (e) { raw=""; }
if (raw === "") { process.stdout.write("(no spawn recorded)"); process.exit(0); }
let r=null;
try { r=JSON.parse(raw.split("\n")[0]); } catch (e) { r=null; }
process.stdout.write(r && Array.isArray(r.args) ? r.args.join(" ") : "(unparseable call log)");
' "$(nodepath "$CALLLOG")"
}

group_test_args() {
    local p
    p="$(write_payload tr-args "{\"cwd\":\"$MAIN\",\"test_args\":[\"tests/one.sh\",\"tests/two.sh\"],\"timeout_seconds\":30}")"
    set_run 0 "Results: PASS=2  FAIL=0  SKIP=0"
    dispatch_tr "$MAIN" "$p"
    assert_eq "args/status" "pass" "$(field_of status)"
    # max(30, 30 - 5) — the floor wins here, which is the point of having one.
    assert_eq "args/passed-through-verbatim" "--deadline 30 tests/one.sh tests/two.sh" \
        "$(argv_of)"
    assert_eq "args/script-is-run-all-shared" "runAllShared" \
        "$(node -e '
const fs=require("fs");
const r=JSON.parse(fs.readFileSync(process.argv[1],"utf8").trim().split("\n")[0]);
process.stdout.write(String(r.script));
' "$(nodepath "$CALLLOG")")"

    p="$(write_payload tr-lanes "{\"cwd\":\"$MAIN\",\"test_args\":[\"tests/one.sh\"],\"timeout_seconds\":30,\"lanes\":1}")"
    set_run 0 "Results: PASS=1  FAIL=0  SKIP=0"
    dispatch_tr "$MAIN" "$p"
    assert_eq "args/lanes-becomes-lanes-flag" "--deadline 30 --lanes 1 tests/one.sh" "$(argv_of)"
}

# ===========================================================================
# Group 3b — argv boundaries survive the worker -> spawn hop byte-exactly
# ===========================================================================

# WHY (CPR-WPH): argv_of() joins the array with a space, so it cannot tell
# ["a b"] from ["a","b"] — exactly the confusion a spaced test_args entry
# causes. This group reads it element-wise (`argc=` plus one `argv[i]=<value>`
# line each), so a torn or merged boundary changes the recorded text. And spawn
# is shell:false: a glob, `$(...)`, a backtick or a `;` chain must arrive as the
# literal characters the caller wrote, never re-expanded on the way through.
argv_records() {
    node -e '
const fs=require("fs");
let raw="";
try { raw=fs.readFileSync(process.argv[1],"utf8").trim(); } catch (e) { raw=""; }
if (raw === "") { process.stdout.write("(no spawn recorded)"); process.exit(0); }
let r=null;
try { r=JSON.parse(raw.split("\n")[0]); } catch (e) { r=null; }
if (!r || !Array.isArray(r.args)) { process.stdout.write("(unparseable call log)"); process.exit(0); }
const n=Number(process.argv[2]);
const a=(n < 0) ? r.args : r.args.slice(Math.max(0, r.args.length - n));
process.stdout.write(["argc="+a.length].concat(a.map((v,i)=>"argv["+i+"]="+v)).join("\n"));
' "$(nodepath "$CALLLOG")" "$1"
}

# argv_block <~~-joined list> — expected record text from a table cell. `{SP}`
# is a literal space, so no cell relies on edge whitespace surviving the trim.
argv_block() {
    local rest="$1" item n=0 out=""
    WANT_N=0; WANT_BLOCK="argc=0"
    while :; do
        case "$rest" in
            *"~~"*) item="${rest%%~~*}"; rest="${rest#*~~}" ;;
            *) item="$rest"; rest="" ;;
        esac
        item="${item//\{SP\}/ }"
        out="$out
argv[$n]=$item"
        n=$((n + 1))
        [ -z "$rest" ] && break
    done
    WANT_N="$n"
    WANT_BLOCK="argc=$n$out"
}

group_argv_boundaries() {
    local name json want p got i=0
    while IFS='|' read -r name json want; do
        [ -z "${name// /}" ] && continue
        case "$name" in \#*) continue ;; esac
        name="${name//[[:space:]]/}"
        json="$(printf '%s' "$json" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"
        want="$(printf '%s' "$want" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"
        argv_block "$want"
        i=$((i + 1))
        p="$(write_payload "tr-argv-$i" \
            "{\"cwd\":\"$MAIN\",\"test_args\":$json,\"timeout_seconds\":30}")"
        set_run 0 "Results: PASS=1  FAIL=0  SKIP=0"
        dispatch_tr "$MAIN" "$p"
        got="$(argv_records "$WANT_N")"
        assert_eq "argv/$name" "$WANT_BLOCK" "$got"
    done <<'TABLE'
space-in-filename    | ["tests/with space.sh"]                 | tests/with space.sh
space-in-dirname     | ["tests/dir with space/inner.sh"]       | tests/dir with space/inner.sh
two-separate-args    | ["tests/a.sh","tests/b.sh"]             | tests/a.sh~~tests/b.sh
adjacent-spaced-args | ["tests/a b.sh","tests/c d.sh"]         | tests/a b.sh~~tests/c d.sh
glob-stays-literal   | ["tests/multi-*.sh"]                    | tests/multi-*.sh
bare-star-literal    | ["*"]                                   | *
leading-space-arg    | [" tests/a.sh"]                         | {SP}tests/a.sh
trailing-space-arg   | ["tests/a.sh "]                         | tests/a.sh{SP}
cmdsubst-inert       | ["$(touch INJ_WD_A)"]                   | $(touch INJ_WD_A)
backtick-inert       | ["`touch INJ_WD_B`"]                    | `touch INJ_WD_B`
semicolon-chain      | ["tests/a.sh; touch INJ_WD_C"]          | tests/a.sh; touch INJ_WD_C
quote-inside-arg     | ["tests/it's here.sh"]                  | tests/it's here.sh
TABLE

    # The rows above read only the TAIL, staying honest about boundaries while
    # the worker's lead argv is still missing. This one pins the WHOLE array:
    # red until `--deadline` is prepended (#1832), and the row that catches a
    # lead which mangles the caller's arguments while inserting its own.
    p="$(write_payload tr-argv-full \
        "{\"cwd\":\"$MAIN\",\"test_args\":[\"tests/with space.sh\"],\"timeout_seconds\":30}")"
    set_run 0 "Results: PASS=1  FAIL=0  SKIP=0"
    dispatch_tr "$MAIN" "$p"
    assert_eq "argv/full-array-including-lead" \
        "argc=3
argv[0]=--deadline
argv[1]=30
argv[2]=tests/with space.sh" "$(argv_records -1)"

    # An EMPTY element never reaches argv: capability.js's rel-path-arg[] refuses
    # it before the worker is entered, so that boundary is settled upstream.
    p="$(write_payload tr-argv-empty \
        "{\"cwd\":\"$MAIN\",\"test_args\":[\"tests/a.sh\",\"\"],\"timeout_seconds\":30}")"
    set_run 0 "Results: PASS=1  FAIL=0  SKIP=0"
    dispatch_tr "$MAIN" "$p"
    got="$(field_of summary)"; case "$got" in *"must not be empty"*) got="refused-as-empty" ;; esac
    assert_eq "argv/empty-element-refused-before-spawn" \
        "runner-error|refused-as-empty|(no spawn recorded)" \
        "$(field_of status)|$got|$(argv_records -1)"

    # shell:false makes the metacharacter rows inert; a sentinel proves otherwise.
    assert_eq "argv/no-injection-sentinel-anywhere" "0" \
        "$(find "$TMPD" -name 'INJ_WD_*' 2>/dev/null | grep -c '' | tr -d ' ')"
}

# ===========================================================================
# Group 3c — ambient RUN_ALL_* / FEATURE_644_PHASE never reach the child
# ===========================================================================
group_ambient_sanitized() {
    local probe out want
    probe="$TMPD/ambient-probe.sh"
    {
        printf '#!/usr/bin/env bash\n'
        printf 'for v in %s WORKFLOW_PLANS_DIR; do printf "%%s=[%%s]\\n" "$v" "${!v-<unset>}"; done\n' \
            "$AMBIENT_VARS"
    } > "$probe"

    # Every scrubbed name is exported with a hostile value below, and every one must arrive unset.
    want="$(for v in $AMBIENT_VARS; do printf '%s=[<unset>]\n' "$v"; done)
WORKFLOW_PLANS_DIR=[$PLANS]"
    # Same funnel dispatch_tr uses, probe substituted for node: every `-u` flag
    # precedes every NAME=VALUE, because GNU env stops parsing options at the
    # first assignment and would otherwise treat `-u TEST_MAX_LANES_PER_HOST` as a command.
    out="$(
        for v in $AMBIENT_VARS; do export "$v=hostile"; done
        run_with_timeout 30 env "${AMBIENT_ENV_FLAGS[@]}" "WORKFLOW_PLANS_DIR=$PLANS" \
            bash "$probe" 2>&1
    )"
    assert_eq "ambient/hostile-values-never-reach-the-child" "$want" "$out"

    # And the verdict itself is indifferent to them.
    export "${AMBIENT_HOSTILE[@]}"
    set_run 0 "Results: PASS=3  FAIL=0  SKIP=1"
    dispatch_tr "$MAIN" "$(main_payload)"
    assert_eq "ambient/verdict-unchanged-under-hostile-ambient" \
        "pass|PASS=3 FAIL=0 SKIP=1" "$(field_of status)|$(field_of summary)"
    unset $AMBIENT_VARS
}

# ===========================================================================
# Group 4 — CONTRACT_LINE_RE, table-driven
# ===========================================================================

# WHY: CONTRACT_LINE_RE runs on stdout+stderr concatenated after CRLF/blank-line
# normalisation; this matrix (skills/_shared/test-design/parser-regex-tests.md)
# drives the real stub -> worker -> renderer pipeline and asserts the rendered value.
# A legacy 4-field line keeps its 4 fields: zero-filling it would read as current (#2501 C3).
set_run_streams() {
    node -e '
const fs = require("fs");
const un = (s) => String(s).replace(/\\r/g, "\r").replace(/\\t/g, "\t").replace(/\\n/g, "\n");
fs.writeFileSync(process.argv[1], JSON.stringify([{
  status: Number(process.argv[2]), stdout: un(process.argv[3]), stderr: un(process.argv[4]),
}]));
' "$(nodepath "$CANNED")" "$1" "$2" "$3"
}

# Only the VALUE is read back, never the whole payload: re-printing the
# dispatcher's stdout would put a second contract-shaped line into this file's
# own output and trip the run-tests hook's exactly-one rule.
contract_of() {
    local v
    v="$(printf '%s\n' "$DOUT" | sed -n 's/^RUN_CONTRACT: //p' | head -1)"
    [ -z "$v" ] && v="(none)"
    printf '%s' "$v"
}

group_contract_regex_table() {
    local name so se want got
    while IFS='|' read -r name so se want; do
        [ -z "${name// /}" ] && continue
        case "$name" in \#*) continue ;; esac
        name="${name//[[:space:]]/}"
        want="$(printf '%s' "$want" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"
        set_run_streams 0 "$so" "$se"
        dispatch_tr "$MAIN" "$(main_payload)"
        got="$(contract_of)"
        assert_eq "contract-re/$name" "$want" "$got"
    done <<'TABLE'
zero-lines            | Results: PASS=1  FAIL=0  SKIP=0                   |                                                   | (none)
exactly-one           | RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1     |                                                   | PASS=1 FAIL=0 SKIP=0 EXECUTED=1
duplicate-identical   | RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1\nRUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1 |               | (none)
duplicate-different   | RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1\nRUN_CONTRACT: PASS=9 FAIL=0 SKIP=0 EXECUTED=9 |               | (none)
missing-field         | RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0               |                                                   | (none)
non-numeric-pass      | RUN_CONTRACT: PASS=x FAIL=0 SKIP=0 EXECUTED=1     |                                                   | (none)
negative-pass         | RUN_CONTRACT: PASS=-1 FAIL=0 SKIP=0 EXECUTED=1    |                                                   | (none)
reordered-fields      | RUN_CONTRACT: FAIL=0 PASS=1 SKIP=0 EXECUTED=1     |                                                   | (none)
comma-separator       | RUN_CONTRACT: PASS=1, FAIL=0, SKIP=0, EXECUTED=1  |                                                   | (none)
double-space-between  | RUN_CONTRACT: PASS=1  FAIL=0 SKIP=0 EXECUTED=1    |                                                   | (none)
lowercase-keyword     | run_contract: PASS=1 FAIL=0 SKIP=0 EXECUTED=1     |                                                   | (none)
embedded-mid-line     | echo RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1|                                                   | (none)
crlf-line-ending      | RUN_CONTRACT: PASS=2 FAIL=0 SKIP=0 EXECUTED=2\r\nResults: PASS=2  FAIL=0  SKIP=0 |                    | PASS=2 FAIL=0 SKIP=0 EXECUTED=2
lone-cr-after-fields  | RUN_CONTRACT: PASS=2 FAIL=0 SKIP=0 EXECUTED=2\rtrailing                          |                    | (none)
leading-spaces        |     RUN_CONTRACT: PASS=3 FAIL=0 SKIP=0 EXECUTED=3 |                                                   | PASS=3 FAIL=0 SKIP=0 EXECUTED=3
leading-tab           | \tRUN_CONTRACT: PASS=3 FAIL=0 SKIP=0 EXECUTED=3   |                                                   | PASS=3 FAIL=0 SKIP=0 EXECUTED=3
leading-mixed-ws      | \t  \tRUN_CONTRACT: PASS=3 FAIL=0 SKIP=0 EXECUTED=3 |                                                 | PASS=3 FAIL=0 SKIP=0 EXECUTED=3
leading-nbsp-like     | . RUN_CONTRACT: PASS=3 FAIL=0 SKIP=0 EXECUTED=3   |                                                   | (none)
trailing-extra-field  | RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1 EXTRA=9 |                                               | (none)
# Six-field, cut-off and trailing-junk rows (#2501): tests/bin/fix-1378-worker-yaml-contract-roundtrip.sh (7).
four-trailing-blanks  | RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1  \t |                                                 | PASS=1 FAIL=0 SKIP=0 EXECUTED=1
four-trailing-cr      | RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1\r|                                                    | PASS=1 FAIL=0 SKIP=0 EXECUTED=1
leading-zeros        | RUN_CONTRACT: PASS=007 FAIL=0 SKIP=0 EXECUTED=007 |                                                   | PASS=7 FAIL=0 SKIP=0 EXECUTED=7
largest-exact-integer | RUN_CONTRACT: PASS=9007199254740991 FAIL=0 SKIP=0 EXECUTED=9007199254740991 |                         | PASS=9007199254740991 FAIL=0 SKIP=0 EXECUTED=9007199254740991
past-exact-integers   | RUN_CONTRACT: PASS=9007199254740992 FAIL=0 SKIP=0 EXECUTED=9007199254740992 |                         | (none)
stderr-only           | Results: PASS=1  FAIL=0  SKIP=0                   | RUN_CONTRACT: PASS=4 FAIL=0 SKIP=0 EXECUTED=4     | PASS=4 FAIL=0 SKIP=0 EXECUTED=4
one-per-stream        | RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1     | RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1     | (none)
blank-output          |                                                   |                                                   | (none)
TABLE
}

group_pass
group_fail
group_parse_degraded
group_timeout
group_runner_error
group_bounds
group_test_args
group_argv_boundaries
group_ambient_sanitized
group_contract_regex_table

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $((FAIL > 0 ? 1 : 0))
