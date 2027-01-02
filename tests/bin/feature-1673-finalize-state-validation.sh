#!/usr/bin/env bash
# tests/bin/feature-1673-finalize-state-validation.sh
# Tests: bin/worker-dispatch/workers/issue-close-finalize/state.js, bin/worker-dispatch/workers/issue-close-finalize.js, bin/worker-dispatch/capability.js
# Tags: worker-dispatch, issue-close-finalize, state-file, untrusted-input, session-rebinding, security, TL2, scope:issue-specific
#
# Issue #1673/D3 — state file in $WORKFLOW_STATE_DIR/<sid>.control/ is attacker-
# reachable; a swapped file is a swapped forge target. Tests that NO CHILD PROCESS
# starts for non-conforming state (spawn counter = 0). Row (ok) is the non-vacuity
# control. TL3 gap: real gh mutation avoidance; concurrent PLANS_DIR races.

set -u

if command -v timeout >/dev/null 2>&1 && [ -z "${_F1673_STATE_INNER:-}" ]; then
    _F1673_STATE_INNER=1 timeout 420 bash "$0" "$@"
    exit $?
fi

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DISPATCH_JS="$SCRIPT_CHECKOUT_ROOT/bin/worker-dispatch.js"
PRELOAD="$SCRIPT_CHECKOUT_ROOT/tests/feature-1643-worker-dispatch-lib/spawn-stub.js"

. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
PASS=0
FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; [ -n "${2:-}" ] && echo "    detail: $2"; FAIL=$((FAIL + 1)); }
assert_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then pass "$name"
    else fail "$name" "want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; fi
}
run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then timeout "$secs" "$@"
    else perl -e 'alarm shift; exec @ARGV' "$secs" "$@"; fi
}
nodepath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }

if [ ! -f "$DISPATCH_JS" ] || [ ! -f "$PRELOAD" ]; then
    fail "fixtures" "dispatcher=$DISPATCH_JS stub=$PRELOAD"
    echo ""; echo "Total: PASS=$PASS FAIL=$FAIL"; exit 1
fi

TMPD="$(mktemp -d 2>/dev/null || echo "${TMPDIR:-/tmp}/f1673-state-$$")"
mkdir -p "$TMPD"
trap 'rm -rf "$TMPD"' EXIT

MAIN_RAW="$TMPD/mainrepo"
mkdir -p "$MAIN_RAW"
git -C "$MAIN_RAW" init -q -b main
git -C "$MAIN_RAW" config user.email "test@example.com"
git -C "$MAIN_RAW" config user.name "Test"
git -C "$MAIN_RAW" config core.hooksPath /dev/null
echo init > "$MAIN_RAW/README.md"
git -C "$MAIN_RAW" add README.md >/dev/null 2>&1
git -C "$MAIN_RAW" commit -q --no-verify -m initial >/dev/null 2>&1
PLANS_RAW="$TMPD/plans"; mkdir -p "$PLANS_RAW"
WF_RAW="$TMPD/wf"; mkdir -p "$WF_RAW"

MAIN="$(nodepath "$MAIN_RAW")"
PLANS="$(nodepath "$PLANS_RAW")"
WF="$(nodepath "$WF_RAW")"
CHECKOUT_NODE="$(nodepath "$SCRIPT_CHECKOUT_ROOT")"
SID="f1673state"
ROOT=1673
mkdir -p "$WF_RAW/$SID.control"
STATE_RAW="$WF_RAW/$SID.control/finalize-state-$ROOT.json"
BIND_RAW="$WF_RAW/$SID.control/finalize-binding-$ROOT.json"
STATE="$(nodepath "$STATE_RAW")"
CANNED="$TMPD/canned.json"
CALLLOG="$TMPD/calls.jsonl"

# --- fixture writers -------------------------------------------------------
MKSTATE="$TMPD/mkstate.js"
cat > "$MKSTATE" <<'MKJS'
"use strict";
const fs = require("fs");
const [, , outFile, kind, scriptCheckoutRoot, mainPath, statePath, sid, mutation] = process.argv;
const state = {
  schema_version: 4,
  root_issue_number: 1673,
  current_issue_number: 1673,
  owner_repo: "nirecom/agents",
  script_checkout_root: scriptCheckoutRoot,
  target_main_root: mainPath,
  merge_commit: "0123456789abcdef0123456789abcdef01234567",
  phase: "init_done",
  triage_action: "resume_e",
  g5_loop_iteration: 0,
  g5_history: [
    {
      iteration: 1,
      issue_number: "1673",
      proposal_status: "ok",
      proposal_parent: 1600,
      user_decision: null,
      g5_3a_completed: false,
      recursion_completed: false,
    },
  ],
  proposal_counters: { accepted: 0, declined: 0, skipped: 0 },
};
const binding = {
  session_id: sid,
  root_issue_number: 1673,
  owner_repo: "nirecom/agents",
  target_main_root: mainPath,
  state_file_path: statePath,
  created_at: "2026-07-30T00:00:00Z",
};
const obj = kind === "binding" ? binding : state;
if (mutation && mutation !== "-") new Function("s", mutation)(obj);
fs.writeFileSync(outFile, JSON.stringify(obj, null, 2));
MKJS

write_state()   { node "$MKSTATE" "$STATE_RAW" state   "$CHECKOUT_NODE" "$MAIN" "$STATE" "$SID" "$1"; }
write_binding() { node "$MKSTATE" "$BIND_RAW"  binding "$CHECKOUT_NODE" "$MAIN" "$STATE" "$SID" "$1"; }

DOUT=""; DRC=0
field_of() {
    local v
    v="$(printf '%s\n' "$DOUT" | sed -n "s/^$1: //p" | head -1)"
    v="${v%\"}"; v="${v#\"}"
    printf '%s' "$v"
}
call_count() { grep -c '' "$CALLLOG" 2>/dev/null | tr -d ' '; }

PAYLOAD_JSON="{\"phase\":\"loop_step\",\"root_issue_number\":$ROOT,\"owner_repo\":\"nirecom/agents\",\"state_file_path\":\"$STATE\",\"g5_decision\":\"accept\",\"session_id\":\"$SID\",\"artifact_dir\":\"$PLANS\"}"
PAY_SEQ=0

# Payloads are one-shot control files, so every dispatch publishes a fresh one.
dispatch_loop_step() { dispatch "$PAYLOAD_JSON" 'STATUS=awaiting_recursion\nSUMMARY=g5 accept: G.5-3a done, awaiting recursion\n'; }
# dispatch <payload json> <child stdout, as the inside of a JSON string>
dispatch() {
    local pay
    PAY_SEQ=$((PAY_SEQ + 1))
    pay="$WF_RAW/$SID.control/worker-issue-close-finalize-$PAY_SEQ.json"
    printf '%s' "$1" > "$pay"
    printf '[{"stdout":"%s"}]' "$2" > "$CANNED"
    : > "$CALLLOG"
    DRC=0
    DOUT="$(run_with_timeout 90 env "WORKFLOW_PLANS_DIR=$PLANS" \
        "WORKFLOW_STATE_DIR=$WF" \
        "WD_SPAWN_MODULE=$(nodepath "$SCRIPT_CHECKOUT_ROOT/bin/worker-dispatch/spawn.js")" \
        "WD_CANNED=$(nodepath "$CANNED")" \
        "WD_CALL_LOG=$(nodepath "$CALLLOG")" \
        node -r "$(nodepath "$PRELOAD")" "$(nodepath "$DISPATCH_JS")" \
        issue-close-finalize "$MAIN" "$(nodepath "$pay")" 2>"$TMPD/err")" || DRC=$?
}

# assert_refused <case> <reason substring> — failed, for the reason under test, and no child ran.
assert_refused() {
    local why
    why="$(field_of summary)"
    assert_eq "$1/status" "failed" "$(field_of status)"
    assert_eq "$1/no-child-spawned" "0" "$(call_count)"
    case "$why" in
        *"$2"*) pass "$1/reason" ;;
        *) fail "$1/reason" "want substring '$2' in '$why'" ;;
    esac
}

# ===========================================================================
# Table: 1 control (ok) + the 8 D3 tamper variants
#   col1 name | col2 state mutation | col3 binding mutation | col4 expectation
#   binding mutation DELETE removes the binding record entirely.
# ===========================================================================
run_table() {
    local name smut bmut want
    while IFS='|' read -r name smut bmut want; do
        [ -z "${name// /}" ] && continue
        case "$name" in \#*) continue ;; esac
        name="$(echo "$name" | xargs)"
        want="$(echo "$want" | xargs)"
        smut="${smut#"${smut%%[![:space:]]*}"}"; smut="${smut%"${smut##*[![:space:]]}"}"
        bmut="${bmut#"${bmut%%[![:space:]]*}"}"; bmut="${bmut%"${bmut##*[![:space:]]}"}"

        write_state "$smut"
        rm -f "$BIND_RAW"
        [ "$bmut" = "DELETE" ] || write_binding "$bmut"

        dispatch_loop_step
        assert_eq "$name/exit0" "0" "$DRC"
        if [ "$want" = "ok" ]; then
            # Pinned to the exact canned mapping, not merely "not failed": an
            # empty status would otherwise satisfy the control row too.
            assert_eq "$name/status" "awaiting_recursion" "$(field_of status)"
            assert_eq "$name/child-was-spawned" "1" "$([ "$(call_count)" -ge 1 ] && echo 1 || echo 0)"
            assert_eq "$name/child-is-run-loop-step" "1" \
                "$(grep -q 'runLoopStep' "$CALLLOG" && echo 1 || echo 0)"
        else
            assert_refused "$name" "$want"
        fi
    done <<'TABLE'
control-untampered           | -                                              | -                                             | ok
a-schema-version-tampered    | s.schema_version = 2;                          | -                                             | schema_version
b-owner-repo-swapped         | s.owner_repo = "attacker/other-repo";          | -                                             | owner_repo does not match
c-root-issue-swapped         | s.root_issue_number = 9999;                    | -                                             | root_issue_number does not match
d-current-issue-non-integer  | s.current_issue_number = "not-a-number";       | -                                             | current_issue_number
e-triage-action-unknown      | s.triage_action = "close_everything";          | -                                             | triage_action
f-proposal-parent-stringified| s.g5_history[0].proposal_parent = "1600";      | -                                             | proposal_parent
g-unknown-top-level-key      | s.exec_hook = "rm -rf /";                      | -                                             | exec_hook
h1-binding-deleted           | -                                              | DELETE                                        | binding record could not be read
h2-binding-cross-session     | -                                              | s.session_id = "someoneelsesession";          | different session
h3-binding-path-swapped      | -                                              | s.state_file_path = "/tmp/elsewhere.json";    | different state file
h4-binding-owner-repo-swapped| -                                              | s.owner_repo = "attacker/other-repo";         | owner_repo does not match
i1-pr-list-of-two            | s.pr_list = "101:" + "a".repeat(40) + ",102:" + "b".repeat(40); | -                            | ok
i2-pr-list-empty             | s.pr_list = "";                                | -                                             | ok
i3-pr-list-without-a-sha     | s.pr_list = "101";                             | -                                             | pr_list
i4-pr-list-short-sha         | s.pr_list = "101:abc1234";                     | -                                             | pr_list
i5-pr-list-number-not-digits | s.pr_list = "x;id:" + "a".repeat(40);          | -                                             | pr_list
i6-pr-list-trailing-comma    | s.pr_list = "101:" + "a".repeat(40) + ",";     | -                                             | pr_list
i7-pr-list-not-a-string      | s.pr_list = [101];                             | -                                             | pr_list
TABLE
}

# #2581: the initial pass keeps the PR list the triage step printed; without one the state is as before.
INITIAL_JSON="{\"phase\":\"initial\",\"issue_number\":$ROOT,\"root_issue_number\":$ROOT,\"owner_repo\":\"nirecom/agents\",\"state_file_path\":\"$STATE\",\"target_main_root\":\"$MAIN\",\"session_id\":\"$SID\",\"artifact_dir\":\"$PLANS\"}"
group_initial_pr_list() {
    local a40 b40 name line want got
    a40="$(printf 'a%.0s' {1..40})"; b40="$(printf 'b%.0s' {1..40})"
    while IFS='|' read -r name line want; do
        rm -f "$STATE_RAW" "$BIND_RAW"
        dispatch "$INITIAL_JSON" "STATUS=init_done\\nOWNER_REPO=nirecom/agents\\nMERGE_COMMIT=$a40\\nTRIAGE_ACTION=resume_e\\nPROPOSAL_STATUS=none\\nPROPOSAL_PARENT=\\n${line}SUMMARY=ok\\n"
        if [ "$want" = "refused" ]; then
            assert_eq "initial $name/status" "failed" "$(field_of status)"
            assert_eq "initial $name/no-state-file" "absent" "$([ -e "$STATE_RAW" ] && echo present || echo absent)"
            continue
        fi
        assert_eq "initial $name/status" "init_done" "$(field_of status)"
        got="$(node -e 'const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write(s.pr_list || "none")' "$STATE" 2>&1)"
        assert_eq "initial $name/pr_list" "$want" "$got"
        [ "$want" = "none" ] || assert_eq "initial $name/result-pr_list" "$want" "$(field_of pr_list)"
    done <<EOF
no line||none
empty line|PR_LIST=\\n|none
two PRs|PR_LIST=101:$b40,102:$a40\\n|101:$b40,102:$a40
broken|PR_LIST=101:nothex\\n|refused
EOF
}

# ===========================================================================
# Extra: unknown key inside a g5_history element is refused the same way
# (CPR-ORTH — the top-level fail-closed rule has a symmetric member here)
# ===========================================================================
group_history_element() {
    write_state 's.g5_history[0].shell_command = "id";'
    write_binding "-"
    dispatch_loop_step
    assert_refused "g5-history-unknown-key" "shell_command"

    write_state 's.g5_history[0].user_decision = "approve_all";'
    write_binding "-"
    dispatch_loop_step
    assert_refused "g5-history-bad-enum" "user_decision"

    write_state 's.proposal_counters.accepted = -1;'
    write_binding "-"
    dispatch_loop_step
    assert_refused "proposal-counters-negative" "proposal_counters.accepted"

    # The script checkout / target main worktree in the state are echoes of anchors,
    # not inputs: a value that disagrees with the resolved anchor is a swapped checkout.
    write_state 's.script_checkout_root = "/tmp/not-the-script-checkout";'
    write_binding "-"
    dispatch_loop_step
    assert_refused "script-checkout-root-mismatch" "script_checkout_root"

    # Malformed JSON is the degenerate case of the same rule.
    printf '%s' '{"schema_version": 4, ' > "$STATE_RAW"
    write_binding "-"
    dispatch_loop_step
    assert_refused "malformed-json" "not valid JSON"
}

case_begin "state-validation-table" "bin/worker-dispatch/workers/issue-close-finalize/state.js"
run_table
case_end

case_begin "state-history-element" "bin/worker-dispatch/workers/issue-close-finalize.js"
group_history_element
group_initial_pr_list
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $((FAIL > 0 ? 1 : 0))
