#!/usr/bin/env bash
# tests/bin/TL3-issue-close-stage-dispatch.sh
# Tests: bin/worker-dispatch/workers/issue-close-stage.js, skills/issue-close-stage/scripts/run-stage-chain.sh, bin/worker-dispatch.js
# Tags: worker-dispatch, issue-close-stage, real-environment, linked-worktree, dry-run, TL3, scope:issue-specific
# TL3 gap: no real GitHub API is contacted — the live `gh issue comment` URL shape
# stays unverified here (owned by tests/bin/TL3-worker-dispatch-gh-contract.sh).
# Gate: RUN_TL3=on plus git/node/bash. Exits 77 (SKIP) otherwise.

set -u
# TL3 — one real seam: a real linked worktree, the real dispatcher, the real spawn
# boundary (no preload stub) and the REAL run-stage-chain.sh with its real helper
# scripts; only `gh` is a dry-run PATH stub that logs and mutates nothing.
# Not a TL2 because the TL2 cans the child, so it never observes (a) PATH reaching
# the grandchild `gh` through spawn.js's env allowlist, (b) the family-worktree
# check accepting a git-registered linked worktree, (c) the real chain's KV bytes
# matching the worker's parser.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] || exit 77
"$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off && exit 77
command -v git >/dev/null 2>&1 || exit 77
command -v node >/dev/null 2>&1 || exit 77

# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# expect_eq <name> <want> <got>
expect_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then pass "$name"
    else fail "$name" "want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; fi
}

DISPATCH_JS="$SCRIPT_CHECKOUT_ROOT/bin/worker-dispatch.js"
WORKER_JS="$SCRIPT_CHECKOUT_ROOT/bin/worker-dispatch/workers/issue-close-stage.js"
if [ ! -f "$DISPATCH_JS" ] || [ ! -f "$WORKER_JS" ]; then
    fail "impl/present" "missing dispatcher or bin/worker-dispatch/workers/issue-close-stage.js"
    echo ""
    echo "Total: PASS=$PASS FAIL=$FAIL"
    exit 1
fi

TMPD="$(make_tmp)"
trap 'rm -rf "$TMPD"' EXIT
harness_isolate "$TMPD/isolate"

case_begin "linked-worktree-fixture-is-real" "bin/worker-dispatch.js"
MAIN_RAW="$TMPD/mainrepo"
mkdir -p "$MAIN_RAW"
git -C "${MAIN_RAW:?}" init -q -b main
git -C "${MAIN_RAW:?}" config core.hooksPath /dev/null
git -C "${MAIN_RAW:?}" config user.email "test@example.com"
git -C "${MAIN_RAW:?}" config user.name "Test"
# The worker reads the target repo from this URL (#1899); nothing contacts it.
git -C "${MAIN_RAW:?}" remote add origin "https://github.com/example-owner/example-repo.git"
echo init > "$MAIN_RAW/README.md"
git -C "${MAIN_RAW:?}" add README.md >/dev/null 2>&1
git -C "${MAIN_RAW:?}" commit -q --no-verify -m initial >/dev/null 2>&1
LINKED_RAW="$TMPD/linked-wt"
git -C "${MAIN_RAW:?}" worktree add -q -b feature/tl3-ics "$LINKED_RAW" >/dev/null 2>&1
if [ ! -d "$LINKED_RAW/.git" ] && [ ! -f "$LINKED_RAW/.git" ]; then
    fail "fixture/linked-worktree" "git worktree add did not produce a linked worktree"
    echo ""
    echo "Total: PASS=$PASS FAIL=$FAIL"
    exit 1
fi
pass "fixture/linked-worktree"
case_end

MAIN="$(np "$MAIN_RAW")"
LINKED="$(np "$LINKED_RAW")"
PLANS="$(np "$WORKFLOW_PLANS_DIR")"
CTRL="$WORKFLOW_STATE_DIR/tl3-stage.control"
mkdir -p "$CTRL"

# --- dry-run `gh` stub: logs, mutates nothing ------------------------------
GHBIN="$TMPD/ghbin"; mkdir -p "$GHBIN"
GHLOG="$TMPD/gh-calls.log"
: > "$GHLOG"
cat > "$GHBIN/gh" <<EOS
#!/bin/bash
{ printf 'cwd=%s argv=' "\$PWD"; printf '%s ' "\$@"; printf '\n'; } >> "$GHLOG"
case "\$1 \$2" in
    "issue view")
        case "\$*" in
            *"--json state"*)    echo "OPEN"; exit 0 ;;
            *"--json comments"*) echo ""; exit 0 ;;
        esac
        exit 0
        ;;
    "issue comment")
        echo "https://github.com/example-owner/example-repo/issues/12#issuecomment-4242"
        exit 0
        ;;
    "api "*|"api")
        case "\$*" in
            *sub_issues*) echo "0"; exit 0 ;;
        esac
        exit 0
        ;;
esac
exit 0
EOS
chmod +x "$GHBIN/gh"

PAYLOAD="$CTRL/worker-issue-close-stage.json"
printf '%s' \
  "{\"issue_number\":12,\"worktree_path\":\"$LINKED\",\"owner_repo\":\"example-owner/example-repo\",\"artifact_dir\":\"$PLANS\"}" \
  > "$PAYLOAD"

DRC=0
DOUT="$(run_with_timeout 120 env "PATH=$GHBIN:$PATH" \
    node "$(np "$DISPATCH_JS")" issue-close-stage "$MAIN" "$(np "$PAYLOAD")" 2>/dev/null)" || DRC=$?

field_of() { printf '%s\n' "$DOUT" | sed -n "s/^$1: //p" | head -1; }

case_begin "dispatch-prints-the-output-contract" "bin/worker-dispatch.js"
expect_eq "dispatch/exit0" "0" "$DRC"
expect_eq "dispatch/three-lines" "3" "$(printf '%s\n' "$DOUT" | grep -c '' | tr -d ' ')"
STATUS="$(field_of status)"
case "$STATUS" in
    phase1_done|blocked_sub_issue|error) pass "dispatch/status-in-vocabulary" ;;
    *) fail "dispatch/status-in-vocabulary" "status='$STATUS' output=$(printf '%q' "$DOUT")" ;;
esac
# The quoted-triple renderer is part of the inherited output contract.
case "$(field_of summary)" in
    '"'*'"') pass "dispatch/summary-is-quoted" ;;
    *) fail "dispatch/summary-is-quoted" "summary=$(field_of summary)" ;;
esac
case "$(field_of artifact_path)" in
    '"'*'"') pass "dispatch/artifact-is-quoted" ;;
    *) fail "dispatch/artifact-is-quoted" "artifact_path=$(field_of artifact_path)" ;;
esac
case_end

# PATH really reached the grandchild: if it had not, the real `gh` (or none at
# all) would have run and this log would be empty — every assertion above would
# then be measuring the wrong process.
case_begin "path-reaches-the-grandchild-gh" "skills/issue-close-stage/scripts/run-stage-chain.sh"
if [ -s "$GHLOG" ]; then
    pass "dispatch/gh-stub-was-reached"
else
    fail "dispatch/gh-stub-was-reached" "no gh invocation recorded; PATH did not propagate; output=$(printf '%q' "$DOUT")"
fi
case_end

# The chain runs INSIDE the linked worktree, not in the target main worktree.
case_begin "chain-runs-in-the-linked-worktree" "bin/worker-dispatch/workers/issue-close-stage.js"
CWD_LINE="$(head -1 "$GHLOG" 2>/dev/null | sed -n 's/^cwd=\([^ ]*\) .*/\1/p')"
if [ -n "$CWD_LINE" ]; then
    expect_eq "dispatch/child-cwd-is-linked-worktree" "$LINKED" "$(np "$CWD_LINE")"
else
    fail "dispatch/child-cwd-is-linked-worktree" "no cwd recorded in $GHLOG"
fi
case_end

case_begin "dry-run-leaves-the-worktree-clean" "skills/issue-close-stage/scripts/run-stage-chain.sh"
if [ -z "$(git -C "$LINKED_RAW" status --porcelain 2>/dev/null)" ]; then
    pass "dispatch/no-worktree-mutation"
else
    fail "dispatch/no-worktree-mutation" "$(git -C "$LINKED_RAW" status --porcelain)"
fi
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $((FAIL > 0 ? 1 : 0))
