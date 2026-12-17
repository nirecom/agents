#!/usr/bin/env bash
# Tests: skills/review-code-security/SKILL.md
# Tags: scan, filter, outbound, hook, frontmatter, threat-boundary, scope:common
# Structural tests for skills/review-code-security/SKILL.md
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ROOT="$SCRIPT_CHECKOUT_ROOT"
PASS=0
FAIL=0
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
harness_isolate
pass() { echo "  PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "  FAIL: $1"; FAIL=$((FAIL + 1)); }

SKILL="$ROOT/skills/review-code-security/SKILL.md"
PRIVATE_INFO_DOC="$ROOT/docs/scan-outbound.md"

echo "=== review-code-security skill structural tests ==="

case_begin "skill-file-exists" "skills/review-code-security/SKILL.md"
# --- Normal case 1: SKILL.md exists ---
if [ -f "$SKILL" ]; then
    pass "SKILL.md exists"
else
    fail "SKILL.md does not exist"
fi
case_end

case_begin "frontmatter-required-fields" "skills/review-code-security/SKILL.md"
# --- Normal case 2: frontmatter has required fields ---
for field in name description model; do
    if [ -f "$SKILL" ] && grep -qE "^${field}:" "$SKILL" 2>/dev/null; then
        pass "frontmatter has '$field'"
    else
        fail "frontmatter missing '$field'"
    fi
done
case_end

case_begin "frontmatter-effort-absent" "skills/review-code-security/SKILL.md"
# --- Normal case 2b: effort is ABSENT (effort: line removed in #2100) ---
# Requires write_code to delete 'effort:' from frontmatter — FAILS until then.
if [ -f "$SKILL" ] && grep -qE '^effort:' "$SKILL" 2>/dev/null; then
    fail "frontmatter 'effort:' must be absent (was not yet removed)"
else
    pass "frontmatter 'effort:' is absent"
fi
case_end

case_begin "name-field-correct" "skills/review-code-security/SKILL.md"
# --- Normal case 3: name field is review-code-security ---
if [ -f "$SKILL" ] && grep -qE '^name: review-code-security$' "$SKILL" 2>/dev/null; then
    pass "name is 'review-code-security'"
else
    fail "name is not 'review-code-security'"
fi
case_end

case_begin "required-sections-present" "skills/review-code-security/SKILL.md"
# --- Normal case 4: has ## Procedure, ## Rules, ## Patterns by Axis sections ---
for section in "Procedure" "Rules" "Patterns by Axis"; do
    if [ -f "$SKILL" ] && grep -qE "^## ${section}" "$SKILL" 2>/dev/null; then
        pass "has ## $section section"
    else
        fail "missing ## $section section"
    fi
done
case_end

case_begin "axis-headers-present" "skills/review-code-security/SKILL.md"
# --- Normal case 5: has the 3 axis headers ---
for axis in "Axis 1: Information Leakage" "Axis 2: Third-Party Access" "Axis 3: External Access"; do
    if [ -f "$SKILL" ] && grep -qF "### $axis" "$SKILL" 2>/dev/null; then
        pass "has '### $axis' header"
    else
        fail "missing '### $axis' header"
    fi
done
case_end

case_begin "patterns-by-axis-references-threat-boundary" "skills/review-code-security/SKILL.md"
# --- #2020: the opening of ## Patterns by Axis (before the first ### axis) points at the
# review criteria's Threat boundary section ---
PBA_HEAD="$(awk '/^## Patterns by Axis/{f=1; next} f && /^##/{exit} f' "$SKILL" 2>/dev/null || true)"
if [ -n "$PBA_HEAD" ] && printf '%s\n' "$PBA_HEAD" | grep -qF 'Threat boundary'; then
    pass "Patterns by Axis opens with a Threat boundary reference"
else
    fail "Patterns by Axis has no Threat boundary reference before its first axis"
fi
case_end

case_begin "owasp-cwe-citations" "skills/review-code-security/SKILL.md"
# --- Normal case 6: contains OWASP or CWE- citations ---
if [ -f "$SKILL" ] && grep -qE '(OWASP|CWE-)' "$SKILL" 2>/dev/null; then
    pass "contains OWASP/CWE citations"
else
    fail "missing OWASP/CWE citations"
fi
case_end

case_begin "security-scanner-launch-model" "skills/review-code-security/SKILL.md"
# --- Normal case 7 (#2100 Step 5): the security-scanner launch (RCS-2 exit 3
# fallback) passes the model from resolve-role-model --role reviewer. FAILS until then.
# #3275: the exit branches may move behind bin/codex-review-loop-next-action
# (--format security-code --stage review-code-security --exit 3 --control-dir D),
# so the launch line is searched in SKILL.md and in that CLI's stdout.
NA_TMP="$(make_tmp)"
mkdir -p "$NA_TMP/ctl"
NA_OUT=""
if [ -f "$ROOT/bin/codex-review-loop-next-action" ]; then
    NA_OUT="$(cd "$NA_TMP" && run_with_timeout 30 node "$ROOT/bin/codex-review-loop-next-action" \
        --format security-code --stage review-code-security --exit 3 --control-dir "$NA_TMP/ctl" 2>/dev/null || true)"
fi
spawn="$( { cat "$SKILL" 2>/dev/null; printf '%s\n' "$NA_OUT"; } | grep -E '[Ll]aunch (the )?`?security-scanner`?' || true)"
if [ -z "$spawn" ]; then
    fail "7: no security-scanner launch line found"
elif ! printf '%s' "$spawn" | grep -qF 'resolve-role-model'; then
    fail "7: security-scanner launch does not resolve its model via resolve-role-model"
elif ! printf '%s' "$spawn" | grep -qE -- '--role reviewer([^-a-z]|$)'; then
    fail "7: security-scanner launch does not use --role reviewer"
elif ! printf '%s' "$spawn" | grep -qE 'model[=:]'; then
    fail "7: security-scanner launch does not pass a model: parameter"
else
    pass "7: security-scanner launch passes model= from resolve-role-model --role reviewer"
fi
case_end

case_begin "exit-branches-point-at-next-action" "skills/review-code-security/SKILL.md"
# #3275: the exit branches (exit 6/9 accept, check-finalized HALT) are owned by the CLI.
if grep -qF 'codex-review-loop-next-action' "$SKILL" 2>/dev/null; then
    pass "SKILL.md points at codex-review-loop-next-action"
else
    fail "SKILL.md does not point at codex-review-loop-next-action"
fi
case_end

case_begin "cross-references-review-plan-security" "skills/review-code-security/SKILL.md"
# --- Normal case 8: cross-references /review-plan-security ---
if [ -f "$SKILL" ] && grep -qF '/review-plan-security' "$SKILL" 2>/dev/null; then
    pass "cross-references /review-plan-security"
else
    fail "does not cross-reference /review-plan-security"
fi
case_end

case_begin "references-scan-outbound" "skills/review-code-security/SKILL.md"
# --- Normal case 9: references docs/scan-outbound.md ---
if [ -f "$SKILL" ] && grep -qF 'docs/scan-outbound.md' "$SKILL" 2>/dev/null; then
    pass "references docs/scan-outbound.md"
else
    fail "does not reference docs/scan-outbound.md"
fi
case_end

case_begin "automated-coverage-phrase" "skills/review-code-security/SKILL.md"
# --- Normal case 10: contains 'Automated coverage' phrase ---
if [ -f "$SKILL" ] && perl -lne 'if (/Automated coverage/i) { $found=1 } END { exit($found ? 0 : 1) }' "$SKILL" 2>/dev/null; then
    pass "SKILL.md contains 'Automated coverage' phrase"
else
    fail "SKILL.md does not contain 'Automated coverage' phrase"
fi
case_end

case_begin "no-absolute-paths" "skills/review-code-security/SKILL.md"
# --- Edge case 11: no absolute paths (public repo leak check) ---
if [ -f "$SKILL" ] && grep -qiE '(^|[^a-zA-Z])(c:/|/home/|/Users/)' "$SKILL" 2>/dev/null; then
    fail "absolute path found in SKILL.md (public repo leak)"
else
    pass "no absolute paths in SKILL.md"
fi
case_end

case_begin "no-private-repo-references" "skills/review-code-security/SKILL.md"
# --- Edge case 12: no references to my-private-repo/ ---
if [ -f "$SKILL" ] && grep -qF 'my-private-repo/' "$SKILL" 2>/dev/null; then
    fail "SKILL.md references my-private-repo/ (private repo leak)"
else
    pass "no references to my-private-repo/ in SKILL.md"
fi
case_end

case_begin "aws-key-pattern-in-code-blocks" "skills/review-code-security/SKILL.md"
# --- Security case 13: AWS key pattern appears only inside backticks/code blocks ---
# Strategy: strip fenced code blocks (``` ... ```) and inline backtick spans, then search.
if [ -f "$SKILL" ]; then
    stripped=$(perl -0777 -pe 's/```.*?```//gs; s/`[^`]*`//g' "$SKILL" 2>/dev/null || true)
    if echo "$stripped" | grep -qE 'AKIA[0-9A-Z]{16}'; then
        fail "AWS key pattern AKIA[0-9A-Z]{16} appears outside code blocks/backticks in SKILL.md"
    else
        pass "AWS key pattern only appears inside code blocks/backticks (or not at all)"
    fi
else
    pass "SKILL.md absent — security pattern check skipped (file-existence failure already recorded)"
fi
case_end

case_begin "scan-outbound-mentions-exactly-once" "skills/review-code-security/SKILL.md"
# --- Idempotency case 14: docs/scan-outbound.md mentions review-code-security exactly once ---
if [ -f "$PRIVATE_INFO_DOC" ]; then
    count=$(grep -c 'review-code-security' "$PRIVATE_INFO_DOC" 2>/dev/null || true)
    : "${count:=0}"
    if [ "$count" -eq 1 ]; then
        pass "docs/scan-outbound.md mentions review-code-security exactly once"
    else
        fail "docs/scan-outbound.md mentions review-code-security $count times (expected exactly 1)"
    fi
else
    fail "docs/scan-outbound.md does not exist"
fi
case_end

case_begin "completion-section-present" "skills/review-code-security/SKILL.md"
# --- Normal case 15: SKILL.md has a ## Completion section ---
if [ -f "$SKILL" ] && grep -qE '^## Completion' "$SKILL" 2>/dev/null; then
    pass "SKILL.md has ## Completion section"
else
    fail "SKILL.md missing ## Completion section"
fi
case_end

case_begin "completion-sentinel-present" "skills/review-code-security/SKILL.md"
# --- Normal case 16: Completion section contains review_security_complete sentinel ---
if [ -f "$SKILL" ] && grep -qF 'WORKFLOW_MARK_STEP_review_security_complete' "$SKILL" 2>/dev/null; then
    pass "Completion section contains review_security_complete sentinel"
else
    fail "Completion section missing review_security_complete sentinel"
fi
case_end

case_begin "scanner-prompt-carries-boundary-version-echo" "skills/review-code-security/SKILL.md"
# --- #2020: the security-scanner launch sets boundary_version_echo in the scanner's JSON prompt, so
# the scanner echoes the boundary version its report was written against ---
if [ -f "$SKILL" ] && grep -qF 'boundary_version_echo' "$SKILL"; then
    pass "SKILL.md sets boundary_version_echo in the security-scanner JSON prompt"
else
    fail "SKILL.md does not set boundary_version_echo in the security-scanner JSON prompt"
fi
case_end

case_begin "scanner-prompt-keys-match-input-contract" "skills/review-code-security/SKILL.md"
# --- #1993 S10: every key RCS-2 sets in the scanner's JSON prompt is one the scanner's Input contract
# lists, and approved_plans is set on both sides ---
SCANNER_MD="$SCRIPT_CHECKOUT_ROOT/agents/security-scanner.md"
RCS2_KEYS=$(awk '/^RCS-2\./{f=1} f && /^RCS-3\./{exit} f{print}' "$SKILL" 2>/dev/null | grep -oE '`[a-z_]+` key' | tr -d '`' | sed 's/ key$//' | sort -u)
SCANNER_KEYS=$(awk '/^## Input contract/{f=1; next} f && /^## /{exit} f{print}' "$SCANNER_MD" 2>/dev/null | grep -oE '^- `[a-z_]+`' | sed 's/^- `//; s/`$//' | sort -u)
if printf '%s\n' "$RCS2_KEYS" | grep -qxF approved_plans; then
    pass "RCS-2 sets the approved_plans key"
else
    fail "RCS-2 does not set the approved_plans key (keys: $(echo $RCS2_KEYS))"
fi
MISSING_KEYS=""
for k in $RCS2_KEYS; do printf '%s\n' "$SCANNER_KEYS" | grep -qxF "$k" || MISSING_KEYS="$MISSING_KEYS $k"; done
if [ -n "$RCS2_KEYS" ] && [ -z "$MISSING_KEYS" ]; then
    pass "every RCS-2 JSON key is listed in the security-scanner Input contract"
else
    fail "RCS-2 JSON keys missing from the security-scanner Input contract:${MISSING_KEYS:- (no RCS-2 keys found)}"
fi
case_end

echo ""
echo "=== Results: $PASS passed, $FAIL failed ==="
[ "$FAIL" -eq 0 ]
