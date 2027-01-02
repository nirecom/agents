#!/bin/bash
# Tests: bin/github-issues/issue-create-claim, bin/github-issues/issue-create-dispatch/claim.sh, bin/github-issues/issue-create-dispatch.sh, hooks/lib/issue-create-artifact/content.js, hooks/lib/issue-create-artifact.js
# Tags: TL2, scope:issue-specific, issue-3342, issue-create, claim, dispatch, filing-approval, workflow-off, gh-stub, test-lang-exception:e2e
set -u

# #3342: an artifact no reviewer completed is filed only as the user approved it: the same title, body
# or manifest, and once. The dispatcher hands the content to the claim CLI on stdin.
# A checkout copy runs with a PATH-first gh mock; no real forge is reached.
# # TL3 gap
#   - A real dialog answer followed by a real gh issue create on github.com is not exercised.
#     Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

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
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR" "$TMPROOT/neutral" "$TMPROOT/mock-bin" "$TMPROOT/f"
export ISSUE_CREATE_SKIP_SCHEMA=1
unset GH_REPO REPO_OVERRIDE ISSUE_CREATE_CLAIM ISSUE_CREATE_SKILL CLAUDE_CODE_SESSION_ID

FX="$(np "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3342-dispatch-unreviewed/fixture.js")"
CO="$TMPROOT/co"
GI="$CO/bin/github-issues"
CLAIM_CLI="$(np "$GI/issue-create-claim")"

script_checkout_fixture_copy "$CO" bin hooks || exit 1
node_entry_sandbox_copy "$CO" bin/scan-outbound.sh || exit 1
while IFS= read -r f; do
    [ -n "$f" ] && [ ! -e "$CO/$f" ] && mkdir -p "$CO/$(dirname "$f")" && cp -p "$SCRIPT_CHECKOUT_ROOT/$f" "$CO/$f"
done < <(git -C "$SCRIPT_CHECKOUT_ROOT" ls-files --others --exclude-standard -- bin hooks)
: > "$CO/.private-info-allowlist"
: > "$CO/.private-info-blocklist"
printf '#!/usr/bin/env bash\nexit 1\n' > "$CO/bin/is-github-dotcom-remote"
printf '#!/usr/bin/env bash\nexit 0\n' > "$GI/issue-create-preflight.sh"
printf '#!/usr/bin/env bash\necho "BOARD_CARD=added issue=1 reason=ok"\n' > "$GI/ensure-board-card.sh"
# Node never sees the bash gh mock; the <user> block guard has its own test.
printf '#!/usr/bin/env node\n' > "$CO/bin/user-block-guard"
printf '%s\n' 'resolve_project_for_repo() {' \
    '    RESOLVED_OWNER=example-owner; RESOLVED_PROJECT_NUM=1; RESOLVED_PROJECT_ID=PVT_x; RESOLVED_CONTENT_DATE_FIELD_ID=F_x' \
    '    RESOLVED_STATUS=resolved; return 0' '}' > "$GI/lib/resolve-project.sh"
chmod +x "$CO/bin/is-github-dotcom-remote" "$GI/issue-create-preflight.sh" "$GI/ensure-board-card.sh"

# gh mock: logs each call; issue 50 is a meta parent; `issue reopen` fails under MOCK_REOPEN_FAIL.
cat > "$TMPROOT/mock-bin/gh" <<'MOCKGH'
#!/usr/bin/env bash
argv1="$*"
printf 'gh %s\n' "${argv1//$'\n'/ }" >> "$MOCK_LOG"
case "$1 ${2:-}" in
  "auth status") echo "scopes: 'project', 'repo'" ;;
  "repo view") echo "example-owner/example-repo" ;;
  "issue create") echo "https://github.com/example-owner/example-repo/issues/$((100 + $(grep -c '^gh issue create' "$MOCK_LOG")))" ;;
  "issue reopen") [ -z "${MOCK_REOPEN_FAIL:-}" ] || exit 1 ;;
  "issue view") case "$argv1" in *labels,title*) printf 'true\ntrue\n' ;; *state*) echo OPEN ;; *) echo "present body" ;; esac ;;
  "api graphql") echo 4242 ;;
  "api repos/"*) echo "[]" ;;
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

N=0
# new_finding <verdict> <target|-> [title] — SID, TITLE, BODY_F, MANIFEST_F (bulk only) and FINAL of one
# finding whose review ended without a result.
new_finding() {
    N=$((N + 1))
    local dir="$TMPROOT/f/$N" manifest=-
    mkdir -p "$dir"
    SID="f3342-dispatch-$N"; TITLE="${3:-clean title $N}"
    export MOCK_LOG="$dir/gh.log"
    : > "$MOCK_LOG"
    BODY_F="$(np "$dir/body.md")"; FINAL="$(np "$dir/final.json")"; MANIFEST_F="$(np "$dir/rows-bulk-dispatch-50.tsv")"
    printf '## Background\nordinary body %s\n' "$N" > "$dir/body.md"
    if [ "$1" = bulk-sub-of ]; then
        printf 'first child\tbody one\nsecond child\tbody two\n' > "$MANIFEST_F"
        manifest="$MANIFEST_F"
    fi
    printf '%s' "$TITLE" | node "$FX" final "$FINAL" "$1" "$2" "$BODY_F" "$manifest" || fail "fixture: final artifact"
}
approve() { node "$FX" approve "$SID" "$FINAL" || fail "fixture: approval"; }
# dispatch <dispatcher args...> — RC; stdout in $MOCK_LOG.out, stderr in $MOCK_LOG.err.
dispatch() {
    RC=0
    ( cd "$TMPROOT/neutral" && export CLAUDE_CODE_SESSION_ID="$SID" && run_with_timeout 60 bash "$GI/issue-create-dispatch.sh" --final-artifact "$FINAL" "$@" ) >"$MOCK_LOG.out" 2>"$MOCK_LOG.err" || RC=$?
}
writes() { grep -cE '^gh issue (create|reopen|comment|edit)' "$MOCK_LOG"; }
count() { grep -c "^gh issue $1" "$MOCK_LOG"; }
st() { printf 'rc=%s state=%s err=[%s] gh=[%s]' "$RC" "$(ica_claim_state "$(ica_sha "$FINAL")")" "$(head -c 400 "$MOCK_LOG.err")" "$(head -c 300 "$MOCK_LOG")"; }
# filed <label> <create|reopen> <times> — the run succeeded with that many writes and spent the claim.
filed() {
    if [ "$RC" -eq 0 ] && [ "$(count "$2")" -eq "$3" ] && [ "$(ica_claim_state "$(ica_sha "$FINAL")")" = spent ]; then pass "$1"; else fail "$1: $(st)"; fi
}
# refused <label> <writes so far> — exit 2 and nothing further written.
refused() {
    if [ "$RC" -eq 2 ] && [ "$(writes)" -eq "$2" ]; then pass "$1 -> refused, nothing written"; else fail "$1: $(st)"; fi
}

case_begin "plain-finding-files-once-with-the-approved-content" "bin/github-issues/issue-create-dispatch/claim.sh"
new_finding none -
dispatch --verdict none -- --title "$TITLE" --body-file "$BODY_F"
refused "before the approval" 0
approve
dispatch --verdict none -- --title "another title" --body-file "$BODY_F"
refused "a changed title" 0
cp "$BODY_F" "$BODY_F.keep"
printf 'one more line\n' >> "$BODY_F"
dispatch --verdict none -- --title "$TITLE" --body-file "$BODY_F"
refused "a changed body" 0
mv "$BODY_F.keep" "$BODY_F"
dispatch --verdict none -- --title "$TITLE" --body-file "$BODY_F"
filed "the approved title and body are filed" create 1
dispatch --verdict none -- --title "$TITLE" --body-file "$BODY_F"
refused "a second use" 1
case_end

case_begin "bulk-files-the-approved-manifest-only" "bin/github-issues/issue-create-dispatch/claim.sh"
new_finding bulk-sub-of 50
approve
cp "$MANIFEST_F" "$MANIFEST_F.keep"
printf 'third child\tbody three\n' >> "$MANIFEST_F"
dispatch --verdict bulk-sub-of --parent 50 --manifest "$MANIFEST_F" --
refused "a manifest with one more row" 0
mv "$MANIFEST_F.keep" "$MANIFEST_F"
dispatch --verdict bulk-sub-of --parent 50 --manifest "$MANIFEST_F" --
filed "every approved row is filed" create 2
case_end

case_begin "reopen-spends-its-approval-even-when-it-fails" "bin/github-issues/issue-create-dispatch/claim.sh"
REOPEN=(--verdict reopen --target 7 --merged-finding-file)
new_finding reopen 7
approve
dispatch --verdict reopen --target 7 --
refused "a reopen without a merged-finding file" 0
cp "$BODY_F" "$BODY_F.other"
printf 'one more line\n' >> "$BODY_F.other"
dispatch "${REOPEN[@]}" "$BODY_F.other" --
refused "another merged-finding file" 0
dispatch "${REOPEN[@]}" "$BODY_F" --
filed "the approved reopen runs" reopen 1
BEFORE="$(writes)"
dispatch "${REOPEN[@]}" "$BODY_F" --
refused "a second reopen" "$BEFORE"
new_finding reopen 7
approve
export MOCK_REOPEN_FAIL=1
dispatch "${REOPEN[@]}" "$BODY_F" --
unset MOCK_REOPEN_FAIL
if [ "$RC" -ne 0 ] && [ "$(count reopen)" -eq 1 ]; then pass "the forge refuses the reopen"; else fail "the failing reopen: $(st)"; fi
dispatch "${REOPEN[@]}" "$BODY_F" --
refused "a retry after a failed reopen" 1
case_end

case_begin "reviewed-artifacts-and-workflow-off-stay-as-they-were" "bin/github-issues/issue-create-dispatch/claim.sh"
new_finding reopen 7
ica_write_artifact "$FINAL" example-owner/example-repo upheld reopen 7
dispatch --verdict reopen --target 7 --merged-finding-file "$BODY_F" --
if [ "$RC" -eq 0 ] && [ "$(count reopen)" -eq 1 ] && [ "$(ica_claim_state "$(ica_sha "$FINAL")")" = absent ]; then
    pass "a reviewed reopen takes no claim"
else
    fail "a reviewed reopen: $(st)"
fi
new_finding none -
ica_workflow_off "$SID"
dispatch --verdict none -- --title "$TITLE" --body "typed here"
if [ "$RC" -eq 0 ] && [ "$(count create)" -eq 1 ]; then pass "WORKFLOW_OFF files without an approval"; else fail "WORKFLOW_OFF: $(st)"; fi
case_end

# claim_cli <validate|claim> [--content-stdin] — reads the content from stdin; RC and $MOCK_LOG.out/.err.
claim_cli() {
    local command="$1"; shift
    RC=0
    ( cd "$TMPROOT/neutral" && export CLAUDE_CODE_SESSION_ID="$SID" && run_with_timeout 60 node "$CLAIM_CLI" "$command" "$FINAL" "$@" ) >"$MOCK_LOG.out" 2>"$MOCK_LOG.err" || RC=$?
}
# shape <want rc> <label> <elements...> — validate with these NUL-ended elements; the last two are the
# manifest and the merged-finding file. A refusal must be the verdict of the CLI, not a usage error.
shape() {
    local want="$1" label="$2"; shift 2
    claim_cli validate --content-stdin < <(printf '%s\0' "$@")
    if [ "$RC" -eq "$want" ] && { [ "$want" -eq 0 ] || grep -q 'final artifact rejected' "$MOCK_LOG.err"; }; then
        pass "$label -> exit $want"
    else
        fail "$label: want $want, $(st)"
    fi
}

case_begin "content-is-read-in-one-shape-only" "hooks/lib/issue-create-artifact/content.js"
new_finding none -
approve
T=(--title "$TITLE"); B=(--body-file "$BODY_F")
shape 0 "title and body file" "${T[@]}" "${B[@]}" "" ""
shape 1 "--body" "${T[@]}" --body "ordinary body" "" ""
shape 1 "--title=…" "--title=$TITLE" "${B[@]}" "" ""
shape 1 "--title twice" "${T[@]}" "${T[@]}" "${B[@]}" "" ""
shape 1 "--body-file twice" "${T[@]}" "${B[@]}" "${B[@]}" "" ""
shape 1 "no title" "${B[@]}" "" ""
shape 1 "no body" "${T[@]}" "" ""
shape 1 "a body file that is gone" "${T[@]}" --body-file "$BODY_F.gone" "" ""
claim_cli validate
if [ "$RC" -eq 1 ]; then pass "validate without --content-stdin -> exit 1"; else fail "validate without --content-stdin: $(st)"; fi
claim_cli claim
if [ "$RC" -eq 1 ] && [ "$(ica_claim_state "$(ica_sha "$FINAL")")" = absent ]; then pass "claim without --content-stdin -> exit 1, no claim"; else fail "claim without --content-stdin: $(st)"; fi
new_finding bulk-sub-of 50
approve
shape 0 "a bulk manifest" "$MANIFEST_F" ""
shape 1 "a bulk manifest with --title" --title "first child" "$MANIFEST_F" ""
shape 1 "a bulk manifest with --body-file" --body-file "$BODY_F" "$MANIFEST_F" ""
case_end

case_begin "titles-with-shell-and-path-characters-pass-unchanged" "bin/github-issues/issue-create-dispatch/claim.sh"
# Git Bash rewrites an argument with a leading slash on its way to node; stdin is not rewritten.
# shellcheck disable=SC2016 # the titles are literal shell syntax
TITLES=(
    'run `date` and $(id) in the user'\''s shell'
    '/issue-create: 日本語の題名を残す' # lang-check: ignore -- a Japanese title is the input under test
)
for title in "${TITLES[@]}"; do
    new_finding none - "$title"
    approve
    dispatch --verdict none -- --title "$title" --body-file "$BODY_F"
    filed "filed: $title" create 1
    if grep '^gh issue create' "$MOCK_LOG" | grep -qF -- "--title $title"; then pass "unchanged: $title"; else fail "title reached gh changed: $(st)"; fi
done
case_end

[ "$FAIL" -eq 0 ]
