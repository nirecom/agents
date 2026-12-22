#!/usr/bin/env bash
# tests/hooks/fix-enforce-worktree-gh-cross-repo.sh
# Tests: hooks/enforce-worktree.js, hooks/enforce-worktree/handle-bash-write.js
# Tags: TL1, hook, enforce, worktree, gh, issue-create, cross-repo, scope:common
# #1246 / #1978 / #2831: enforce-worktree no longer judges issue filing (the #713
# ISSUE_CREATE_SKILL gate is gone; hooks/enforce-issue-create.js owns filing). A
# command whose gh writes are all `gh issue create|new` is allowed from the main
# worktree whatever --repo/-R/GH_REPO names, managed or not. F9* pin that every
# other Group B gh write keeps the session-scope check, alone or chained.

set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/lib/ew-runner.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/ew-runner.sh"

T="$(make_tmp)"
trap 'rm -rf "$T"' EXIT
harness_isolate "$T/iso"

MAIN="$(np "$T/session-repo")"
OTHER="$(np "$T/other-repo")"
PLAIN="$(np "$T/plain-dir")"
ew_make_repo "$MAIN"
ew_make_repo "$OTHER"
mkdir -p "$PLAIN"
# Both URL shapes the slug normaliser must accept (https + scp-style ssh).
git -C "$MAIN" remote add origin "https://github.com/example-owner/session-repo.git"
git -C "$OTHER" remote add origin "git@github.com:example-owner/other-repo.git"
EW_CFG_ROOT="$MAIN"
ADD="ENFORCE_WORKTREE_ADDITIONAL_REPOS=$OTHER"

run() { ew_run "$MAIN" "$(ew_bash_payload test "$1")" "${@:2}"; }
run_plain() { ew_run "$PLAIN" "$(ew_bash_payload test "$1")" "${@:2}"; }

# Case name kept from #1246 (the language-match gate admits only existing bash case
# names for this js source); its body now pins the #2831 removal of the #713 gate.
case_begin "gh-issue-create-gate-unchanged" "hooks/enforce-worktree.js"
out="$(ew_raw "$MAIN" "$(ew_bash_payload test 'gh issue create -t title -b body')" "$ADD")"
if [[ "$out" != *'"decision":"block"'* && "$out" != *'bare `gh issue create`'* ]]; then
    pass "F1. main CWD: gh issue create (no --repo) → ALLOW (no #713 skill gate)"
else
    fail "F1. main CWD: gh issue create (no --repo) → ALLOW (no #713 skill gate)" "got=$out"
fi
ew_expect allow "F2. main CWD: --repo <unmanaged slug> → ALLOW (#1978)" \
    "$(run 'gh issue create --repo example-owner/unmanaged -t title -b body' "$ADD")"
ew_expect allow "F3. main CWD: --repo <CWD origin slug> → ALLOW" \
    "$(run 'gh issue create --repo example-owner/session-repo -t title -b body' "$ADD")"
ew_expect allow "F4. main CWD: --repo other-repo WITHOUT ADDITIONAL_REPOS → ALLOW (#1978)" \
    "$(run 'gh issue create --repo example-owner/other-repo -t title -b body')"
ew_expect allow "F5. main CWD: GH_REPO=<unmanaged> gh issue new → ALLOW" \
    "$(run 'GH_REPO=example-owner/unmanaged gh issue new -t title -b body')"
case_end

case_begin "gh-issue-create-cross-repo" "hooks/enforce-worktree/handle-bash-write.js"
ew_expect allow "F6a. main CWD: --repo <managed other-repo> (separate form) → ALLOW" \
    "$(run 'gh issue create --repo example-owner/other-repo -t title -b body' "$ADD")"
ew_expect allow "F6b. main CWD: -R <managed other-repo> → ALLOW" \
    "$(run 'gh issue create -R example-owner/other-repo -t title -b body' "$ADD")"
ew_expect allow "F6c. main CWD: --repo=<managed other-repo> (joined form) → ALLOW" \
    "$(run 'gh issue create --repo=example-owner/other-repo -t title -b body' "$ADD")"
ew_expect allow "F6d. main CWD: GH_REPO=<managed other-repo> gh issue create → ALLOW" \
    "$(run 'GH_REPO=example-owner/other-repo gh issue create -t title -b body' "$ADD")"
case_end

# Creates-only commands stay allowed (a chain of creates, --repo inside a value);
# every other Group B gh write keeps the session-scope check, alone or chained.
case_begin "gh-issue-create-cross-repo-attacks" "hooks/enforce-worktree/handle-bash-write.js"
ew_expect allow "F7. main CWD: -R <managed other-repo> && bare gh issue create → ALLOW (creates only)" \
    "$(run 'gh issue create -R example-owner/other-repo -t a -b b && gh issue create -t c -b d' "$ADD")"
ew_expect allow "F8. main CWD: -b \"--repo <managed other-repo>\" (value text) → ALLOW" \
    "$(run 'gh issue create -t title -b "--repo example-owner/other-repo"' "$ADD")"
ew_expect allow "F9a. non-checkout CWD: gh issue create --repo <unmanaged> → ALLOW (#1978)" \
    "$(run_plain 'gh issue create --repo example-owner/unmanaged -t a -b b')"
ew_expect block "F9b. non-checkout CWD: gh pr merge --repo <unmanaged> → BLOCK" \
    "$(run_plain 'gh pr merge 1 --repo example-owner/unmanaged --squash')"
ew_expect block "F9c. non-checkout CWD: create && gh issue delete → BLOCK (mixed)" \
    "$(run_plain 'gh issue create --repo example-owner/unmanaged -t a -b b && gh issue delete 1 --repo example-owner/unmanaged --yes')"
ew_expect block "F9d. main CWD: create && file write in main → BLOCK (mixed)" \
    "$(run 'gh issue create -t a -b b && echo x > README.md' "$ADD")"
case_end

echo ""
echo "Results: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
[[ "$FAIL" -eq 0 ]]
