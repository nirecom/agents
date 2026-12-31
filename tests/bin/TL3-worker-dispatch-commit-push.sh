#!/usr/bin/env bash
# tests/bin/TL3-worker-dispatch-commit-push.sh
# Tests: bin/worker-dispatch.js, bin/worker-dispatch/workers/commit-push.js, bin/worker-dispatch/spawn.js, hooks/workflow-gate.js
# Tags: worker-dispatch, commit-push, workflow-gate, real-git, TL3, run-e2e, scope:issue-specific
# Issue #1673 D1 — real-environment seam for the gate reproduction. The TL2
# siblings (feature-1673-commit-push-gate.sh, -gate-envdir.sh) stub spawn.js, so
# every verdict they see is one the test wrote; here a real dispatcher spawns a
# real hooks/workflow-gate.js child against a real state dir and a real repo,
# proving the gate still stands in front of dispatcher-run commit/push.
# Narrow: one blocked, one allowed run on a local bare remote; no gh/network.
# TL3 gap: real PreToolUse stdin payload shape (TL4), `gh pr create`, bin/pr-link.
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] || exit 77
"$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off && exit 77
command -v git >/dev/null 2>&1 || exit 77
command -v node >/dev/null 2>&1 || exit 77

# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=../lib/glossary-check-record.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/glossary-check-record.sh"

DISPATCH="$SCRIPT_CHECKOUT_ROOT/bin/worker-dispatch.js"
GATE="$SCRIPT_CHECKOUT_ROOT/hooks/workflow-gate.js"
WORKER="$SCRIPT_CHECKOUT_ROOT/bin/worker-dispatch/workers/commit-push.js"

# expect_eq <name> <want> <got>
expect_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then pass "$name"
    else fail "$name" "want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; fi
}

for f in "$DISPATCH" "$GATE" "$WORKER"; do
    [ -f "$f" ] || { fail "prerequisite" "missing $f"; echo "Total: PASS=$PASS FAIL=$FAIL"; exit 1; }
done

TMPD="$(make_tmp)"
trap 'rm -rf "$TMPD" 2>/dev/null || true' EXIT
harness_isolate "$TMPD/isolate"
PLANS="$(np "$WORKFLOW_PLANS_DIR")"

BRANCH="feature/1673-tl3"

# --- real repo family: bare remote + main worktree + linked worktree ---------
git init -q --bare "$TMPD/remote.git"
git -C "${TMPD:?}/remote.git" config core.hooksPath /dev/null
git init -q -b main "$TMPD/main"
git -C "${TMPD:?}/main" config core.hooksPath /dev/null
git -C "${TMPD:?}/main" config user.email "tl3@example.com"
git -C "${TMPD:?}/main" config user.name "TL3"
git -C "${TMPD:?}/main" config commit.gpgsign false
git -C "${TMPD:?}/main" remote add origin "$TMPD/remote.git"
printf 'seed\n' > "$TMPD/main/README.md"
git -C "${TMPD:?}/main" add README.md
git -C "${TMPD:?}/main" commit -q --no-verify -m "seed"
git -C "${TMPD:?}/main" push -q -u origin main
git -C "${TMPD:?}/main" worktree add -q -b "$BRANCH" "$TMPD/wt" main

TARGET_MAIN_ROOT="$(np "$(cd "$TMPD/main" && pwd)")"
WT="$(np "$(cd "$TMPD/wt" && pwd)")"

# stage_change <text> — a real staged edit for the worker to commit; not a docs
# file, or the gate's docs-only shortcut would skip run_tests
stage_change() {
    printf '# %s\n' "$1" >> "$WT/probe.sh"
    git -C "${WT:?}" add probe.sh
}

# use_home <home> — the worker ignores an inherited WORKFLOW_STATE_DIR and hands
# the gate <HOME>/.workflow-state, so HOME decides which state is judged.
use_home() {
    mkdir -p "$1/.workflow-state"
    export HOME="$(np "$1")" USERPROFILE="$(np "$1")"
    export WORKFLOW_STATE_DIR="$HOME/.workflow-state"
}

# write_state <sid> <run_tests-status> — call it after stage_change: the records
# the gate asks of a complete step cover the staged set
write_state() {
    local file="$WORKFLOW_STATE_DIR/$1.json"
    mkdir -p "$WORKFLOW_STATE_DIR/$1.control"
    node -e '
      const fs = require("fs");
      const [, file, status] = process.argv;
      const step = { status: "complete" };
      fs.writeFileSync(file, JSON.stringify({
        steps: {
          workflow_init: step, clarify_intent: step, outline: step, detail: step,
          branching_complete: step, write_tests: step, review_tests: step,
          write_code: step, run_tests: { status }, review_security: step,
          docs: step, review_docs: step, user_verification: step,
        },
      }));
    ' "$file" "$2"
    node "$(np "$SCRIPT_CHECKOUT_ROOT/tests/lib/plan-approval-fixture.js")" inject-complete \
        "$file" clarify_intent outline detail >/dev/null
    glossary_check_record "$1" "$WT"
    node "$(np "$SCRIPT_CHECKOUT_ROOT/tests/lib/review-scope-fixture.js")" inject "$file" "$WT" >/dev/null
}

# run_worker <sid> <commit-message> — sets RC and OUT
run_worker() {
    local payload="$WORKFLOW_STATE_DIR/$1.control/worker-commit-push.json"
    node -e '
      const fs = require("fs");
      const [, file, wt, branch, sid, msg] = process.argv;
      fs.writeFileSync(file, JSON.stringify({
        commit_message: msg,
        branch,
        worktree_path: wt,
        session_id: sid,
        enforce_worktree: "off",
        closes_issues: [],
      }));
    ' "$payload" "$WT" "$BRANCH" "$1" "$2"
    RC=0
    OUT="$(run_with_timeout 120 env "WORKFLOW_PLANS_DIR=$PLANS" "ENFORCE_WORKTREE=off" \
        node "$(np "$DISPATCH")" commit-push "$TARGET_MAIN_ROOT" "$payload" 2>&1)" || RC=$?
}

status_of() { printf '%s' "$1" | grep -oE '"?status"?[": ]+[a-z_]+' | head -1 | grep -oE '[a-z_]+$'; }
incomplete_of() { printf '%s' "$1" | grep -oE 'not complete: [a-z_, ]+' | head -1; }
remote_branch() { git -C "$TMPD/remote.git" rev-parse --verify -q "refs/heads/$BRANCH" 2>/dev/null || true; }

# The state must be begun (no state approves, #1633), and the pending step one
# the gate judges inside a worktree: user_verification is deferred there.
case_begin "pending-run_tests-blocks-the-commit" "hooks/workflow-gate.js"
use_home "$TMPD/home-blocked"
stage_change "blocked-run"
write_state "tl3sidblocked" "pending"
BEFORE="$(git -C "$WT" rev-parse HEAD)"
run_worker "tl3sidblocked" "test: must not be committed"
expect_eq "blocked/status" "gate_blocked" "$(status_of "$OUT")"
expect_eq "blocked/reason-names-run_tests-only" "not complete: run_tests" "$(incomplete_of "$OUT")"
expect_eq "blocked/exit0-for-a-reported-status" "0" "$RC"
expect_eq "blocked/head-unchanged" "$BEFORE" "$(git -C "$WT" rev-parse HEAD)"
expect_eq "blocked/remote-has-no-branch" "" "$(remote_branch)"
case_end

git -C "${WT:?}" reset -q --hard HEAD

# Same staged file and state; only the run_tests status differs.
case_begin "complete-run_tests-lets-the-commit-through" "bin/worker-dispatch/workers/commit-push.js"
use_home "$TMPD/home-ok"
stage_change "allowed-run"
write_state "tl3sidok" "complete"
BEFORE="$(git -C "$WT" rev-parse HEAD)"
run_worker "tl3sidok" "test: real commit through the dispatcher"
expect_eq "allowed/status" "pushed" "$(status_of "$OUT")"
expect_eq "allowed/exit0" "0" "$RC"
AFTER="$(git -C "$WT" rev-parse HEAD)"
if [ "$BEFORE" != "$AFTER" ]; then pass "allowed/commit-landed"
else fail "allowed/commit-landed" "HEAD did not move: $AFTER"; fi
expect_eq "allowed/commit-message" "test: real commit through the dispatcher" \
    "$(git -C "$WT" log -1 --pretty=%s)"
expect_eq "allowed/remote-received-branch" "$AFTER" "$(remote_branch)"
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $((FAIL > 0 ? 1 : 0))
