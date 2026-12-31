#!/usr/bin/env bash
# tests/skills/feature-2063-prefill-comments-contract/skill-contract.sh
# Tests: skills/workflow-init/SKILL.md, bin/workflow/render-issue-comments
# Tags: workflow-init, issue-comments, tl2, scope:issue-specific

# W3b (#2063): the render command the workflow-init driver prints, executed against a real two-issue driver session.

# TL3 gap: whether the agent performs the printed steps is not observable — only
# the command it is told to run is. Mitigated at WORKFLOW_USER_VERIFIED
# preflight via bin/check-verification-gate.sh category: skill-orchestration.

set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_lib.sh"

# --- W3b: the printed command against a REAL multi-issue session ------------------
# P26 (feature-2063-render-issue-comments/render-contract.sh) proves `--issue` selects,
# but from a hand-built checkpoint with no driver in the loop. Nothing there covers the
# failure that actually damages a session: two issues on one workflow-init run, and the
# prefill seeded from the wrong one.
# So a REAL two-issue session is built, and its checkpoint goes through the
# workflow-init driver, whose command and prefill lines are executed and assembled.
W3B_SH="$TMPD/w3b-session.sh"
W3B_CKPT="$TMPD/w3b-ckpt.json"
# A subprocess on purpose: the driver harness defines its own pass/fail/__LIB_SCRIPT_CHECKOUT_ROOT and
# an EXIT trap that removes its temp tree, so the checkpoint is copied out before return.
cat > "$W3B_SH" <<'W3BSH'
#!/bin/bash
# argv: <agents-dir> <checkpoint-copy-destination>
set -u
. "$1/tests/bin/feature-workflow-init-driver/driver-issue-comments/_lib.sh"
W3B_OUT_CKPT="$2"
[ -f "$DRIVER" ] || { echo "BOOTSTRAP=sut-missing"; exit 3; }
setup_case wid-2063-w3b
mock_issue 4310 OPEN "type:task" "PRIMARY-TITLE-4310"
mock_issue 4311 OPEN "type:task" "SIBLING-TITLE-4311"
mock_issue_body 4310 "PRIMARY-BODY-4310"
mock_issue_body 4311 "SIBLING-BODY-4311"
mock_issue_comments 4310 '[{"author":{"login":"alice"},"body":"PRIMARY-COMMENT-4310","createdAt":"2026-07-02T00:00:00Z"}]'
mock_issue_comments 4311 '[{"author":{"login":"dave"},"body":"SIBLING-COMMENT-4311","createdAt":"2026-07-03T00:00:00Z"}]'
set_wip 4310 same
set_wip 4311 same
run_driver '#4310' '#4311'
W3B_CK="$(get_kv CHECKPOINT)" || true
if [ -z "$W3B_CK" ] || [ ! -f "$W3B_CK" ]; then
    echo "BOOTSTRAP=no-checkpoint"
    exit 4
fi
cp "$W3B_CK" "$W3B_OUT_CKPT" || { echo "BOOTSTRAP=copy-failed"; exit 5; }
echo "BOOTSTRAP=ok"
exit 0
W3BSH
W3B_LOG="$(bash "$W3B_SH" "$__LIB_SCRIPT_CHECKOUT_ROOT" "$W3B_CKPT" 2>&1 | grep '^BOOTSTRAP=' | tail -1)"
ckpt_field() {  # <ckpt> <dot.path> — '<missing>' / '<unreadable>' on failure
    node -e '
const fs = require("fs");
let v;
try { v = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch (e) { process.stdout.write("<unreadable>"); process.exit(0); }
for (const k of process.argv[2].split(".")) { if (v == null) break; v = v[k]; }
if (v === undefined || v === null) process.stdout.write("<missing>");
else if (typeof v === "object") process.stdout.write(JSON.stringify(v));
else process.stdout.write(String(v));
' "$1" "$2"
}
W3B_READY=0
if [ ! -f "$W3B_CKPT" ]; then
    fail "W3b: no two-issue driver session could be built (${W3B_LOG:-no bootstrap output}) — the multi-issue selection is not observable"
else
    W3B_FIRST="$(ckpt_field "$W3B_CKPT" state.issues.0)"
    W3B_SECOND="$(ckpt_field "$W3B_CKPT" state.issues.1)"
    W3B_SIB="$(ckpt_field "$W3B_CKPT" "state.issue_json_cache.$W3B_SECOND")"
    # Liveness: the sibling must genuinely BE in the checkpoint the command reads, or
    # "the sibling's text is absent" is a fact about data that never existed. Each leak
    # needle is re-checked against this entry below, one at a time.
    case "$W3B_SIB" in
        *SIBLING-TITLE-4311*)
            W3B_READY=1
            pass "W3b: the session cached BOTH issues (#$W3B_FIRST and #$W3B_SECOND) — the selection probe is live" ;;
        *)
            fail "W3b: the sibling issue never reached the checkpoint cache, so a leak could not show: '$(printf '%s' "$W3B_SIB" | head -c 200)'" ;;
    esac
fi
W3B_CMD=""
if [ "$W3B_READY" = "1" ]; then
    run_path_b "$(nodepath "$W3B_CKPT")"
    W3B_CMD="$(b1_cmd)"
fi
if [ -z "$W3B_CMD" ]; then
    fail "W3b(i): the printed command's exit status against a real multi-issue session is not observable"
    fail "W3b(ii): ISSUES[0]'s own comment reaching the prefill is not observable"
    fail "W3b(iii): the sibling issue's comment staying OUT of the prefill is not observable"
    fail "W3b(iii): the sibling issue's title staying OUT of the prefill is not observable"
    fail "W3b(iii): the sibling issue's body staying OUT of the prefill is not observable"
else
    W3B_SECTION="$(bash -c "$W3B_CMD" 2>"$TMPD/w3b.err")"
    W3B_RC=$?
    assert_eq "W3b(i): the printed command exits 0 for ISSUES[0] of a two-issue session" "0" "$W3B_RC"
    W3B_FILE="$TMPD/issue-prefill-multi.md"
    write_prefill "$W3B_FILE" "$W3B_SECTION"
    # Positive first: every absence assertion below is gated on it, so a prefill that
    # rendered nothing at all is reported unmet rather than trivially clean.
    W3B_LIVE=1
    for W3B_NEEDLE in PRIMARY-COMMENT-4310 PRIMARY-TITLE-4310 PRIMARY-BODY-4310; do
        if grep -qF -- "$W3B_NEEDLE" "$W3B_FILE" 2>/dev/null; then
            pass "W3b(ii): ISSUES[0]'s own '$W3B_NEEDLE' is in the assembled prefill"
        else
            W3B_LIVE=0
            fail "W3b(ii): '$W3B_NEEDLE' never reached the prefill: '$(head -c 200 "$W3B_FILE" 2>/dev/null)' err='$(head -c 160 "$TMPD/w3b.err")'"
        fi
    done
    for W3B_NEEDLE in SIBLING-COMMENT-4311 SIBLING-TITLE-4311 SIBLING-BODY-4311; do
        if [ "$W3B_LIVE" != "1" ]; then
            fail "W3b(iii): '$W3B_NEEDLE' absence is unfalsifiable — ISSUES[0] was not assembled in full either"
        elif ! printf '%s' "$W3B_SIB" | grep -qF -- "$W3B_NEEDLE"; then
            fail "W3b(iii): '$W3B_NEEDLE' is not in the sibling's own cache entry — its absence from the prefill proves nothing"
        elif grep -qF -- "$W3B_NEEDLE" "$W3B_FILE" 2>/dev/null; then
            fail "W3b(iii): the sibling issue's '$W3B_NEEDLE' leaked into ISSUES[0]'s prefill"
        else
            pass "W3b(iii): the sibling issue's '$W3B_NEEDLE' is absent from ISSUES[0]'s prefill"
        fi
    done
fi

finish
