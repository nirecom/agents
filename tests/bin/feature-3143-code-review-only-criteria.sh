#!/usr/bin/env bash
# Tests: bin/lib/codex-review-criteria.sh, bin/review-code-codex, skills/review-code-security/scripts/run-codex-review-loop.sh
# Tags: feature-3143, review-criteria, code-review-only, security-code, codex-review-loop, TL2, scope:issue-specific
#
# #3143 S7: the <!-- code-review-only --> section of skills/_shared/review-criteria.md reaches the
# reviewer of review_security (wrapper -> loop -> bin/review-code-codex, format security-code) on an
# impl-only change, and never the reviewer of a plan review (bin/review-plan-codex). Only the codex
# CLI is stubbed: it records the prompt it is handed on stdin.
# TL3 gap: the real codex CLI and how it weighs the delivered section.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# The 2937 fixture pins WORKFLOW_STATE_DIR / WORKFLOW_PLANS_DIR at top level (harness_isolate),
# unsets CLAUDE_CODE_SESSION_ID, points CLAUDE_TRANSCRIPT_BASE_DIR at an empty dir, cds to FX_TMP.
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# Re-state the fixture's pins at this file's top level (the isolation checker reads each file on its own).
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"
# codex-core.sh logs under $HOME/.claude; keep it in the fixture (#2662).
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/home-userprofile-pin.sh"
mkdir -p "$FX_TMP/home"
pin_home_and_userprofile "$FX_TMP/home"

# The fixture stubs both reviewers; this file needs the real ones, so only codex is stubbed.
cp -f "$SCRIPT_CHECKOUT_ROOT/bin/review-code-codex" "$SCRIPT_CHECKOUT_ROOT/bin/review-plan-codex" "$ROOT/bin/"
MOCK_BIN="$FX_TMP/mock-bin"
mkdir -p "$MOCK_BIN"
printf '%s\n' '#!/usr/bin/env bash' 'cat > "${CODEX_MOCK_PROMPT:-/dev/null}"' \
    'printf "## Concern Delta\n\n## HIGH\n(none)\n\n## MEDIUM\n(none)\n\n## LOW\n(none)\n"' \
    'exit 0' > "$MOCK_BIN/codex"
chmod +x "$MOCK_BIN/codex"
export PATH="$MOCK_BIN:$PATH"

# The first line only the security-code delivery carries (the code-review-only section body), taken
# from the criteria CLI's own output for the two formats, and one line outside it (delivered to every format).
CRIT_BLOCK="$SCRIPT_CHECKOUT_ROOT/bin/review-criteria-block"
CRIT_DEFAULT="$FX_TMP/crit-default.txt"; CRIT_SECCODE="$FX_TMP/crit-seccode.txt"
bash "$CRIT_BLOCK" >"$CRIT_DEFAULT" 2>/dev/null
bash "$CRIT_BLOCK" --format security-code > "$CRIT_SECCODE" 2>/dev/null
CR_BODY="$(tr -d '\r' < "$CRIT_SECCODE" | grep -v -x -F -f "$CRIT_DEFAULT" | sed '/^$/d' | head -n 1)"
SHARED_LINE="Zero concerns is a valid result."
prompt_of() { tr -d '\r' < "$1" 2>/dev/null; }

case_begin "fixture-criteria-section-is-present" "bin/lib/codex-review-criteria.sh"
assert_ne "the real criteria carry a non-empty code-review-only body" "" "$CR_BODY"
case_end

case_begin "security-code-reviewer-receives-code-review-only-section" "skills/review-code-security/scripts/run-codex-review-loop.sh"
sid="s7sec"
seed_sid "$sid"
# An impl-only change on top of the committed feature diff.
printf 'line 11\n' >> "$REPO/reviewed.txt"
export CODEX_MOCK_PROMPT="$FX_TMP/$sid-prompt.txt"
wrap review-code-security "$sid"
unset CODEX_MOCK_PROMPT
SEC_PROMPT="$(prompt_of "$FX_TMP/$sid-prompt.txt")"
assert_contains "precondition: codex was handed the review criteria (wrapper rc=$W_RC)" "[REVIEW CRITERIA START]" "$SEC_PROMPT"
assert_contains "the security-code reviewer receives the code-review-only body" "$CR_BODY" "$SEC_PROMPT"
assert_contains "together with the shared criteria" "$SHARED_LINE" "$SEC_PROMPT"
assert_not_contains "no marker line reaches the reviewer" "code-review-only" "$SEC_PROMPT"
git -C "$REPO" checkout -q -- reviewed.txt
case_end

case_begin "review-code-codex-delivers-section-directly" "bin/review-code-codex"
export CODEX_MOCK_PROMPT="$FX_TMP/direct-prompt.txt"
( cd "$REPO" || exit 1; AGENTS_MAIN_ROOT="$ROOT" bash "$ROOT/bin/review-code-codex" --base main --base-state RECORDED >/dev/null 2>&1 )
unset CODEX_MOCK_PROMPT
DIRECT_PROMPT="$(prompt_of "$FX_TMP/direct-prompt.txt")"
assert_contains "precondition: review-code-codex handed codex the criteria" "[REVIEW CRITERIA START]" "$DIRECT_PROMPT"
assert_contains "review-code-codex on its own delivers the code-review-only body" "$CR_BODY" "$DIRECT_PROMPT"
case_end

case_begin "plan-review-reviewer-never-receives-code-review-only-section" "bin/lib/codex-review-criteria.sh"
sid="s7plan"
seed_sid "$sid"
export CODEX_MOCK_PROMPT="$FX_TMP/$sid-prompt.txt"
loop "$sid" detail-plan --cap 2
unset CODEX_MOCK_PROMPT
PLAN_PROMPT="$(prompt_of "$FX_TMP/$sid-prompt.txt")"
assert_contains "precondition: the plan reviewer was handed the review criteria (loop rc=$L_RC)" "[REVIEW CRITERIA START]" "$PLAN_PROMPT"
assert_contains "the plan reviewer receives the shared criteria" "$SHARED_LINE" "$PLAN_PROMPT"
assert_not_contains "but not the code-review-only body" "$CR_BODY" "$PLAN_PROMPT"
assert_not_contains "nor any marker line" "code-review-only" "$PLAN_PROMPT"
case_end

finish
