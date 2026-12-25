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
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_own_codex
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
cxf_work_repo "$FX_TMP"  # the plan reviewer runs from FX_TMP and needs a repo there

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

# #2020: codex_core_review_criteria_section <heading> prints one `## <heading>` section of the marker-stripped
# review-criteria.md. Assumed seam: like codex_core_review_criteria_block, it reads
# <lib>/../../skills/_shared/review-criteria.md, so a copy of the library over a fixture tree reads the fixture.
SECT_LIB="$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-review-criteria.sh"
# sect_tree <name> <criteria line>... -> a tree under FX_TMP holding the library and that criteria file.
sect_tree() {
  local t="$FX_TMP/sect-$1"; shift
  mkdir -p "$t/bin/lib" "$t/skills/_shared"
  cp -f "$SECT_LIB" "$t/bin/lib/"
  printf '%s\n' "$@" > "$t/skills/_shared/review-criteria.md"
  printf '%s' "$t"
}
# sect_run <tree> <heading> -> S_OUT / S_ERR_LINES / S_RC
sect_run() {
  S_OUT="$( . "$1/bin/lib/codex-review-criteria.sh"; codex_core_review_criteria_section "$2" 2>"$FX_TMP/sect-err.txt" )"
  S_RC=$?
  S_ERR_LINES="$(grep -c . "$FX_TMP/sect-err.txt")"
}
SECT_OK="$(sect_tree ok '# Fixture criteria' 'intro' '## Alpha' 'alpha one' '<!-- example -->' 'example line' '<!-- /example -->' \
  '### Alpha sub' 'alpha two' '<!-- code-review-only -->' 'cr line' '<!-- /code-review-only -->' '' '## Alpha Beta' 'ab line' '## Gamma' 'gamma line')"
SECT_BAD="$(sect_tree bad '## Alpha' 'alpha one' '<!-- example -->' 'never closed')"

case_begin "criteria-section-extracts-one-section" "bin/lib/codex-review-criteria.sh"
sect_run "$SECT_OK" "Alpha"
assert_eq "the section exits 0" "0" "$S_RC"
assert_eq "the body from the line after the heading to the next ## heading, examples and code-review-only dropped" \
  "$(printf 'alpha one\n### Alpha sub\nalpha two')" "$S_OUT"
sect_run "$SECT_OK" "Gamma"
assert_eq "the last section runs to the end of the file" "gamma line" "$S_OUT"
case_end

case_begin "criteria-section-missing-returns-1" "bin/lib/codex-review-criteria.sh"
sect_run "$SECT_OK" "Delta"
assert_eq "a missing section returns 1" "1|0" "$S_RC|${#S_OUT}"
assert_eq "with one stderr line" "1" "$S_ERR_LINES"
case_end

case_begin "criteria-section-empty-returns-1" "bin/lib/codex-review-criteria.sh"
SECT_EMPTY="$(sect_tree empty '# Fixture criteria' '## Reporting minimum' '' '## Next' 'next line')"
sect_run "$SECT_EMPTY" "Reporting minimum"
assert_eq "a heading with an empty body returns 1 and prints nothing" "1|0" "$S_RC|${#S_OUT}"
assert_eq "with one stderr line" "1" "$S_ERR_LINES"
sect_run "$SECT_EMPTY" "Next"
assert_eq "counterpart: the following non-empty section still prints" "0|next line" "$S_RC|$S_OUT"
SECT_NOFILE="$(sect_tree nofile)"
: > "$SECT_NOFILE/skills/_shared/review-criteria.md"
sect_run "$SECT_NOFILE" "Reporting minimum"
assert_eq "an empty criteria file returns 1 and prints nothing" "1|0" "$S_RC|${#S_OUT}"
assert_eq "with one stderr line" "1" "$S_ERR_LINES"
case_end

case_begin "criteria-section-broken-markers-returns-1" "bin/lib/codex-review-criteria.sh"
sect_run "$SECT_BAD" "Alpha"
assert_eq "an unclosed marker returns 1 and prints nothing" "1|0" "$S_RC|${#S_OUT}"
assert_eq "with one stderr line" "1" "$S_ERR_LINES"
case_end

case_begin "criteria-section-real-reporting-minimum" "bin/lib/codex-review-criteria.sh"
REAL_SECT="$( . "$SECT_LIB"; codex_core_review_criteria_section "Reporting minimum" 2>/dev/null )"
REAL_RC=$?
REAL_BLOCK="$( . "$SECT_LIB"; codex_core_review_criteria_block 2>/dev/null )"
assert_eq "the shipped criteria carry the section" "0" "$REAL_RC"
assert_ne "and it is not empty" "" "$REAL_SECT"
assert_contains "the section is delivered inside the criteria block too" "$REAL_SECT" "$REAL_BLOCK"
case_end

finish
