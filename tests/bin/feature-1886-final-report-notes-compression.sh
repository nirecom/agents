#!/bin/bash
# tests/bin/feature-1886-final-report-notes-compression.sh
# Tests: bin/render-final-report.js, bin/render-final-report/notes.js
# Tags: final-report, notes-compression, severity, render-cli, TL2, scope:issue-specific
# #1886: Final Report notes compress to title lines except `<!-- severity: high -->` entries; #2904 drops the
# `compressed:` summary and keeps one pointer line (`full text: <backup path>`) only when something is omitted.
# Pins under-compression (constant bounds from COMPRESSED_LIST_MAX / TITLE_MAX_CHARS on 30/300 entries) and
# over-compression (high kept). The pointer line is exempt from the per-line bound; it has a path-relative bound.
# TL3 gap: real /session-close, /worktree-end and Stop-hook runs are not exercised; mitigated at
# WORKFLOW_USER_VERIFIED preflight (bin/check-verification-gate.sh category: skill-orchestration).

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
node_path() {
    if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi
}
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/rendered-body.sh"

RENDER_JS="${SCRIPT_CHECKOUT_ROOT}/bin/render-final-report.js"
NOTES_JS="${SCRIPT_CHECKOUT_ROOT}/bin/render-final-report/notes.js"
LOCAL_APPEND_JS="${SCRIPT_CHECKOUT_ROOT}/bin/worktree-notes-append.js"

# ---- fixture isolation (rules/test/fixture-isolation.md) --------------------
unset AGENTS_MAIN_ROOT
unset CLAUDE_CODE_SESSION_ID

TMPD="$(mktemp -d)"
trap 'rm -rf "$TMPD"' EXIT
TMPD_NODE="$(node_path "$TMPD")"

# Dual-pin: pinning only WORKFLOW_STATE_DIR would let a supervisor emit land in
# the developer's real ~/.workflow-plans.
export WORKFLOW_STATE_DIR="${TMPD_NODE}/workflow-state"
export WORKFLOW_PLANS_DIR="${TMPD_NODE}/plans"
mkdir -p "${TMPD}/workflow-state" "${TMPD}/plans" "${TMPD}/proj" "${TMPD}/neutral"
git -C "${TMPD}/proj" init -q 2>/dev/null
git -C "${TMPD}/proj" config core.hooksPath /dev/null 2>/dev/null
export CLAUDE_PROJECT_DIR="${TMPD_NODE}/proj"

# 300 ASCII chars, well past TITLE_MAX_CHARS (120).
LONG="$(printf 'ABCDEFGHIJ%.0s' $(seq 1 30))"

# make_notes <path> <untagged-count> [high-count]
make_notes() {
    local p="$1" n="$2" hi="${3:-0}" i
    {
        printf '# Worktree Notes\n\n## BugsFound\n'
        for ((i = 1; i <= hi; i++)); do
            printf -- '- HIGH%02d %s <!-- severity: high -->\n' "$i" "$LONG"
        done
        for ((i = 1; i <= n; i++)); do
            printf -- '- untagged%03d %s\n' "$i" "$LONG"
        done
        printf '\n## RelatedTasks\n- related one %s\n\n## NextTasks\n- next one %s\n' "$LONG" "$LONG"
    } > "$p"
}

write_env() { # write_env <env-path> <notes-path-or-empty>
    local ep="$1" np="$2"
    cat > "$ep" <<EOF
{
  "PR_NUMBER": "1886",
  "PR_TITLE": "Compress Final Report notes",
  "PR_URL": "https://example.com/pr/1886",
  "PR_STATE": "MERGED",
  "BRANCH": "fix/final-report-severity-compress",
  "WORKTREE_PATH": "",
  "CREATED_DATE": "",
  "BACKUP_MANIFEST_PATH": "",
  "NOTES_BACKUP_PATH": "${np}",
  "BRANCH_DELETED": "",
  "CLAUDE_CODE_RESTART_REQUIRED": "",
  "CC_RESTART_REQUIRED": "",
  "CC_RESTART_REASON": "",
  "VSCODE_RELOAD_REQUIRED": "",
  "VSCODE_RELOAD_REASON": "",
  "INSTALLER_RERUN_REQUIRED": "",
  "INSTALLER_RERUN_REASON": "",
  "OS_REBOOT_REQUIRED": "",
  "OS_REBOOT_REASON": ""
}
EOF
}

sid_of() { echo "f1886-$(basename "$1" .json)"; }

# Run the real CLI from a neutral CWD so hooks/libs cannot resolve the real repo; prints the report body.
# The <sid>-<name> basenames outside the control dir are the legacy form the CLI still accepts.
render() { # render <env-path>: each env file is its own session
    local sid cd_ legacy_
    sid="$(sid_of "$1")"
    cd_="${TMPD}/workflow-state/${sid}.control"
    legacy_="${TMPD}/${sid}"
    mkdir -p "$cd_"
    printf '{"issues":[]}\n' | tee "${cd_}/issue-close-outcome.json" > "${legacy_}-issue-close-outcome.json"
    printf '# Intent\n\n## Issues\n- #1886: compress Final Report notes\n' > "${legacy_}-intent.md"
    (cp "$1" "${cd_}/final-report-env.json" && cp "$1" "${legacy_}-final-report-env.json" && cd "${TMPD}/neutral" \
        && rendered_body run_with_timeout 120 node "$RENDER_JS" "$sid" "$(node_path "${legacy_}-final-report-env.json")" \
            "$(node_path "${legacy_}-issue-close-outcome.json")" "$(node_path "${legacy_}-intent.md")")
}

# Lines between "### <name>" and the next "### " heading, blanks dropped.
block_of() { # block_of <stdout> <heading>
    printf '%s\n' "$1" | awk -v h="$2" '$0 == h {f=1; next} f && /^### / {exit} f {print}' \
        | grep -v '^[[:space:]]*$'
}

# NOTE: the prefix starts with "-", so every grep below must pass it via -e.
# NOTE: this repo runs on msys grep 3.0, where "-i" combined with "-F" aborts
# (SIGABRT). Case-insensitive greps here use -i with a literal pattern instead.
SUMMARY_PREFIX='full text: '

# ============================================================================
# A. Compression upper bounds — constant in the input size
# ============================================================================

# assert_bounds <label> <untagged-count>
assert_bounds() {
    local label="$1" n="$2"
    local notes="${TMPD}/notes-${n}.md" envp="${TMPD}/env-${n}.json"
    make_notes "$notes" "$n" 0
    local notes_node; notes_node="$(node_path "$notes")"
    write_env "$envp" "$notes_node"
    local out rc block
    out="$(render "$envp" 2>/dev/null)"; rc=$?
    if [ "$rc" != "0" ]; then
        fail "${label}: render exited ${rc} (expected 0)"
        return
    fi
    block="$(block_of "$out" "### Bugs Found")"
    if [ -z "$block" ]; then
        fail "${label}: '### Bugs Found' block is empty"
        return
    fi
    local problems=""

    # (a) line count <= COMPRESSED_LIST_MAX + 1
    local lines; lines="$(printf '%s\n' "$block" | grep -c .)"
    [ "$lines" -le 11 ] || problems="${problems} line-count=${lines}>11"

    # (b) every NON-pointer line <= TITLE_MAX_CHARS + 20 (= 140; `- [issue-TBD] ` head, #2904)
    local over
    over="$(printf '%s\n' "$block" | grep -v -F -e "$SUMMARY_PREFIX" \
        | awk 'length($0) > 140 {print length($0)}' | head -3 | tr '\n' ',')"
    [ -z "$over" ] || problems="${problems} entry-line-too-long=[${over}]"

    # (c) exactly one summary line
    local sumn; sumn="$(printf '%s\n' "$block" | grep -c -F -e "$SUMMARY_PREFIX")"
    [ "$sumn" = "1" ] || problems="${problems} summary-lines=${sumn}(want 1)"

    # (d) summary line: fixed prose + path + slack. Path length is environment
    #     dependent, so it is added to the bound rather than bounded itself.
    if [ "$sumn" = "1" ]; then
        local sline slen bound
        sline="$(printf '%s\n' "$block" | grep -F -e "$SUMMARY_PREFIX" | head -1)"
        slen="${#sline}"
        bound=$((110 + ${#notes_node} + 32))
        [ "$slen" -le "$bound" ] || problems="${problems} summary-len=${slen}>${bound}"
        # the pointer must actually point somewhere, and the #1886 count summary is gone (#2904)
        case "$sline" in *"full text: ${notes_node}"*) : ;; *) problems="${problems} summary-missing-backup-path" ;; esac
        case "$block" in *"compressed:"*) problems="${problems} legacy-compressed-summary" ;; esac
    fi

    # the raw 300-char body must not survive anywhere in the report
    if printf '%s' "$out" | grep -qF -- "untagged001 ${LONG}"; then
        problems="${problems} full-body-leaked"
    fi

    if [ -z "$problems" ]; then
        pass "${label}: bounded block (lines=${lines}, 1 summary, no full body)"
    else
        fail "${label}:${problems}"
    fi
}

test_bounds_30() { assert_bounds "bounds_30_untagged" 30; }
test_bounds_300() { assert_bounds "bounds_300_untagged" 300; }

# Same bound for 30 and 300 entries is the direct proof of input-independence.
test_bounds_identical_shape() {
    local a b
    a="$(block_of "$(render "${TMPD}/env-30.json" 2>/dev/null)" "### Bugs Found" | grep -c .)"
    b="$(block_of "$(render "${TMPD}/env-300.json" 2>/dev/null)" "### Bugs Found" | grep -c .)"
    if [ "$a" -gt 0 ] && [ "$a" = "$b" ]; then
        pass "bounds_identical_shape: 30-entry and 300-entry blocks both ${a} lines"
    else
        fail "bounds_identical_shape: 30-entry=${a} lines, 300-entry=${b} lines (want equal)"
    fi
}

# ============================================================================
# B. severity:high survives in full (over-compression guard)
# ============================================================================

test_high_kept_verbatim() {
    local notes="${TMPD}/notes-high.md" envp="${TMPD}/env-high.json"
    make_notes "$notes" 12 2
    write_env "$envp" "$(node_path "$notes")"
    local out block problems=""
    out="$(render "$envp" 2>/dev/null)" || { fail "high_kept_verbatim: render failed"; return; }
    block="$(block_of "$out" "### Bugs Found")"
    printf '%s' "$block" | grep -qF -- "HIGH01 ${LONG}" || problems="${problems} HIGH01-truncated"
    printf '%s' "$block" | grep -qF -- "HIGH02 ${LONG}" || problems="${problems} HIGH02-truncated"
    # markers themselves must never reach the report
    printf '%s' "$out" | grep -q -- '<!-- severity:' && problems="${problems} severity-marker-leaked"
    printf '%s' "$out" | grep -q -- '<!-- promoted:' && problems="${problems} promoted-marker-leaked"
    # ... and the untagged neighbours are still compressed
    printf '%s' "$block" | grep -qF -e "$SUMMARY_PREFIX" || problems="${problems} no-summary-line"
    printf '%s' "$out" | grep -qF -- "untagged001 ${LONG}" && problems="${problems} untagged-body-leaked"
    if [ -z "$problems" ]; then
        pass "high_kept_verbatim: both severity:high bodies full, rest compressed, markers stripped"
    else
        fail "high_kept_verbatim:${problems}"
    fi
}

# ============================================================================
# C. fail-open: no backup path / missing file -> (none), exit 0
# ============================================================================

# assert_fail_open <label> <notes-path-value>
assert_fail_open() {
    local label="$1" np="$2" envp="${TMPD}/env-$1.json"
    write_env "$envp" "$np"
    local out rc problems="" h
    out="$(render "$envp" 2>/dev/null)"; rc=$?
    [ "$rc" = "0" ] || problems="${problems} rc=${rc}(want 0)"
    for h in "### Bugs Found" "### Related Tasks" "### Next Tasks"; do
        local b; b="$(block_of "$out" "$h")"
        [ "$b" = "(none)" ] || problems="${problems} [${h}]=[${b}](want (none))"
    done
    if [ -z "$problems" ]; then
        pass "${label}: all three notes sections '(none)', exit 0"
    else
        fail "${label}:${problems}"
    fi
}

test_fail_open_unset() { assert_fail_open "fail_open_unset" ""; }
test_fail_open_missing_file() {
    assert_fail_open "fail_open_missing_file" "${TMPD_NODE}/does-not-exist-notes.md"
}

# ============================================================================
# D. The whole report around compressed notes
# ============================================================================

test_thirteen_headings_survive() {
    local envp="${TMPD}/env-high.json" out missing
    out="$(render "$envp" 2>/dev/null)"
    missing="$(missing_headings "$(sid_of "$envp")" "$out" | tr '\n' ' ')"
    if [ -z "$missing" ]; then
        pass "thirteen_headings_survive: every heading present after compression"
    else
        fail "thirteen_headings_survive: missing: ${missing}"
    fi
}

# A finding body may legitimately mention <BUGS_FOUND>: only the template's own placeholders are
# filled, so the text reaches the report as written (#3382).
test_token_in_a_note_stays_literal() {
    local notes="${TMPD}/notes-token.md" envp="${TMPD}/env-token.json"
    {
        printf '# Worktree Notes\n\n## BugsFound\n'
        printf -- '- high mentions <BUGS_FOUND> and <PR_NUMBER> tokens <!-- severity: high -->\n'
        printf -- '- untagged mentions <NEXT_TASKS> too\n'
        printf '\n## RelatedTasks\n- (none)\n\n## NextTasks\n- (none)\n'
    } > "$notes"
    write_env "$envp" "$(node_path "$notes")"
    local out toks
    out="$(render "$envp" 2>/dev/null)" || { fail "token_in_a_note: render failed"; return; }
    toks="$(printf '%s' "$out" | grep -oE '<[A-Z][A-Z0-9_]+>' | tr '\n' ' ')"
    if [ "$toks" = "<BUGS_FOUND> <PR_NUMBER> <NEXT_TASKS> " ]; then
        pass "token_in_a_note: the three tokens of the notes appear once each as written, no other <TOKEN> is left"
    else
        fail "token_in_a_note: tokens in the report: [${toks}]"
    fi
}

# ============================================================================
# E. Module existence and size
# ============================================================================

# assert_max_lines <label> <file> <max>
assert_max_lines() {
    local label="$1" f="$2" max="$3" n
    if [ ! -f "$f" ]; then fail "${label}: ${f#$SCRIPT_CHECKOUT_ROOT/} missing"; return; fi
    n="$(grep -c '' "$f")"
    if [ "$n" -le "$max" ]; then
        pass "${label}: ${n} lines (<= ${max})"
    else
        fail "${label}: ${n} lines (> ${max} HARD/WARN limit)"
    fi
}

test_notes_module_exists() {
    if [ -f "$NOTES_JS" ]; then
        pass "notes_module_exists: bin/render-final-report/notes.js present"
    else
        fail "notes_module_exists: bin/render-final-report/notes.js missing (pending write-code)"
    fi
}

test_append_cli_size() { assert_max_lines "append_cli_size" "$LOCAL_APPEND_JS" 300; }

# ============================================================================
case_begin "notes-module-exists" "bin/render-final-report/notes.js"
test_notes_module_exists
case_end
case_begin "bounds-30" "bin/render-final-report/notes.js"
test_bounds_30
case_end
case_begin "bounds-300" "bin/render-final-report/notes.js"
test_bounds_300
case_end
case_begin "bounds-identical-shape" "bin/render-final-report/notes.js"
test_bounds_identical_shape
case_end
case_begin "high-kept-verbatim" "bin/render-final-report/notes.js"
test_high_kept_verbatim
case_end
case_begin "fail-open-unset" "bin/render-final-report.js"
test_fail_open_unset
case_end
case_begin "fail-open-missing-file" "bin/render-final-report.js"
test_fail_open_missing_file
case_end
case_begin "thirteen-headings-survive" "bin/render-final-report.js"
test_thirteen_headings_survive
case_end
case_begin "token-in-a-note-stays-literal" "bin/render-final-report.js"
test_token_in_a_note_stays_literal
case_end
case_begin "append-cli-size" "bin/render-final-report/notes.js"
test_append_cli_size
case_end
echo "----"
echo "PASS=${PASS} FAIL=${FAIL}"
[ "$FAIL" -eq 0 ]
