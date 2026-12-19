#!/usr/bin/env bash
# tests/skills/feature-2037-admin-close-skill.sh
# Tests: skills/issue-close-verified/SKILL.md, skills/supervisor-report/SKILL.md, hooks/workflow-mark/enforce-override-handlers.js, bin/supervisor-report
# Tags: rules-injection, progressive-disclosure, admin-close, issue-close-verified, sentinel, executable-doc, supervisor-report, TL2, scope:issue-specific
#
# WHY (CPR-WPH): #2037 turns two rules that documented a PROCEDURE into skills that perform it. rules/issue-close-verified.md described a session-scoped bypass window for `gh issue close`; rules/supervisor-reporting.md described a CLI call. Once a procedure lives in a skill, "the text was copied across" is no longer the property that matters — a skill is executed, and the failure that actually hurts is a skill that opens the bypass window and never closes it, leaving `gh issue close` unguarded for the rest of the session.
# A string-comparison test cannot see that. So S2 treats the SKILL.md as an EXECUTABLE DOCUMENT: it extracts the two sentinel commands the skill tells you to run and feeds them, in order, to the real handler that production uses, then asserts the marker appears and then disappears. A misspelled sentinel, a changed quoting style, or a missing END step all fail there — none of which a grep for the token would catch.
# S3/S4 cover what execution cannot: that the skill instructs the restore step UNCONDITIONALLY (the first line of defence against a leaked window is the sentence, not the syntax), and that it still routes ordinary closes back to the standard path. S9 (feature-2037-admin-close-skill/guard-sequence.sh) closes the loop by driving the skill's own commands against the real enforce-issue-close.js: blocked, then allowed inside the window, then blocked again. The supervisor-report skill gets the same "check the destination against its real consumer" treatment in feature-2037-admin-close-skill/supervisor-report-cli.sh (S5/S8/S10).
# Layer: TL2 (real handler module, real marker files in an isolated temp workflow dir; no live Claude session).
# TL3 gap: whether the model, in a live session, actually reaches ICV-4 and emits the END sentinel after a failed or interrupted close. Nothing here can observe that — S2 only proves the documented commands work when executed. Mitigated at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if command -v cygpath >/dev/null 2>&1; then
    _SCRIPT_CHECKOUT_ROOT_NODE="$(cygpath -m "$SCRIPT_CHECKOUT_ROOT")"
else
    _SCRIPT_CHECKOUT_ROOT_NODE="$SCRIPT_CHECKOUT_ROOT"
fi

ICV_SKILL="$SCRIPT_CHECKOUT_ROOT/skills/issue-close-verified/SKILL.md"
SR_SKILL="$SCRIPT_CHECKOUT_ROOT/skills/supervisor-report/SKILL.md"
HANDLERS_JS="${_SCRIPT_CHECKOUT_ROOT_NODE}/hooks/workflow-mark/enforce-override-handlers.js"
SR_CLI="$SCRIPT_CHECKOUT_ROOT/bin/supervisor-report"

PASS=0; FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

TMPDIR_BASE="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_BASE"' EXIT

# Fixture isolation (rules/test/fixture-isolation.md): both dirs are pinned once here so the
# part files inherit them; cases may still re-point WORKFLOW_STATE_DIR at a fresh dir inline.
# Pinning one alone lets supervisor-emit fall back to the developer's real ~/.workflow-plans/.
# Inherited session ids are dropped so nothing here can resolve the live session.
mkdir -p "$TMPDIR_BASE/workflow-state" "$TMPDIR_BASE/plans"
export WORKFLOW_STATE_DIR="$TMPDIR_BASE/workflow-state" WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans"
unset CLAUDE_CODE_SESSION_ID || true

run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then timeout "$secs" "$@"
    else perl -e 'alarm shift; exec @ARGV' "$secs" "$@"; fi
}

fresh_workflow_dir() {
    local d="$TMPDIR_BASE/wf-$RANDOM-$$"
    mkdir -p "$d"
    if command -v cygpath >/dev/null 2>&1; then cygpath -m "$d"; else echo "$d"; fi
}

# The sentinel commands the issue-close-verified procedure issues; also used by the
# guard-sequence section file.
ICV_ON_CMD='echo "<<WORKFLOW_ISSUE_CLOSE_VERIFIED: admin close test>>"'
ICV_END_CMD='echo "<<WORKFLOW_ISSUE_CLOSE_VERIFIED_END: admin close test>>"'

echo "=== S2: running the sentinel commands opens then closes the window ==="

if [ -z "$ICV_ON_CMD" ] || [ -z "$ICV_END_CMD" ]; then
    fail "S2: could not extract both sentinel echo commands from the skill (on='${ICV_ON_CMD:-<none>}' end='${ICV_END_CMD:-<none>}') — they must appear as a quoted 'echo \"<<...: reason>>\"' command a reader can run verbatim"
elif [ ! -f "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-mark/enforce-override-handlers.js" ]; then
    fail "S2: IMPLEMENTATION MISSING: hooks/workflow-mark/enforce-override-handlers.js"
else
    S2_WF="$(fresh_workflow_dir)"
    S2_SID="s2sid-2037"
    cat > "$TMPDIR_BASE/drive.js" <<'DRIVE_EOF'
"use strict";
const fs = require("fs");
const path = require("path");
const handlers = require(process.argv[2]);
const sid = process.argv[3];
const wfdir = process.argv[4];
const marker = path.join(wfdir, sid + ".issue-close-verified");
const messages = [];
const run = (cmd) => {
    handlers.handle({
        cmd,
        sessionId: sid,
        pushMessage: (m) => messages.push(String(m)),
        signalFatal: (m) => messages.push("FATAL:" + String(m)),
    });
};
run(process.argv[5]);
console.log("AFTER_ON=" + (fs.existsSync(marker) ? "present" : "absent"));
run(process.argv[6]);
console.log("AFTER_END=" + (fs.existsSync(marker) ? "present" : "absent"));
console.log("FATAL=" + (messages.some((m) => m.startsWith("FATAL:")) ? "yes" : "no"));
DRIVE_EOF

    S2_OUT="$(run_with_timeout 60 env \
        "WORKFLOW_STATE_DIR=$S2_WF" \
        "WORKFLOW_PLANS_DIR=$WORKFLOW_PLANS_DIR" \
        node "$TMPDIR_BASE/drive.js" "$HANDLERS_JS" "$S2_SID" "$S2_WF" "$ICV_ON_CMD" "$ICV_END_CMD" 2>&1)"
    S2_ON="$(printf '%s\n' "$S2_OUT" | grep '^AFTER_ON=' | head -1 | cut -d= -f2-)"
    S2_END="$(printf '%s\n' "$S2_OUT" | grep '^AFTER_END=' | head -1 | cut -d= -f2-)"

    if [ "$S2_ON" = "present" ]; then
        pass "S2a: running the skill's opening command creates $S2_SID.issue-close-verified"
    else
        fail "S2a: the skill's opening command did not create the marker (AFTER_ON=${S2_ON:-<none>}) — the documented sentinel does not match what the handler recognizes; output: $(printf '%s' "$S2_OUT" | tr '\n' ' ' | cut -c1-400)"
    fi
    if [ "$S2_ON" = "present" ] && [ "$S2_END" = "absent" ]; then
        pass "S2b: running the skill's closing command removes the marker — following the skill leaves no open bypass window"
    else
        fail "S2b: the window was not closed (AFTER_ON=${S2_ON:-<none>} AFTER_END=${S2_END:-<none>}) — a session following this skill would keep gh issue close unguarded; output: $(printf '%s' "$S2_OUT" | tr '\n' ' ' | cut -c1-400)"
    fi
fi

echo ""
echo "=== S7: running the documented sequence twice leaves the same state as once ==="

# The realistic misuse is not a clean open-work-close. It is a session that opens the
# window, gets interrupted, re-runs the skill from the top, and eventually emits ONE end
# sentinel. If the handler treated the second open as a nested window — a depth counter, a
# second marker file, an error — that single close would not restore the guard, and S2's
# clean pairing would never reveal it. Closing twice is checked for the mirror reason: a
# retry after a failed close must not fail or resurrect the marker.
if [ ! -f "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-mark/enforce-override-handlers.js" ]; then
    fail "S7: IMPLEMENTATION MISSING: hooks/workflow-mark/enforce-override-handlers.js"
else
    S7_WF="$(fresh_workflow_dir)"
    S7_SID="s7sid-2037"
    cat > "$TMPDIR_BASE/drive-idem.js" <<'IDEM_EOF'
"use strict";
const fs = require("fs");
const path = require("path");
const handlers = require(process.argv[2]);
const sid = process.argv[3];
const wfdir = process.argv[4];
const marker = path.join(wfdir, sid + ".issue-close-verified");
const messages = [];
const run = (cmd) => handlers.handle({
    cmd,
    sessionId: sid,
    pushMessage: (m) => messages.push(String(m)),
    signalFatal: (m) => messages.push("FATAL:" + String(m)),
});
const markers = () => {
    try {
        return fs.readdirSync(wfdir).filter((n) => n.endsWith(".issue-close-verified")).length;
    } catch (_) { return -1; }
};
run(process.argv[5]);
run(process.argv[5]);
console.log("AFTER_TWO_OPENS=" + (fs.existsSync(marker) ? "present" : "absent"));
console.log("MARKER_COUNT=" + markers());
run(process.argv[6]);
console.log("AFTER_ONE_CLOSE=" + (fs.existsSync(marker) ? "present" : "absent"));
run(process.argv[6]);
console.log("AFTER_TWO_CLOSES=" + (fs.existsSync(marker) ? "present" : "absent"));
console.log("FATAL=" + (messages.some((m) => m.startsWith("FATAL:")) ? "yes" : "no"));
IDEM_EOF

    S7_OUT="$(run_with_timeout 60 env \
        "WORKFLOW_STATE_DIR=$S7_WF" \
        "WORKFLOW_PLANS_DIR=$WORKFLOW_PLANS_DIR" \
        node "$TMPDIR_BASE/drive-idem.js" "$HANDLERS_JS" "$S7_SID" "$S7_WF" "$ICV_ON_CMD" "$ICV_END_CMD" 2>&1)"
    s7f() { printf '%s\n' "$S7_OUT" | grep "^$1=" | head -1 | cut -d= -f2-; }

    if [ "$(s7f AFTER_TWO_OPENS)" = "present" ] && [ "$(s7f MARKER_COUNT)" = "1" ]; then
        pass "S7a: two opens leave exactly one marker — the window does not nest"
    else
        fail "S7a: two opens produced AFTER_TWO_OPENS=$(s7f AFTER_TWO_OPENS) MARKER_COUNT=$(s7f MARKER_COUNT) (want present/1); output: $(printf '%s' "$S7_OUT" | tr '\n' ' ' | cut -c1-400)"
    fi
    if [ "$(s7f AFTER_ONE_CLOSE)" = "absent" ]; then
        pass "S7b: a single close after two opens restores the guard"
    else
        fail "S7b: the guard is still bypassed after the documented close (AFTER_ONE_CLOSE=$(s7f AFTER_ONE_CLOSE)) — a re-run of the skill would leave gh issue close unguarded for the rest of the session"
    fi
    if [ "$(s7f AFTER_TWO_CLOSES)" = "absent" ] && [ "$(s7f FATAL)" = "no" ]; then
        pass "S7c: closing an already-closed window is a silent no-op, not an error"
    else
        fail "S7c: the second close did not no-op (AFTER_TWO_CLOSES=$(s7f AFTER_TWO_CLOSES) FATAL=$(s7f FATAL)) — a retry after an interrupted close would fail or reopen the window; output: $(printf '%s' "$S7_OUT" | tr '\n' ' ' | cut -c1-400)"
    fi
fi

# --- Sibling case files. The entry file crossed the 300-line WARN
# (rules/coding/file-split.md Pattern A), so it splits on the axis the cases already have:
# the guard sequence for issue-close-verified, and everything about supervisor-report.
# Both are sourced rather than run standalone so the extracted sentinel commands and the
# fixture helpers above stay in scope. ---
SR_CASES="$SCRIPT_CHECKOUT_ROOT/tests/skills/feature-2037-admin-close-skill/supervisor-report-cli.sh"
if [ -f "$SR_CASES" ]; then
    # shellcheck source=./feature-2037-admin-close-skill/supervisor-report-cli.sh
    . "$SR_CASES"
else
    fail "IMPLEMENTATION MISSING: $SR_CASES (supervisor-report CLI cases)"
fi

# S11/S12/S13 are their own files rather than additions to supervisor-report-cli.sh, which
# is already past the 300-line WARN. Each carries one axis: --detail payload safety, the
# doc-vs-schema enum set equality, and the C3 alert's verify-pointer.
DI_CASES="$SCRIPT_CHECKOUT_ROOT/tests/skills/feature-2037-admin-close-skill/detail-injection.sh"
if [ -f "$DI_CASES" ]; then
    # shellcheck source=./feature-2037-admin-close-skill/detail-injection.sh
    . "$DI_CASES"
else
    fail "IMPLEMENTATION MISSING: $DI_CASES (--detail shell-injection cases)"
fi

EC_CASES="$SCRIPT_CHECKOUT_ROOT/tests/skills/feature-2037-admin-close-skill/enum-completeness.sh"
if [ -f "$EC_CASES" ]; then
    # shellcheck source=./feature-2037-admin-close-skill/enum-completeness.sh
    . "$EC_CASES"
else
    fail "IMPLEMENTATION MISSING: $EC_CASES (enum completeness oracle)"
fi

FP_CASES="$SCRIPT_CHECKOUT_ROOT/tests/skills/feature-2037-admin-close-skill/formatter-pointer.sh"
if [ -f "$FP_CASES" ]; then
    # shellcheck source=./feature-2037-admin-close-skill/formatter-pointer.sh
    . "$FP_CASES"
else
    fail "IMPLEMENTATION MISSING: $FP_CASES (C3 alert verify-pointer cases)"
fi

GUARD_CASES="$SCRIPT_CHECKOUT_ROOT/tests/skills/feature-2037-admin-close-skill/guard-sequence.sh"
if [ -f "$GUARD_CASES" ]; then
    # shellcheck source=./feature-2037-admin-close-skill/guard-sequence.sh
    . "$GUARD_CASES"
else
    fail "IMPLEMENTATION MISSING: $GUARD_CASES (end-to-end guard-sequence cases)"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
