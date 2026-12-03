#!/usr/bin/env bash
# tests/hooks/feature-3123-review-tests-rc3/scan-scope-uncommitted.sh — fragment run by ../feature-3123-review-tests-rc3.sh
# Tests: skills/review-tests/scripts/run-codex-review-loop.sh
# Tags: TL2, review-tests, scan-scope, changed-files, merge-incoming, exit-10, scope:issue-specific
#
# #1993 S4: the wrapper's scan-scope list covers committed/staged/unstaged/untracked paths via
# list-scan-scope.js, drops merge-incoming paths, and exits 10 without a review when it is empty.
# Launched from a fake script checkout (feature-1371-scan-scope.sh stubs an unused AGENTS_MAIN_ROOT).
# CLI contract (rc 3, line format): tests/skills/feature-1993-list-scan-scope.js.
# TL3 gap: a live codex round that reads the injected list — exercised at /review-tests.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/lib/script-checkout-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/script-checkout-fixture.sh"
SCRIPT_REL="skills/review-tests/scripts/run-codex-review-loop.sh"
LIST_REL="skills/review-tests/scripts/list-scan-scope.js"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"
SID="sid1993scan"

unset CLAUDE_CODE_SESSION_ID
ISO_ROOT="$(make_tmp)"
readonly ISO_ROOT
trap 'rm -rf "$ISO_ROOT" 2>/dev/null || true' EXIT
mkdir -p "$ISO_ROOT/home"
export HOME="$ISO_ROOT/home" USERPROFILE="$ISO_ROOT/home"
harness_isolate "$ISO_ROOT"
cd "$ISO_ROOT" || exit 1

# One fake checkout for every case: the real wrapper and its libraries, stubbed entrypoints.
# The review stub appends the content of every --context file to $STUB_CTX and records the launch.
FAKE="$ISO_ROOT/fake"
script_checkout_fixture_copy "$FAKE" bin/lib hooks/lib hooks/workflow-state hooks/workflow-gate skills/review-tests/scripts >&2 || exit 1
# The new CLI may still be unstaged; the fixture copy only takes tracked files.
if [ -f "$SCRIPT_CHECKOUT_ROOT/$LIST_REL" ] && [ ! -f "$FAKE/$LIST_REL" ]; then cp "$SCRIPT_CHECKOUT_ROOT/$LIST_REL" "$FAKE/$LIST_REL"; fi
mkdir -p "$FAKE/bin/workflow"
cat > "$FAKE/bin/run-codex-review-loop" <<'STUB'
#!/usr/bin/env bash
echo ran >> "$STUB_LOG"
while [ $# -gt 0 ]; do
  if [ "$1" = "--context" ] && [ -f "${2:-}" ]; then cat "$2" >> "$STUB_CTX"; fi
  shift
done
exit 0
STUB
printf '#!/usr/bin/env bash\necho NOSTATE\n' > "$FAKE/bin/resolve-worktree-path"
printf '#!/usr/bin/env bash\nprintf "%%s" "%s"\n' "$SID" > "$FAKE/bin/resolve-session-id"
printf '#!/usr/bin/env bash\necho /dev/null\nexit 0\n' > "$FAKE/bin/resolve-accepted-tradeoffs-file"
printf '#!/usr/bin/env bash\nexit 3\n' > "$FAKE/bin/concern-ledger"
# handoff-append is node-launched by record_codex_exit: log the argv so the exit record is visible.
printf 'require("fs").appendFileSync(process.env.STUB_HANDOFF, process.argv.slice(2).join(" ") + "\\n");\n' > "$FAKE/bin/workflow/handoff-append"
chmod +x "$FAKE/bin/run-codex-review-loop" "$FAKE/bin/resolve-worktree-path" "$FAKE/bin/resolve-session-id" \
    "$FAKE/bin/resolve-accepted-tradeoffs-file" "$FAKE/bin/concern-ledger"

# new_repo — main holds README.md + src/base.js; HEAD is a feature branch with no commits of its own.
new_repo() {
    local repo; repo=$(make_tmp)
    git -C "$repo" init -q 2>/dev/null
    git -C "$repo" config core.hooksPath /dev/null
    git -C "$repo" config user.email t@example.com
    git -C "$repo" config user.name t
    git -C "$repo" config commit.gpgsign false
    git -C "$repo" checkout -q -b main 2>/dev/null
    mkdir -p "$repo/src" "$repo/tests"
    echo readme > "$repo/README.md"; echo base > "$repo/src/base.js"
    git -C "$repo" add README.md src/base.js
    git -C "$repo" commit -q -m initial
    git -C "$repo" checkout -q -b feature/x
    printf '%s' "$repo"
}

# run_wrapper <repo> <root> → prints rc; artifacts under <root>.
run_wrapper() {
    local repo="$1" root="$2" ec
    mkdir -p "$root/wf" "$root/plans"
    : > "$root/plans/$SID-test-review.md"
    ( cd "$repo" && env -u CLAUDE_CODE_SESSION_ID \
        WORKFLOW_STATE_DIR="$(np "$root/wf")" WORKFLOW_PLANS_DIR="$(np "$root/plans")" \
        DEFAULT_BRANCHES=main SESSION_ID="$SID" PLANS_DIR="$(np "$root/plans")" \
        STUB_LOG="$root/stub.log" STUB_CTX="$root/ctx.txt" STUB_HANDOFF="$root/handoff.log" \
        "$RWT" 60 bash "$FAKE/$SCRIPT_REL" >/dev/null 2>"$root/err" )
    ec=$?
    printf '%s' "$ec"
}

# assert_listed <label> <root> <path> — the review launched and the injected scope lists <path>.
assert_listed() {
    local label="$1" root="$2" p="$3"
    if [ -f "$root/stub.log" ] && grep -qxF "$p" "$root/ctx.txt" 2>/dev/null; then
        pass "$label: $p is in the scan-scope list handed to the review"
    else
        fail "$label: $p missing from the scan-scope list (review ran=$([ -f "$root/stub.log" ] && echo y || echo n), ctx=$(tr '\n' ' ' < "$root/ctx.txt" 2>/dev/null))"
    fi
}

case_begin "scan-scope-covers-uncommitted-states" "skills/review-tests/scripts/run-codex-review-loop.sh"
repo=$(new_repo); root=$(make_tmp)
echo "echo s" > "$repo/tests/staged.sh"; git -C "$repo" add tests/staged.sh
run_wrapper "$repo" "$root" >/dev/null
assert_listed "staged-only" "$root" "tests/staged.sh"
repo=$(new_repo); root=$(make_tmp)
echo changed >> "$repo/src/base.js"
run_wrapper "$repo" "$root" >/dev/null
assert_listed "unstaged-only" "$root" "src/base.js"
repo=$(new_repo); root=$(make_tmp)
echo "echo u" > "$repo/tests/untracked.sh"
run_wrapper "$repo" "$root" >/dev/null
assert_listed "untracked-only" "$root" "tests/untracked.sh"
case_end

case_begin "empty-scan-scope-exits-10" "skills/review-tests/scripts/run-codex-review-loop.sh"
repo=$(new_repo); root=$(make_tmp)
mkdir -p "$root/wf/$SID.control"
printf 'scope-full:no-record\nfp\n' > "$root/wf/$SID.control/test-review-unreviewed.txt"
rc=$(run_wrapper "$repo" "$root")
if [ "$rc" = "10" ]; then pass "empty: no change in the working tree exits 10"; else fail "empty: rc=$rc, want 10 ($(tr '\n' ' ' < "$root/err"))"; fi
if [ ! -f "$root/stub.log" ]; then pass "empty: the review is not launched"; else fail "empty: the review stub ran on an empty scan scope"; fi
if [ -f "$root/wf/$SID.control/test-review-unreviewed.txt" ]; then
    pass "empty: the unreviewed marker stays (exit 10 comes before the marker clear)"
else
    fail "empty: the unreviewed marker was removed although no review ran"
fi
if grep -q -- '--step review_tests' "$root/handoff.log" 2>/dev/null && grep -q 'exit 10' "$root/handoff.log" 2>/dev/null; then
    pass "empty: record_codex_exit wrote an exit 10 record"
else
    fail "empty: no exit 10 record from record_codex_exit (handoff=$(tr '\n' ' ' < "$root/handoff.log" 2>/dev/null))"
fi
case_end

case_begin "merge-incoming-paths-dropped" "skills/review-tests/scripts/run-codex-review-loop.sh"
repo=$(new_repo); root=$(make_tmp)
echo "echo own" > "$repo/tests/own.sh"; git -C "$repo" add tests/own.sh; git -C "$repo" commit -q -m own
git -C "$repo" checkout -q main
echo incoming > "$repo/src/incoming.js"; git -C "$repo" add src/incoming.js; git -C "$repo" commit -q -m incoming
git -C "$repo" checkout -q feature/x
git -C "$repo" merge -q --no-ff --no-commit main >/dev/null 2>&1
if [ ! -f "$repo/.git/MERGE_HEAD" ] || ! git -C "$repo" diff --cached --name-only | grep -qxF src/incoming.js; then
    fail "merge: precondition — fixture is not mid-merge with src/incoming.js staged"
else
    # An own uncommitted path in the same merge state proves the index/worktree is read at all.
    echo "echo wip" > "$repo/tests/wip.sh"
    run_wrapper "$repo" "$root" >/dev/null
    assert_listed "merge" "$root" "tests/own.sh"
    assert_listed "merge" "$root" "tests/wip.sh"
    if [ -f "$root/ctx.txt" ] && ! grep -qxF "src/incoming.js" "$root/ctx.txt"; then
        pass "merge: the merge-incoming path src/incoming.js is dropped from the list"
    else
        fail "merge: src/incoming.js (merge-incoming) is in the list or no list was injected"
    fi
fi
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
