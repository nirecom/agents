#!/usr/bin/env bash
# tests/skills/feature-2063-prefill-comments-contract/prefill-assembly.sh
# Tests: skills/workflow-init/SKILL.md, bin/workflow/render-issue-comments
# Tags: workflow-init, issue-comments, tl2, scope:issue-specific

# W2, W6 (#2063): run the render command the workflow-init driver prints and assemble the prefill as its write STEP says. The prefill lines themselves are pinned by feature-3331-workflow-init-driver.js.

# TL3 gap: whether the agent performs the printed steps is not observable — only
# the command it is told to run is. Mitigated at WORKFLOW_USER_VERIFIED
# preflight via bin/check-verification-gate.sh category: skill-orchestration.

set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_lib.sh"

run_path_b "$(nodepath "$TMPD/ckpt.json")"
CMD="$(b1_cmd)"
if [ -z "$CMD" ]; then
    fail "W2: the driver printed no render-issue-comments command: err='$(head -c 160 "$TMPD/driver.err")'"
    finish
fi
pass "W2: the driver printed a render-issue-comments command"
W2_OUT="$(bash -c "$CMD" 2>"$TMPD/w2.err")"
W2_RC=$?
assert_eq "W2(i): the printed command exits 0" "0" "$W2_RC"
case "$W2_OUT" in
    '## Issue comments'*) pass "W2(ii): stdout begins with '## Issue comments'" ;;
    *) fail "W2(ii): stdout does not begin with the heading: '$(printf '%s' "$W2_OUT" | head -c 160)' err='$(head -c 160 "$TMPD/w2.err")'" ;;
esac
case "$W2_OUT" in
    *'first prefill remark'*' removed'*) pass "W2(iii): both comment bodies reached stdout" ;;
    *) fail "W2(iii): a comment body is missing from stdout" ;;
esac
case "$W2_OUT" in
    *'<<WORKFLOW'*) fail "W2(iv): a workflow sentinel survived into the prefill seed" ;;
    *) pass "W2(iv): no '<<WORKFLOW' byte survives into the prefill seed" ;;
esac

# --- W6: the blank-line boundary -------------------------------------------------
# Without it the body's last line and the heading collapse into one paragraph.
PREFILL="$TMPD/issue-prefill.md"
write_prefill "$PREFILL" "$W2_OUT"
W6_PREV="$(node -e '
const fs = require("fs");
const lines = fs.readFileSync(process.argv[1], "utf8").split("\n");
const i = lines.indexOf("## Issue comments");
process.stdout.write(i < 0 ? "<<ABSENT>>" : (i === 0 ? "<<FIRST-LINE>>" : lines[i - 1]));
' "$(nodepath "$PREFILL")")"
assert_eq "W6: the line before '## Issue comments' is blank" "" "$W6_PREV"
W6_COUNT="$(grep -c '^## Issue comments$' "$PREFILL" || true)"
assert_eq "W6: '## Issue comments' appears exactly once in the prefill" "1" "$W6_COUNT"

finish
