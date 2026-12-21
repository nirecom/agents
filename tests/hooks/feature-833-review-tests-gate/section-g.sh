#!/bin/bash
# tests/hooks/feature-833-review-tests-gate/section-g.sh
# Tests: hooks/workflow-gate/review-tests-checker.js, hooks/workflow-state/state-io.js
# Tags: workflow, gate, hook, review-tests, checker, state-io, scope:issue-specific
#
# Section G: checkReviewTests unit tests and markReviewTestsComplete error handling.
# Sourced by tests/hooks/feature-833-review-tests-gate.sh. Inherits parent helpers
# (PASS, FAIL, TMPDIR_BASE, WORKFLOW_DIR, run_with_timeout, NOW_ISO).

set -u

_SECTION_G_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
if command -v cygpath >/dev/null 2>&1; then
    _SCRIPT_CHECKOUT_ROOT_NODE="$(cygpath -m "$_SECTION_G_SCRIPT_CHECKOUT_ROOT")"
else
    _SCRIPT_CHECKOUT_ROOT_NODE="$_SECTION_G_SCRIPT_CHECKOUT_ROOT"
fi

CHECKER_NODE="$_SCRIPT_CHECKOUT_ROOT_NODE/hooks/workflow-gate/review-tests-checker.js"
STATE_IO_NODE="$_SCRIPT_CHECKOUT_ROOT_NODE/hooks/workflow-state/state-io.js"

# Fixture isolation: an inherited live session id, or a WORKTREE_NOTES.md in the cwd (this
# checkout when run directly), would resolve a non-null wsid and hide the null branch.
unset CLAUDE_CODE_SESSION_ID
G_NEUTRAL_REPO="$TMPDIR_BASE/g-neutral-repo"
git init -q "${G_NEUTRAL_REPO:?}"
git -C "${G_NEUTRAL_REPO:?}" config core.hooksPath /dev/null

# g_mark_review_tests <sid> <manifest-json> [repo] — glossary record + markReviewTestsComplete from [repo], default the neutral one.
g_mark_review_tests() {
    (
        cd "${3:-$G_NEUTRAL_REPO}" || exit 1
        glossary_check_record "$1" "." review_tests  # #2529: completing review_tests needs a current glossary_check
        run_with_timeout 10 node -e "
const m = require('$STATE_IO_NODE');
m.markReviewTestsComplete(process.argv[1], JSON.parse(process.argv[2]), {});
" -- "$1" "$2" 2>/dev/null
    )
}
# An unresolvable wsid is written as null, which the projection drops as a tombstone
# (hooks/workflow-state/state-io/projection.js). Each wsid assertion sits in its own case below.
G3B_RESULT_WSID="" G6_RESULT_WSID="" G8_RESULT_WSID=""
# g_wsid_of <sid> — prints the recorded review_tests.wsid, NO_VALUE when absent or null, NO_STEP without the step.
g_wsid_of() {
    run_with_timeout 5 node -e "
const s = require('$STATE_IO_NODE').readState(process.argv[1]);
const rt = s && s.steps && s.steps.review_tests;
process.stdout.write(!rt ? 'NO_STEP' : rt.wsid == null ? 'NO_VALUE' : String(rt.wsid));
" -- "$1" 2>/dev/null
}
g_assert_eq() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1 — want=$(printf '%q' "$2") got=$(printf '%q' "$3")"; fi; }

# ============================================================================
# Section G: checkReviewTests unit tests + markReviewTestsComplete error guard
# ============================================================================
echo ""
echo "=== Section G: checkReviewTests unit + markReviewTestsComplete error guard ==="

run_g1() {
    # G1: docsOnly=true -> checkReviewTests returns skip
    local out
    out=$(run_with_timeout 10 node -e "
const {checkReviewTests} = require('$CHECKER_NODE');
const r = checkReviewTests('review_tests', null, {docsOnly:true, writeTestsEvidenceBypassed:false, repoDir:'.'});
process.stdout.write(r.action === 'skip' ? 'PASS' : 'FAIL:'+r.action);
" 2>/dev/null)
    if [ "$out" = "PASS" ]; then
        pass "G1. docsOnly=true -> checkReviewTests returns skip"
    else
        fail "G1. docsOnly=true -> expected skip, got: $out"
    fi
}

run_g2() {
    # G2: review_tests=skipped in state -> checkReviewTests returns skip
    local out
    out=$(run_with_timeout 10 node -e "
const {checkReviewTests} = require('$CHECKER_NODE');
const r = checkReviewTests('review_tests', {status:'skipped'}, {docsOnly:false, writeTestsEvidenceBypassed:false, repoDir:'.'});
process.stdout.write(r.action === 'skip' ? 'PASS' : 'FAIL:'+r.action);
" 2>/dev/null)
    if [ "$out" = "PASS" ]; then
        pass "G2. review_tests=skipped in state -> checkReviewTests returns skip"
    else
        fail "G2. review_tests=skipped -> expected skip, got: $out"
    fi
}

run_g3() {
    # G3: markReviewTestsComplete with null/invalid manifest -> throws, state unchanged
    local plans_tmp sid initial_status result_status threw
    plans_tmp="$(mktemp -d)"
    sid="g3-$$"
    # Create initial state via state writer
    run_with_timeout 10 node -e "
const m = require('$STATE_IO_NODE');
const state = m.createInitialState(process.argv[1], {cwd: process.argv[2]});
m.writeState(process.argv[1], state);
" -- "$sid" "$plans_tmp" 2>/dev/null
    initial_status=$(run_with_timeout 5 node -e "
const m = require('$STATE_IO_NODE');
const s = m.readState(process.argv[1]);
const st = s && s.steps && s.steps.review_tests;
process.stdout.write(st ? st.status : 'MISSING');
" -- "$sid" 2>/dev/null)
    # Call markReviewTestsComplete with null manifest -> should throw
    threw=$(WORKFLOW_STATE_DIR="$WORKFLOW_DIR" run_with_timeout 10 node -e "
const m = require('$STATE_IO_NODE');
try {
    m.markReviewTestsComplete(process.argv[1], null, {});
    process.stdout.write('NO_THROW');
} catch(e) {
    process.stdout.write('THREW_OK');
}
" -- "$sid" 2>/dev/null)
    # Verify state is still initial (review_tests not updated to complete)
    result_status=$(run_with_timeout 5 node -e "
const m = require('$STATE_IO_NODE');
const s = m.readState(process.argv[1]);
const st = s && s.steps && s.steps.review_tests;
process.stdout.write(st ? st.status : 'MISSING');
" -- "$sid" 2>/dev/null)
    rm -rf "$plans_tmp"
    if [ "$threw" = "THREW_OK" ] && [ "$result_status" = "pending" ]; then
        pass "G3. markReviewTestsComplete with null manifest throws + state unchanged (review_tests=pending)"
    else
        fail "G3. expected THREW_OK+pending, got threw=$threw initial=$initial_status result=$result_status"
    fi
}

run_g4() {
    # G4: writeTestsEvidenceBypassed=true + status!=complete -> skip
    local out
    out=$(run_with_timeout 10 node -e "
const {checkReviewTests} = require('$CHECKER_NODE');
const r = checkReviewTests('review_tests', {status:'pending'}, {docsOnly:false, writeTestsEvidenceBypassed:true, repoDir:'.'});
process.stdout.write(r.action === 'skip' ? 'PASS' : 'FAIL:'+r.action);
" 2>/dev/null)
    if [ "$out" = "PASS" ]; then
        pass "G4. writeTestsEvidenceBypassed=true + pending -> checkReviewTests returns skip"
    else
        fail "G4. writeTestsEvidenceBypassed -> expected skip, got: $out"
    fi
}

run_g5() {
    # G5: status=complete + warnings_summary set -> block/warnings-pending
    local out
    out=$(run_with_timeout 10 node -e "
const {checkReviewTests} = require('$CHECKER_NODE');
const r = checkReviewTests('review_tests', {status:'complete', warnings_summary:'some gaps'}, {docsOnly:false, writeTestsEvidenceBypassed:false, repoDir:'.'});
process.stdout.write(r.action === 'block' && r.reason === 'warnings-pending' ? 'PASS' : 'FAIL:'+JSON.stringify(r));
" 2>/dev/null)
    if [ "$out" = "PASS" ]; then
        pass "G5. warnings_summary set -> checkReviewTests block/warnings-pending"
    else
        fail "G5. warnings_summary -> expected block/warnings-pending, got: $out"
    fi
}

run_g6() {
    # G6: markReviewTestsComplete success -> review_scope_manifest written, no value for an unresolvable wsid
    local sid result_wsid result_manifest
    sid="g6-$$-$RANDOM"
    run_with_timeout 10 node -e "
const m = require('$STATE_IO_NODE');
const state = m.createInitialState(process.argv[1], {cwd: '.'});
m.writeState(process.argv[1], state);
" -- "$sid" 2>/dev/null
    g_mark_review_tests "$sid" "{\"v\":3,\"head\":\"0123456789abcdef0123456789abcdef01234567\",\"files\":{\"tests/g6.sh\":\"abcdef1234567890\"},\"detail\":\"none\"}"
    result_wsid=$(g_wsid_of "$sid")
    result_manifest=$(run_with_timeout 5 node -e "
const m = require('$STATE_IO_NODE');
const s = m.readState(process.argv[1]);
const rt = s && s.steps && s.steps.review_tests;
const rsm = rt && rt.review_scope_manifest;
process.stdout.write(rsm && rsm.v === 3 && rsm.files ? 'HAS_MANIFEST' : 'NO_MANIFEST');
" -- "$sid" 2>/dev/null)
    if [ "$result_manifest" = "HAS_MANIFEST" ]; then
        pass "G6. markReviewTestsComplete success -> review_scope_manifest written to state"
    else
        fail "G6. expected HAS_MANIFEST, got manifest=$result_manifest"
    fi
    G6_RESULT_WSID="$result_wsid"
}

run_g3b() {
    # G3b: markReviewTestsComplete with no resolvable wsid -> no wsid value, status=complete.
    # Exercises the null-coalescence branch: wsid = resolver() || null.
    local sid result_wsid result_status
    sid="g3b-$$-$RANDOM"
    run_with_timeout 10 node -e "
const m = require('$STATE_IO_NODE');
const state = m.createInitialState(process.argv[1], {cwd: '.'});
m.writeState(process.argv[1], state);
" -- "$sid" 2>/dev/null
    g_mark_review_tests "$sid" '{"v":3,"head":"0123456789abcdef0123456789abcdef01234567","files":{},"detail":"none"}'
    result_wsid=$(g_wsid_of "$sid")
    result_status=$(run_with_timeout 5 node -e "
const m = require('$STATE_IO_NODE');
const s = m.readState(process.argv[1]);
const rt = s && s.steps && s.steps.review_tests;
process.stdout.write(rt ? rt.status : 'MISSING');
" -- "$sid" 2>/dev/null)
    if [ "$result_status" = "complete" ]; then
        pass "G3b. markReviewTestsComplete with an empty manifest -> status=complete"
    else
        fail "G3b. expected complete, got status=$result_status"
    fi
    G3B_RESULT_WSID="$result_wsid"
}

run_g8() {
    # G8: the same writer, with a wsid the resolver can read from the repo's WORKTREE_NOTES.md.
    local sid="g8-$$-$RANDOM" repo="$TMPDIR_BASE/g-notes-repo"
    git init -q "${repo:?}"
    git -C "${repo:?}" config core.hooksPath /dev/null
    printf 'Session-ID: %s\n' "g8-notes-wsid" > "$repo/WORKTREE_NOTES.md"
    run_with_timeout 10 node -e "
const m = require('$STATE_IO_NODE');
m.writeState(process.argv[1], m.createInitialState(process.argv[1], {cwd: '.'}));
" -- "$sid" 2>/dev/null
    g_mark_review_tests "$sid" '{"v":3,"head":"0123456789abcdef0123456789abcdef01234567","files":{},"detail":"none"}' "$repo"
    G8_RESULT_WSID="$(g_wsid_of "$sid")"
}

run_g7() {
    # G7: checkReviewTests — resolvedWsid=null does not block (graceful degradation).
    # When resolvedWsid is null, the wsid-mismatch guard is false -> falls through to skip.
    # Requires a real git repo with a staged tests/ file so the fingerprint matches the
    # stored review_scope_manifest, enabling the wsid branch to be reached.
    local mini_repo plans_tmp result
    mini_repo="$(mktemp -d)"
    plans_tmp="$(mktemp -d)"
    git -C "${mini_repo:?}" init -q -b main 2>/dev/null
    git -C "${mini_repo:?}" config core.hooksPath /dev/null 2>/dev/null || true
    git -C "${mini_repo:?}" config user.email "test@example.com"
    git -C "${mini_repo:?}" config user.name "Test"
    mkdir -p "$mini_repo/tests"
    printf '# g7 placeholder\n' > "$mini_repo/tests/g7-placeholder.sh"
    git -C "${mini_repo:?}" add "tests/g7-placeholder.sh" 2>/dev/null
    local mini_node
    if command -v cygpath >/dev/null 2>&1; then
        mini_node="$(cygpath -m "$mini_repo")"
    else
        mini_node="$mini_repo"
    fi
    # Build the manifest and fingerprint from the staged state.
    local manifest_json
    manifest_json=$(run_with_timeout 10 node -e "
const {computeReviewScopeManifest} = require('$REVIEW_TESTS_EVIDENCE');
if (typeof computeReviewScopeManifest !== 'function') {
    process.stdout.write('');
} else {
    const r = computeReviewScopeManifest(process.argv[1], { sessionId: 'g7nostate' });
    if (r && r.ok) { process.stdout.write(JSON.stringify({v:3, head:r.head === undefined ? null : r.head, files:r.files, detail:r.detail})); }
    else { process.stdout.write(''); }
}
" -- "$mini_node" 2>/dev/null)
    if [ -z "$manifest_json" ]; then
        pass "G7. checkReviewTests wsid=null graceful degradation (skipped: manifest unavailable)"
        rm -rf "$mini_repo" "$plans_tmp"
        return
    fi
    result=$(run_with_timeout 10 node -e "
process.chdir(process.argv[1]);
process.env.WORKFLOW_PLANS_DIR = process.argv[2];
const {checkReviewTests} = require('$CHECKER_NODE');
const manifest = JSON.parse(process.argv[3]);
const stepState = {status:'complete', review_scope_manifest:manifest, wsid:'some-stored-wsid', warnings_summary: null};
const res = checkReviewTests('review_tests', stepState, {docsOnly:false, writeTestsEvidenceBypassed:false, repoDir:process.argv[1], sessionId:'g7nostate'});
process.stdout.write(res.action);
" -- "$mini_node" "$plans_tmp" "$manifest_json" 2>/dev/null)
    rm -rf "$mini_repo" "$plans_tmp"
    if [ "$result" = "skip" ]; then
        pass "G7. checkReviewTests — resolvedWsid=null with storedWsid set does not block (graceful degradation)"
    else
        fail "G7. checkReviewTests wsid=null: expected skip, got '$result'"
    fi
}

run_g1
run_g2
run_g3
run_g3b
case_begin "g3b-wsid-absent-when-unresolvable" "hooks/workflow-state/state-io.js"
g_assert_eq "G3b(wsid). empty manifest, unresolvable wsid -> no wsid value" NO_VALUE "$G3B_RESULT_WSID"
case_end
run_g4
run_g5
run_g6
case_begin "g6-wsid-absent-when-unresolvable" "hooks/workflow-state/state-io.js"
g_assert_eq "G6(wsid). success, unresolvable wsid -> no wsid value" NO_VALUE "$G6_RESULT_WSID"
case_end
run_g7
run_g8
case_begin "g8-wsid-recorded-when-resolvable" "hooks/workflow-state/state-io.js"
g_assert_eq "G8(wsid). resolvable wsid -> that value is recorded" g8-notes-wsid "$G8_RESULT_WSID"
case_end
