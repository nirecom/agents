#!/usr/bin/env bash
# Tests: bin/lib/codex-launch.sh, bin/lib/codex-launch/cli.js, bin/lib/codex-launch/limit-text.js
# Tags: TL2, scope:issue-specific, issue-3109, codex, review, usage-limit, launch, test-lang-exception:e2e
# #3109: cxl_check and cxl_exec, the one way codex is started, with a fake codex on PATH.
# TL3 gap (what this test does NOT catch):
# - a real usage-limit error of codex; it cannot be reproduced on demand
# - the sandbox of a real codex holding for the arguments passed here
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
CXL_TMP="$(make_tmp)"; readonly CXL_TMP
trap 'cd / 2>/dev/null; rm -rf "$CXL_TMP"' EXIT
harness_isolate "$CXL_TMP/iso"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_isolate

LIB="$AGENTS_ROOT/bin/lib/codex-launch.sh"
CLI="$(np "$AGENTS_ROOT/bin/lib/codex-launch/cli.js")"
RECORD="$WORKFLOW_STATE_DIR/codex-usage-limit"
LOG="$CXL_TMP/log"
cxf_write_codex "$CXL_TMP/bin" "$LOG"
export PATH="$CXL_TMP/bin:$PATH"
PROMPT="$CXL_TMP/prompt.txt"
printf 'Review this plan.\n1. edit a.txt\n' > "$PROMPT"
LIMIT="You've hit your usage limit. Upgrade to Pro or try again at Dec 10th, 2099 6:21 PM."
WITH_TIME="USAGE-LIMIT: codex has reached its usage limit; reviews return to codex automatically after 2099-12-10 18:21 local time, no action is needed (optional, if the limit was lifted earlier: bin/codex-usage-limit-clear)"
NO_TIME="USAGE-LIMIT: codex has reached its usage limit or is out of credits; the recovery time is unknown, and the next review tries codex again"

# is <name> <want> <got>
is() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want [$2] got [$3]"; fi; }
no_record() { if [ ! -e "$RECORD" ]; then pass "$1"; else fail "$1" "a record was written"; fi; }

seed_limit() { printf '{"class":"usage-limit","resetAt":"%s"}' "$1" > "$RECORD"; }

fresh() { cxf_reset "$LOG"; rm -f "$RECORD"; printf 'old\n' > "$CXL_TMP/out"; printf 'old\n' > "$CXL_TMP/err"; }

cat > "$CXL_TMP/run.sh" <<'RUN'
opts="$1" lib="$2" work="$3" secs="$4"
shift 4
# shellcheck disable=SC2086
set $opts
. "$lib" || exit 90
rc=0
cxl_exec "$secs" "$work/prompt.txt" "$work/out" "$work/err" "$@" || rc=$?
printf 'rc=%s launched=%s class=%s reset=%s text=%s\n' "$rc" "$CXL_LAUNCHED" "$CXL_CLASS" "${CXL_RESET_AT:+set}" "$CXL_TEXT"
RUN

# launch <shell options> <secs> [args...] — one cxl_exec in a shell of its own; sets GOT.
launch() {
    local opts="$1"
    shift
    GOT="$(run_with_timeout 60 bash "$CXL_TMP/run.sh" "$opts" "$LIB" "$CXL_TMP" "$@" 2>/dev/null)"
}

# both <name> <want> <secs> <knob assignment...> — the same result with and without `set -e`.
both() {
    local name="$1" want="$2" secs="$3" opts
    shift 3
    for opts in "-uo pipefail" "-euo pipefail"; do
        fresh
        export "$@"
        launch "$opts" "$secs" --sandbox read-only
        is "$name (set $opts)" "$want" "$GOT"
    done
}

case_begin "success-passes-the-answer-through" "bin/lib/codex-launch.sh"
both "exit 0 has no class" "rc=0 launched=1 class= reset= text=" 20 CXF_REPLY=APPROVED
is "the answer is in the stdout file" "APPROVED" "$(cat "$CXL_TMP/out")"
is "the stderr is in its own file" "OpenAI Codex v0.179.0" "$(head -n 1 "$CXL_TMP/err")"
is "codex reads the prompt from its stdin" "$(cat "$PROMPT")" "$(cat "$LOG/prompt.1" 2>/dev/null)"
case_end

case_begin "arguments-arrive-unchanged" "bin/lib/codex-launch.sh"
fresh
# shellcheck disable=SC2016
odd='a.b=["x y", "$z"]'
launch "-uo pipefail" 20 --sandbox read-only -c "$odd" '' '*'
is "exec, the arguments, then -" "$(printf '%s\n' exec --sandbox read-only -c "$odd" '' '*' -)" "$(cat "$LOG/argv.1" 2>/dev/null)"
case_end

case_begin "other-failures-keep-the-exit-code" "bin/lib/codex-launch.sh"
both "a failure with a known cause" "rc=7 launched=1 class=auth-401 reset= text=" 20 CXF_RC=7 CXF_ERROR="401 Unauthorized"
both "a failure without a known cause" "rc=1 launched=1 class=unclassified reset= text=" 20 CXF_RC=1 CXF_ERROR="boom"
case_end

case_begin "timeout-and-missing-command-are-not-classified" "bin/lib/codex-launch.sh"
both "a timeout" "rc=124 launched=1 class= reset= text=" 1 CXF_SLEEP=20 CXF_ERROR="$LIMIT"
both "exit 127" "rc=127 launched=1 class= reset= text=" 20 CXF_RC=127 CXF_ERROR="$LIMIT"
case_end

case_begin "usage-limit-with-a-time" "bin/lib/codex-launch/cli.js"
both "a usage limit" "rc=1 launched=1 class=usage-limit reset=set text=$WITH_TIME" 20 CXF_RC=1 CXF_ERROR="$LIMIT"
if [ -s "$RECORD" ]; then pass "the limit is recorded"; else fail "the limit is recorded"; fi
case_end

case_begin "usage-limit-without-a-time" "bin/lib/codex-launch/limit-text.js"
both "out of credits" "rc=1 launched=1 class=usage-limit reset= text=$NO_TIME" 20 CXF_RC=1 CXF_ERROR="Your workspace is out of credits. Ask your workspace owner to refill in order to continue."
no_record "without a time there is no record"
case_end

case_begin "a-record-in-force-stops-the-launch" "bin/lib/codex-launch.sh"
for opts in "-uo pipefail" "-euo pipefail"; do
    fresh
    seed_limit 2099-12-10T00:00:00.000Z
    launch "$opts" 20 --sandbox read-only
    is "not launched (set $opts)" "rc=1 launched=0 class=usage-limit reset=set" "${GOT%% text=*}"
    is "codex was not called (set $opts)" 0 "$(cxf_calls "$LOG")"
    is "both output files are empty (set $opts)" "" "$(cat "$CXL_TMP/out" "$CXL_TMP/err")"
done
case_end

case_begin "a-longer-record-wins-over-the-new-limit" "bin/lib/codex-launch/cli.js"
fresh
printf 'ERROR: %s\n' "$LIMIT" > "$CXL_TMP/limit.err"
seed_limit 2100-01-01T00:00:00.000Z
is "classify answers with the time that stays" "reset_at=2100-01-01T00:00:00.000Z" "$(node "$CLI" classify "$(np "$PROMPT")" "$(np "$CXL_TMP/limit.err")" 2>/dev/null | grep '^reset_at=' | tr -d '\r')"
case_end

case_begin "check-output" "bin/lib/codex-launch/cli.js"
fresh
is "no record" "state=ok" "$(node "$CLI" check 2>/dev/null)"
seed_limit 2020-01-01T00:00:00.000Z
is "a record that is over" "state=ok" "$(node "$CLI" check 2>/dev/null)"
seed_limit 2099-12-10T00:00:00.000Z
is "a record in force" "state=limited reset_at=2099-12-10T00:00:00.000Z" "$(node "$CLI" check 2>/dev/null | grep -v '^text=' | tr '\n' ' ' | sed 's/ $//')"
case_end

case_begin "a-state-dir-that-cannot-be-written" "bin/lib/codex-launch/cli.js"
fresh
printf 'a file\n' > "$CXL_TMP/plain"
export CXF_RC=1 CXF_ERROR="$LIMIT"
WORKFLOW_STATE_DIR="$CXL_TMP/plain/state"
for n in 1 2; do
    launch "-uo pipefail" 20 --sandbox read-only
    is "launch $n promises no time" "rc=1 launched=1 class=usage-limit reset= text=$NO_TIME" "$GOT"
    is "launch $n reached codex" "$n" "$(cxf_calls "$LOG")"
done
WORKFLOW_STATE_DIR="$CXL_TMP/iso/workflow-state"
case_end

case_begin "a-check-that-fails-does-not-stop-codex" "bin/lib/codex-launch.sh"
fresh
seed_limit 2099-12-10T00:00:00.000Z
mkdir -p "$CXL_TMP/nonode"
printf '#!/usr/bin/env bash\nexit 1\n' > "$CXL_TMP/nonode/node"; chmod +x "$CXL_TMP/nonode/node"
export CXF_RC=5 CXF_ERROR="$LIMIT" CXF_STDERR=empty
SAVED_PATH="$PATH"
PATH="$CXL_TMP/nonode:$PATH"
launch "-uo pipefail" 20 --sandbox read-only
PATH="$SAVED_PATH"
is "without a working node codex still starts" "rc=5 launched=1 class=unclassified reset= text=" "$GOT"
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
