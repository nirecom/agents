#!/bin/bash
# render-tests.sh: bin/render-final-report.js existence + rendering behavior
# Tests: bin/render-final-report.js, hooks/lib/final-report-schema.js
# Tags: scope:issue-specific, feature-2434, control-dir
# isolation: inherits-from ../feature-1463-session-close-scriptify.sh
#
# Sourced helpers: feature-1463-session-close-scriptify/helpers.sh

. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"

# ============ T1-T3: bin scripts exist ============

test_T1_render_exists() {
    if [ -f "$RENDER_JS" ]; then
        pass "T1_render_exists: bin/render-final-report.js present"
    else
        fail "T1_render_exists: bin/render-final-report.js missing (pending write-code)"
    fi
}

test_T2_detect_exists() {
    if [ -f "$DETECT_JS" ]; then
        pass "T2_detect_exists: bin/session-close-detect-route.js present"
    else
        fail "T2_detect_exists: bin/session-close-detect-route.js missing (pending write-code)"
    fi
}

test_T3_sc7_exists() {
    if [ -f "$SC7_JS" ]; then
        pass "T3_sc7_exists: bin/session-close-render-sc7.js present"
    else
        fail "T3_sc7_exists: bin/session-close-render-sc7.js missing (pending write-code)"
    fi
}

# ============ T4-T9: render-final-report.js behavior ============

# T4: valid fixture -> exit 0, output contains the Final Report header and all
# 13 section headings (final_report_headings in tests/lib/rendered-body.sh).
test_T4_render_all_headings() {
    if [ ! -f "$RENDER_JS" ]; then
        skip "T4_render_all_headings (bin/render-final-report.js missing)"
        return
    fi
    local out code
    out="$(render_report "$SID" 2>/dev/null)"
    code=$?
    if [ "$code" != "0" ]; then
        fail "T4_render_all_headings: expected exit 0, got $code"
        return
    fi
    local missing
    missing="$(missing_headings "$SID" "$out")"
    if [ -z "$missing" ]; then
        pass "T4_render_all_headings: all 13 section headings present + '## Final Report'"
    else
        fail "T4_render_all_headings: missing headings:
$missing"
    fi
}

# T5: no unresolved <TOKEN>; no fixture value holds one, so any hit is a placeholder left unfilled.
test_T5_no_unresolved_tokens() {
    if [ ! -f "$RENDER_JS" ]; then
        skip "T5_no_unresolved_tokens (bin/render-final-report.js missing)"
        return
    fi
    local out code toks
    out="$(render_report "$SID" 2>/dev/null)"
    code=$?
    if [ "$code" != "0" ]; then
        fail "T5_no_unresolved_tokens: render exited $code (expected 0)"
        return
    fi
    toks="$(printf '%s' "$out" | grep -oE '<[A-Z][A-Z0-9_]+>' || true)"
    if [ -z "$toks" ]; then
        pass "T5_no_unresolved_tokens: output has no <TOKEN> placeholders"
    else
        fail "T5_no_unresolved_tokens: unresolved tokens present:
$toks"
    fi
}

# T6: known fixture values appear (placeholder substitution actually happened).
test_T6_substitution_happened() {
    if [ ! -f "$RENDER_JS" ]; then
        skip "T6_substitution_happened (bin/render-final-report.js missing)"
        return
    fi
    local out
    out="$(render_report "$SID" 2>/dev/null)"
    if printf '%s' "$out" | grep -qF "$FIXTURE_PR_TITLE" \
       && printf '%s' "$out" | grep -qF "$FIXTURE_BRANCH"; then
        pass "T6_substitution_happened: fixture PR title + branch appear in output"
    else
        fail "T6_substitution_happened: fixture values not substituted into output"
    fi
}

# T7: missing env JSON -> exit 1.
test_T7_missing_env_exit1() {
    if [ ! -f "$RENDER_JS" ]; then
        skip "T7_missing_env_exit1 (bin/render-final-report.js missing)"
        return
    fi
    local code
    seed_sid_fixture f1463-noenv
    rm -f "$(ctl_path f1463-noenv final-report-env.json)"
    render_report f1463-noenv >/dev/null 2>&1
    code=$?
    if [ "$code" = "1" ]; then
        pass "T7_missing_env_exit1: missing env JSON exits 1"
    else
        fail "T7_missing_env_exit1: expected exit 1, got $code"
    fi
}

# T8: invalid session-id -> exit 1 (guard's id regex is ^[A-Za-z0-9_-]+$).
test_T8_invalid_sid_exit1() {
    if [ ! -f "$RENDER_JS" ]; then
        skip "T8_invalid_sid_exit1 (bin/render-final-report.js missing)"
        return
    fi
    local code
    render_report 'bad id/with spaces' >/dev/null 2>&1
    code=$?
    if [ "$code" = "1" ]; then
        pass "T8_invalid_sid_exit1: invalid session-id exits 1"
    else
        fail "T8_invalid_sid_exit1: expected exit 1, got $code"
    fi
}

# T9: missing optional supervisor-state -> exit 0, no unresolved tokens.
test_T9_missing_supervisor_ok() {
    if [ ! -f "$RENDER_JS" ]; then
        skip "T9_missing_supervisor_ok (bin/render-final-report.js missing)"
        return
    fi
    local out code toks
    seed_sid_fixture f1463-t9
    out="$(render_report f1463-t9 2>/dev/null)"
    code=$?
    if [ "$code" != "0" ]; then
        fail "T9_missing_supervisor_ok: expected exit 0 with absent supervisor-state, got $code"
        return
    fi
    toks="$(printf '%s' "$out" | grep -oE '<[A-Z][A-Z0-9_]+>' || true)"
    if [ -z "$toks" ]; then
        pass "T9_missing_supervisor_ok: exit 0 and no unresolved tokens when supervisor-state absent"
    else
        fail "T9_missing_supervisor_ok: unresolved tokens with absent supervisor-state:
$toks"
    fi
}

# Only the env JSON is required (T7): an absent outcome or intent renders as an empty list.
test_T7b_T7c_missing_optional_files() {
    if [ ! -f "$RENDER_JS" ]; then skip "T7b+T7c (bin/render-final-report.js missing)"; return; fi
    seed_sid_fixture f1463-noout; rm -f "$(ctl_path f1463-noout issue-close-outcome.json)"
    seed_sid_fixture f1463-noint; rm -f "${PLANS_DIR}/f1463-noint-intent.md"
    local sid out code
    for sid in f1463-noout f1463-noint; do
        out="$(render_report "$sid" 2>/dev/null)"; code=$?
        if [ "$code" = "0" ] && printf '%s' "$out" | grep -qF "$FIXTURE_PR_TITLE" && printf '%s' "$out" | grep -qF -- "- (none)"; then
            pass "T7b+T7c: $sid renders the report with (none), exit 0"
        else
            fail "T7b+T7c: $sid expected a report with (none) and exit 0, got $code"
        fi
    done
}

# assert_filled <label> <report>: the report was rendered and no <TOKEN> is left in it.
assert_filled() {
    if ! printf '%s' "$2" | grep -qF "## Final Report"; then fail "$1: no report body"
    elif printf '%s' "$2" | grep -qE '<[A-Z_]+>'; then fail "$1: TOKEN unresolved"
    else pass "$1, no TOKEN"; fi
}

test_T19_render_supervisor_populated() {
    if [ ! -f "$RENDER_JS" ]; then skip "T19 (bin/render-final-report.js missing)"; return; fi
    seed_sid_fixture f1463-t19
    printf '{"alert":{"cumulative_severity":"warning","findings":[{"categories":["code"],"severity":"warning","detail":"x"}],"findings_surfaced_at":null},"layer1":{"findings":[]},"audit":{"audit_verdict":"CONTINUE"}}\n' > "$(ctl_path f1463-t19 supervisor-state.json)"
    local out alert audit
    out="$(render_report f1463-t19 2>/dev/null)"
    assert_filled "T19: supervisor state rendered" "$out"
    alert="$(printf '%s\n' "$out" | awk '/^### Supervisor Alert$/{found=1;next} found{if(/^### /){exit}print}')"
    audit="$(printf '%s\n' "$out" | awk '/^### Supervisor Audit$/{found=1;next} found{if(/^### /){exit}print}')"
    if printf '%s\n' "$alert" | grep -qE '(^|[ ,])severity: warning, findings: 1$'; then
        pass "T19: Supervisor Alert carries the fixture severity and finding count"
    else
        fail "T19: Supervisor Alert lacks 'severity: warning, findings: 1' — got: $alert"
    fi
    if printf '%s\n' "$audit" | grep -qE '(^|[ ,])verdict: CONTINUE(,|$)'; then
        pass "T19: Supervisor Audit carries the fixture verdict"
    else
        fail "T19: Supervisor Audit lacks 'verdict: CONTINUE' — got: $audit"
    fi
}

test_T20_postmerge_flag_required() {
    if [ ! -f "$RENDER_JS" ]; then skip "T20 (bin/render-final-report.js missing)"; return; fi
    printf '{"PR_NUMBER":"1","PR_TITLE":"T","PR_URL":"","PR_STATE":"MERGED","BRANCH":"b","WORKTREE_PATH":"","CREATED_DATE":"","BACKUP_MANIFEST_PATH":"","NOTES_BACKUP_PATH":"","BRANCH_DELETED":"","CLAUDE_CODE_RESTART_REQUIRED":"","CC_RESTART_REQUIRED":"required","CC_RESTART_REASON":"test-reason","VSCODE_RELOAD_REQUIRED":"","VSCODE_RELOAD_REASON":"","INSTALLER_RERUN_REQUIRED":"","INSTALLER_RERUN_REASON":"","OS_REBOOT_REQUIRED":"","OS_REBOOT_REASON":""}\n' > "${TMPDIR_BASE}/env-t20.json"
    seed_sid_fixture f1463-t20; cp "${TMPDIR_BASE}/env-t20.json" "$(ctl_path f1463-t20 final-report-env.json)"
    local out; out="$(render_report f1463-t20 2>/dev/null)"
    assert_filled "T20: CC_RESTART_REQUIRED=required rendered" "$out"
    if printf '%s' "$out" | grep -qF "test-reason"; then pass "T20: the restart reason is in the report"
    else fail "T20: the restart reason is missing from the report"; fi
}

test_T21_nonempty_outcome_issues() {
    if [ ! -f "$RENDER_JS" ]; then skip "T21 (bin/render-final-report.js missing)"; return; fi
    printf '{"issues":[{"issueNumber":1463,"title":"scriptify","state":"CLOSED","historyEntry":"feature","issueClosed":true,"sentinelsPosted":true,"wipCleared":true}]}\n' > "${TMPDIR_BASE}/outcome-t21.json"
    seed_sid_fixture f1463-t21; cp "${TMPDIR_BASE}/outcome-t21.json" "$(ctl_path f1463-t21 issue-close-outcome.json)"
    local out; out="$(render_report f1463-t21 2>/dev/null)"
    # Scope the assertion to the "### Closed Issue Outcomes" section only —
    # grepping the whole report would also match the unrelated "### Closed
    # Issues" list section, which can independently contain "1463" (e.g. via
    # intent-derived closesIssues content) and mask a broken outcome renderer
    # (see #1614: closedIssueOutcomeLines() field-name mismatch). Same
    # section-scoping idiom as K8 in tests/hooks/feature-405-final-report/k-series.sh.
    local region
    region="$(printf '%s\n' "$out" | awk '/^### Closed Issue Outcomes$/{found=1;next} found{if(/^### /){exit}print}')"
    if [ -z "$region" ]; then
        fail "T21: '### Closed Issue Outcomes' section not found in output"
    elif echo "$region" | grep -q '1463' && ! echo "$out" | grep -qE '<[A-Z_]+>'; then
        pass "T21: issue 1463 in Closed Issue Outcomes section, no TOKEN"
    else
        fail "T21: issue missing from Closed Issue Outcomes section or TOKEN unresolved
--- region ---
$region"
    fi
}

# ============ Run all ============

test_T1_render_exists
test_T2_detect_exists
test_T3_sc7_exists
test_T4_render_all_headings
test_T5_no_unresolved_tokens
test_T6_substitution_happened
test_T7_missing_env_exit1
test_T8_invalid_sid_exit1
test_T9_missing_supervisor_ok
test_T7b_T7c_missing_optional_files
test_T19_render_supervisor_populated
test_T20_postmerge_flag_required
test_T21_nonempty_outcome_issues

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
exit $FAIL
