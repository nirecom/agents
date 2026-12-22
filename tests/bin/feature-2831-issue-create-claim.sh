#!/bin/bash
# Tests: bin/github-issues/issue-create-dispatch.sh, bin/github-issues/issue-create-dispatch/claim.sh, bin/github-issues/issue-create.sh
# Tags: TL2, scope:issue-specific, issue-2831, issue-create, claim, dispatch, workflow-off, cross-repo, gh-stub
set -u

# #2831: one reviewed final artifact files at most once. The dispatcher takes the claim; the choke
# point (issue-create.sh) records the attempt before `gh issue create` and the creation after it.
# A checkout copy runs with PATH-first mocks: gh (logs argv + GH_REPO), and stubbed preflight,
# resolve-project and ensure-board-card that log their arguments. No real forge is reached.
# Only verdict reopen takes no claim (detail plan, dispatcher section); CN asserts that
# verdict none files once and leaves the claim spent.
# # TL3 gap
#   - A real gh issue create on github.com and the real Projects v2 attach are not exercised;
#     closest-to-action mitigation: the user verification of the detail plan, by hand.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/node-entry-sandbox.sh"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/script-checkout-fixture.sh"

TMPROOT="$(make_tmp)"
readonly TMPROOT
trap 'rm -rf "$TMPROOT"' EXIT
harness_isolate "$TMPROOT"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/issue-create-artifact-fixture.sh"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPROOT/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR" "$TMPROOT/neutral" "$TMPROOT/mock-bin"
export ISSUE_CREATE_SKIP_SCHEMA=1
unset GH_REPO REPO_OVERRIDE ISSUE_CREATE_CLAIM ISSUE_CREATE_SKILL

SID_ON="f2831-claim-on"
SID_OFF="f2831-claim-off"
CLAIMS="$WORKFLOW_STATE_DIR/issue-create-claims"
CO="$TMPROOT/co"
GI="$CO/bin/github-issues"

script_checkout_fixture_copy "$CO" bin hooks || exit 1
node_entry_sandbox_copy "$CO" bin/scan-outbound.sh || exit 1
while IFS= read -r f; do
    [ -n "$f" ] && [ ! -e "$CO/$f" ] && mkdir -p "$CO/$(dirname "$f")" && cp -p "$SCRIPT_CHECKOUT_ROOT/$f" "$CO/$f"
done < <(git -C "$SCRIPT_CHECKOUT_ROOT" ls-files --others --exclude-standard -- bin hooks)
: > "$CO/.private-info-allowlist"
: > "$CO/.private-info-blocklist"
# The cwd is no GitHub checkout: only an explicit target repo may make issue-create.sh treat it as GitHub.
printf '#!/usr/bin/env bash\nexit 1\n' > "$CO/bin/is-github-dotcom-remote"
printf '#!/usr/bin/env bash\nprintf "preflight %%s\\n" "$*" >> "$MOCK_LOG_DIR/calls.log"\nexit 0\n' > "$GI/issue-create-preflight.sh"
printf '#!/usr/bin/env bash\nprintf "ebc %%s\\n" "$*" >> "$MOCK_LOG_DIR/calls.log"\necho "BOARD_CARD=added issue=1 reason=ok"\n' > "$GI/ensure-board-card.sh"
printf '%s\n' 'resolve_project_for_repo() {' \
    '    printf "resolve %s\n" "$*" >> "$MOCK_LOG_DIR/calls.log"' \
    '    RESOLVED_OWNER=example-owner; RESOLVED_PROJECT_NUM=1; RESOLVED_PROJECT_ID=PVT_x; RESOLVED_CONTENT_DATE_FIELD_ID=F_x' \
    '    RESOLVED_STATUS=resolved; return 0' '}' > "$GI/lib/resolve-project.sh"
chmod +x "$CO/bin/is-github-dotcom-remote" "$GI/issue-create-preflight.sh" "$GI/ensure-board-card.sh"

# gh mock: every call logs one line "gh <argv> | GH_REPO=<env>" (argv newlines folded to spaces). `issue create` sleeps MOCK_SLEEP seconds and
# fails from the MOCK_FAIL_FROM-th create on; `auth status` writes MOCK_SET_OFF (a WORKFLOW_OFF marker).
cat > "$TMPROOT/mock-bin/gh" <<'MOCKGH'
#!/usr/bin/env bash
argv1="$*"
printf 'gh %s | GH_REPO=%s\n' "${argv1//$'\n'/ }" "${GH_REPO:-}" >> "$MOCK_LOG_DIR/gh-calls.log"
case "$1 ${2:-}" in
  "auth status")
    [ -n "${MOCK_SET_OFF:-}" ] && printf '{"set_at":"2026-01-01T00:00:00.000Z"}\n' > "$MOCK_SET_OFF"
    echo "scopes: 'project', 'repo'"; exit 0 ;;
  "repo view") echo "example-owner/cwd-repo"; exit 0 ;;
  "issue create")
    [ -n "${MOCK_SLEEP:-}" ] && sleep "$MOCK_SLEEP"
    n="$(grep -c '^gh issue create' "$MOCK_LOG_DIR/gh-calls.log")"
    [ -n "${MOCK_FAIL_FROM:-}" ] && [ "$n" -ge "$MOCK_FAIL_FROM" ] && exit 1
    echo "https://github.com/example-owner/example-repo/issues/$((100 + n))"; exit 0 ;;
esac
exit 0
MOCKGH
chmod +x "$TMPROOT/mock-bin/gh"
MOCK_BIN="$TMPROOT/mock-bin"
command -v cygpath >/dev/null 2>&1 && MOCK_BIN="$(cygpath -u "$MOCK_BIN")"
export PATH="$MOCK_BIN:$PATH"
if ! [ "$(command -v gh 2>/dev/null)" -ef "$MOCK_BIN/gh" ]; then
    echo "FATAL: gh does not resolve to the mock; aborting before any real gh call"
    exit 1
fi

CASE_N=0
new_case() {
    CASE_N=$((CASE_N + 1))
    export MOCK_LOG_DIR="$TMPROOT/case-$CASE_N"
    mkdir -p "$MOCK_LOG_DIR"
    : > "$MOCK_LOG_DIR/gh-calls.log"
    : > "$MOCK_LOG_DIR/calls.log"
    unset MOCK_SLEEP MOCK_FAIL_FROM MOCK_SET_OFF
}
# art <name> [target_repo] [status] [verdict] — a final artifact with its own claim key (random
# target); prints its node-form path.
art() {
    local p="$TMPROOT/art/$1.json"
    ica_write_artifact "$p" "${2:-example-owner/example-repo}" "${3:-upheld}" "${4:-sibling}" rand || return 1
    np "$p"
}
creates() { grep -c '^gh issue create' "$MOCK_LOG_DIR/gh-calls.log"; }
state_of() { ica_claim_state "$(ica_sha "$1")"; }
ERR=""
# run_d <sid> <dispatcher args...> / run_ic <sid> — RC, ERR; stdout in $MOCK_LOG_DIR/out.
run_d() {
    local sid="$1"; shift
    RC=0
    ( cd "$TMPROOT/neutral" && export CLAUDE_CODE_SESSION_ID="$sid" && run_with_timeout 60 bash "$GI/issue-create-dispatch.sh" "$@" ) >"$MOCK_LOG_DIR/out" 2>"$MOCK_LOG_DIR/err" || RC=$?
    ERR="$(head -c 600 "$MOCK_LOG_DIR/err")"
}
run_ic() {
    RC=0
    ( cd "$TMPROOT/neutral" && export CLAUDE_CODE_SESSION_ID="$1" && run_with_timeout 60 bash "$GI/issue-create.sh" "${BODY[@]}" ) >"$MOCK_LOG_DIR/out" 2>"$MOCK_LOG_DIR/err" || RC=$?
    ERR="$(head -c 600 "$MOCK_LOG_DIR/err")"
}
# bg_d <i> <artifact> — one background dispatch; its exit code lands in rc-<i>.
bg_d() {
    ( cd "$TMPROOT/neutral" && export CLAUDE_CODE_SESSION_ID="$SID_ON" && run_with_timeout 60 bash "$GI/issue-create-dispatch.sh" "${SIB[@]}" --final-artifact "$2" -- "${BODY[@]}" ) >/dev/null 2>&1
    echo "$?" > "$MOCK_LOG_DIR/rc-$1"
}
SIB=(--verdict sibling --related 1)
BODY=(--title "clean title" --body "ordinary body" --origin-session "$SID_ON")
st() { printf 'rc=%s creates=%s err=[%s] gh=[%s]' "$RC" "$(creates)" "$ERR" "$(head -c 400 "$MOCK_LOG_DIR/gh-calls.log")"; }

case_begin "C1 N parallel dispatches of one artifact file exactly once" "bin/github-issues/issue-create-dispatch/claim.sh"
new_case
A="$(art c1)"
export MOCK_SLEEP=2
bg_d 1 "$A" &
bg_d 2 "$A" &
bg_d 3 "$A" &
bg_d 4 "$A" &
wait
OK="$(cat "$MOCK_LOG_DIR"/rc-* | grep -cx 0)"
if [ "$OK" -eq 1 ] && [ "$(creates)" -eq 1 ] && [ "$(state_of "$A")" = "spent" ]; then
    pass "C1: 4 parallel dispatches -> one success, one gh issue create, claim spent"
else
    fail "C1: ok=$OK creates=$(creates) state=$(state_of "$A")"
fi
case_end

case_begin "C2 a failure before any create releases the claim; the retry files; a third run is refused" "bin/github-issues/issue-create-dispatch/claim.sh"
new_case
A="$(art c2)"
run_d "$SID_ON" "${SIB[@]}" --final-artifact "$A" -- --title "clean title" --body "leak 10.0.0.1 here" --origin-session "$SID_ON"
if [ "$RC" -ne 0 ] && [ "$(creates)" -eq 0 ] && [ "$(state_of "$A")" = "absent" ]; then
    pass "C2: scan block before the create -> non-zero, no create, claim released"
else
    fail "C2: release: $(st) state=$(state_of "$A")"
fi
run_d "$SID_ON" "${SIB[@]}" --final-artifact "$A" -- "${BODY[@]}"
if [ "$RC" -eq 0 ] && [ "$(creates)" -eq 1 ] && [ "$(state_of "$A")" = "spent" ]; then
    pass "C2: the retry with the same artifact files once and spends the claim"
else
    fail "C2: retry: $(st) state=$(state_of "$A")"
fi
run_d "$SID_ON" "${SIB[@]}" --final-artifact "$A" -- "${BODY[@]}"
if [ "$RC" -eq 2 ] && [ "$(creates)" -eq 1 ]; then
    pass "C2: a spent artifact is refused with exit 2 and no further create"
else
    fail "C2: reuse: $(st)"
fi
case_end

case_begin "C3 make-parent that created the parent and then failed leaves the claim spent" "bin/github-issues/issue-create-dispatch/claim.sh"
new_case
A="$(art c3 example-owner/example-repo upheld make-parent)"
export MOCK_FAIL_FROM=2
run_d "$SID_ON" --verdict make-parent --children 5 --final-artifact "$A" -- "${BODY[@]}"
if [ "$RC" -ne 0 ] && grep -q 'Stranded meta parent' "$MOCK_LOG_DIR/err" && [ "$(state_of "$A")" = "spent" ]; then
    pass "C3: one issue created before the failure -> claim spent"
else
    fail "C3: $(st) state=$(state_of "$A")"
fi
case_end

case_begin "C4 a failed record-created after a successful gh create still spends the claim" "bin/github-issues/issue-create.sh"
new_case
A="$(art c4)"
mkdir -p "$CLAIMS/$(ica_sha "$A").created"
run_d "$SID_ON" "${SIB[@]}" --final-artifact "$A" -- "${BODY[@]}"
if [ "$RC" -eq 0 ] && [ "$(creates)" -eq 1 ] && [ "$(state_of "$A")" = "spent" ] && tail -n 1 "$MOCK_LOG_DIR/out" | grep -q '/issues/'; then
    pass "C4: record-created failure -> warn only, URL printed, claim spent"
else
    fail "C4: $(st) state=$(state_of "$A")"
fi
case_end

case_begin "C5 a failed record-attempt stops before gh issue create" "bin/github-issues/issue-create.sh"
new_case
A="$(art c5)"
mkdir -p "$CLAIMS/$(ica_sha "$A").attempts"
run_d "$SID_ON" "${SIB[@]}" --final-artifact "$A" -- "${BODY[@]}"
if [ "$RC" -ne 0 ] && [ "$(creates)" -eq 0 ]; then
    pass "C5: record-attempt failure -> non-zero, gh issue create never called"
else
    fail "C5: $(st)"
fi
case_end

case_begin "C6 issue-create.sh refuses to file without an active claim" "bin/github-issues/issue-create.sh"
new_case
run_ic "$SID_ON"
if [ "$RC" -eq 2 ] && [ "$(creates)" -eq 0 ] && grep -qi 'dispatch' "$MOCK_LOG_DIR/err"; then
    pass "C6: no ISSUE_CREATE_CLAIM -> exit 2, no create, the message points at the dispatcher"
else
    fail "C6: no claim: $(st)"
fi
export ISSUE_CREATE_CLAIM="0000000000000000000000000000000000000000000000000000000000000000"
run_ic "$SID_ON"
unset ISSUE_CREATE_CLAIM
if [ "$RC" -eq 2 ] && [ "$(creates)" -eq 0 ]; then
    pass "C6: a claim that is not active -> exit 2, no create"
else
    fail "C6: inactive claim: $(st)"
fi
case_end

case_begin "C7 a target repo that disagrees with the artifact is refused before any claim" "bin/github-issues/issue-create-dispatch/claim.sh"
new_case
A="$(art c7)"
export GH_REPO=other-owner/other-repo
run_d "$SID_ON" "${SIB[@]}" --final-artifact "$A" -- "${BODY[@]}"
unset GH_REPO
if [ "$RC" -eq 2 ] && [ "$(creates)" -eq 0 ] && [ "$(state_of "$A")" = "absent" ]; then
    pass "C7: GH_REPO mismatch -> exit 2, no create, no claim"
else
    fail "C7: GH_REPO: $(st) state=$(state_of "$A")"
fi
run_d "$SID_ON" "${SIB[@]}" --final-artifact "$A" -- "${BODY[@]}" --repo other-owner/other-repo
if [ "$RC" -eq 2 ] && [ "$(creates)" -eq 0 ] && [ "$(state_of "$A")" = "absent" ]; then
    pass "C7: passthrough --repo mismatch -> exit 2, no create, no claim"
else
    fail "C7: --repo: $(st) state=$(state_of "$A")"
fi
run_d "$SID_ON" "${SIB[@]}" -- "${BODY[@]}"
if [ "$RC" -eq 2 ] && [ "$(creates)" -eq 0 ] && grep -q '/issue-create' "$MOCK_LOG_DIR/err"; then
    pass "C7: no --final-artifact outside WORKFLOW_OFF -> exit 2 naming /issue-create"
else
    fail "C7: no artifact: $(st)"
fi
case_end

case_begin "C8 the artifact's target repo reaches gh issue create, resolve-project and ensure-board-card" "bin/github-issues/issue-create.sh"
new_case
A="$(art c8 example-owner/target-repo)"
run_d "$SID_ON" "${SIB[@]}" --final-artifact "$A" -- "${BODY[@]}"
ICL="$(grep '^gh issue create' "$MOCK_LOG_DIR/gh-calls.log")"
if [ "$RC" -eq 0 ] && printf '%s' "$ICL" | grep -q -- '--repo example-owner/target-repo' \
    && printf '%s' "$ICL" | grep -q 'GH_REPO=example-owner/target-repo' \
    && grep -q '^resolve .*--repo example-owner/target-repo' "$MOCK_LOG_DIR/calls.log" \
    && grep -q '^ebc .*--repo example-owner/target-repo' "$MOCK_LOG_DIR/calls.log" \
    && grep -q '^preflight .*--repo example-owner/target-repo' "$MOCK_LOG_DIR/calls.log"; then
    pass "C8: --repo of the target reaches create, resolver, board card and preflight from a non-GitHub cwd"
else
    fail "C8: $(st) calls=[$(cat "$MOCK_LOG_DIR/calls.log")]"
fi
case_end

case_begin "CN verdict none files once with a reviewed artifact" "bin/github-issues/issue-create-dispatch.sh"
new_case
A="$(art cn example-owner/example-repo upheld none)"
run_d "$SID_ON" --verdict none --final-artifact "$A" -- "${BODY[@]}"
if [ "$RC" -eq 0 ] && [ "$(creates)" -eq 1 ] && [ "$(state_of "$A")" = "spent" ]; then
    pass "CN: --verdict none -> one create, claim spent"
else
    fail "CN: $(st) state=$(state_of "$A")"
fi
case_end

case_begin "C9 WORKFLOW_OFF files without an artifact and with a skipped one, aimed at target_repo" "bin/github-issues/issue-create-dispatch/claim.sh"
ica_workflow_off "$SID_OFF"
new_case
run_d "$SID_OFF" "${SIB[@]}" -- "${BODY[@]}"
if [ "$RC" -eq 0 ] && [ "$(creates)" -eq 1 ]; then
    pass "C9: WORKFLOW_OFF without --final-artifact -> files"
else
    fail "C9: no artifact: $(st)"
fi
new_case
A="$(art c9 example-owner/off-repo skipped)"
run_d "$SID_OFF" "${SIB[@]}" --final-artifact "$A" -- "${BODY[@]}"
ICL="$(grep '^gh issue create' "$MOCK_LOG_DIR/gh-calls.log")"
if [ "$RC" -eq 0 ] && printf '%s' "$ICL" | grep -q 'GH_REPO=example-owner/off-repo' && printf '%s' "$ICL" | grep -q -- '--repo example-owner/off-repo'; then
    pass "C9: WORKFLOW_OFF + skipped artifact -> files into target_repo through GH_REPO"
else
    fail "C9: skipped: $(st)"
fi
new_case
A="$(art c9b example-owner/off-repo skipped)"
run_d "$SID_ON" "${SIB[@]}" --final-artifact "$A" -- "${BODY[@]}"
if [ "$RC" -eq 2 ] && [ "$(creates)" -eq 0 ]; then
    pass "C9: the same skipped artifact outside WORKFLOW_OFF -> exit 2, no create"
else
    fail "C9: skipped without OFF: $(st)"
fi
case_end

case_begin "C10 WORKFLOW_OFF raised after the dispatch claimed still spends the claim" "bin/github-issues/issue-create.sh"
new_case
SID_LATE="f2831-claim-late"
A="$(art c10)"
export MOCK_SET_OFF="$WORKFLOW_STATE_DIR/$SID_LATE.workflow-off"
run_d "$SID_LATE" "${SIB[@]}" --final-artifact "$A" -- --title "clean title" --body "ordinary body" --origin-session "$SID_LATE"
if [ -f "$MOCK_SET_OFF" ] && [ "$RC" -eq 0 ] && [ "$(creates)" -eq 1 ] && [ "$(state_of "$A")" = "spent" ]; then
    pass "C10: OFF set mid-run -> the attempt is still recorded, claim spent"
else
    fail "C10: $(st) state=$(state_of "$A")"
fi
case_end

case_begin "C11 REPO_OVERRIDE must agree with the artifact's target_repo" "bin/github-issues/issue-create-dispatch/claim.sh"
new_case
A="$(art c11 example-owner/target-repo)"
export REPO_OVERRIDE=other-owner/other-repo
run_d "$SID_ON" "${SIB[@]}" --final-artifact "$A" -- "${BODY[@]}"
unset REPO_OVERRIDE
if [ "$RC" -eq 2 ] && [ "$(creates)" -eq 0 ] && [ "$(state_of "$A")" = "absent" ] && grep -q 'REPO_OVERRIDE=other-owner/other-repo' "$MOCK_LOG_DIR/err"; then
    pass "C11: REPO_OVERRIDE mismatch -> exit 2, no create, no claim"
else
    fail "C11: mismatch: $(st) state=$(state_of "$A")"
fi
export REPO_OVERRIDE=example-owner/target-repo
run_d "$SID_ON" "${SIB[@]}" --final-artifact "$A" -- "${BODY[@]}"
unset REPO_OVERRIDE
ICL="$(grep '^gh issue create' "$MOCK_LOG_DIR/gh-calls.log")"
if [ "$RC" -eq 0 ] && [ "$(creates)" -eq 1 ] && [ "$(state_of "$A")" = "spent" ] \
    && printf '%s' "$ICL" | grep -q -- '--repo example-owner/target-repo' \
    && printf '%s' "$ICL" | grep -q 'GH_REPO=example-owner/target-repo'; then
    pass "C11: matching REPO_OVERRIDE -> accepted, create targets target_repo"
else
    fail "C11: match: $(st) state=$(state_of "$A")"
fi
case_end

case_begin "C12 WORKFLOW_OFF ignores a disagreeing REPO_OVERRIDE when an artifact names the target" "bin/github-issues/issue-create-dispatch/claim.sh"
new_case
A="$(art c12 example-owner/off-repo skipped)"
export REPO_OVERRIDE=other-owner/other-repo
run_d "$SID_OFF" "${SIB[@]}" --final-artifact "$A" -- "${BODY[@]}"
unset REPO_OVERRIDE
ICL="$(grep '^gh issue create' "$MOCK_LOG_DIR/gh-calls.log")"
if [ "$RC" -eq 0 ] && [ "$(creates)" -eq 1 ] \
    && printf '%s' "$ICL" | grep -q -- '--repo example-owner/off-repo' \
    && printf '%s' "$ICL" | grep -q 'GH_REPO=example-owner/off-repo' \
    && ! printf '%s' "$ICL" | grep -q 'other-owner/other-repo'; then
    pass "C12: WORKFLOW_OFF + REPO_OVERRIDE mismatch -> files into target_repo"
else
    fail "C12: $(st)"
fi
case_end

[ "$FAIL" -eq 0 ]
