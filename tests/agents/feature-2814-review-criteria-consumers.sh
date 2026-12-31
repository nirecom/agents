#!/usr/bin/env bash
# tests/agents/feature-2814-review-criteria-consumers.sh
# Tests: skills/_shared/nfr-severity-calibration.md, agents/outline-reviewer.md, agents/plan-security-reviewer.md, agents/test-reviewer.md, skills/_shared/severity.md, skills/issue-create/SKILL.md, skills/_shared/test-design.md, skills/review-tests/SKILL.md, rules/mid-workflow-findings.md, rules/github-issues.md, .github/labels.yml, bin/github-issues/issue-create.sh, agents/supervisor-audit.md
# Tags: TL1, static, review-criteria, severity, upstream-inconsistency, course-correction, issue-2814, issue-2020, threat-boundary, scope:issue-specific, pwsh-not-required
# #2814 reopen T1/T2/T7 (static part): the CC reviewers fetch the review criteria block through
# the calibration doc; severity has one definition (skills/_shared/severity.md) that every former
# definer references; supervisor-audit names the course-correction lookup file.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
CO_ROOT="$(make_tmp)"
readonly CO_ROOT
trap 'cd / 2>/dev/null; rm -rf "$CO_ROOT"' EXIT
harness_isolate "$CO_ROOT/iso"
unset CLAUDE_CODE_SESSION_ID
cd "$CO_ROOT" || exit 1

R="$SCRIPT_CHECKOUT_ROOT"
CALIB="skills/_shared/nfr-severity-calibration.md"
SEV_REF="skills/_shared/severity.md"
ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "${3:0:300}")"; fi; }
# has <rel> <text> — yes / no / missing (a missing file never passes a "no" check).
has() { if [ ! -f "$R/$1" ]; then printf missing; elif grep -q -F -- "$2" "$R/$1"; then printf yes; else printf no; fi; }

case_begin "reviewers-fetch-criteria-via-calibration" "skills/_shared/nfr-severity-calibration.md"
for a in outline-reviewer plan-security-reviewer test-reviewer; do
  ck "$a: fetches the review criteria block through the calibration doc" "yes" \
    "$(has "agents/$a.md" 'Fetch the review criteria block by the reviewer steps of `skills/_shared/nfr-severity-calibration.md` and apply it.')"
done
ck "calibration: names bin/review-criteria-block" "yes" "$(has "$CALIB" 'bin/review-criteria-block')"
ck "calibration: still names bin/project-nfr-block" "yes" "$(has "$CALIB" 'bin/project-nfr-block')"
ck "calibration: no 'standard adversarial'" "no" "$(has "$CALIB" 'standard adversarial')"
ck "calibration: reviewers never Read the two files directly" "yes" \
  "$(has "$CALIB" 'never Read `skills/_shared/review-criteria.md` or `skills/_shared/severity.md` directly')"
case_end

case_begin "reviewer-thoroughness-words-removed" "agents/outline-reviewer.md"
for w in "Knock-out" "nice-to-have"; do
  ck "outline-reviewer: no '$w'" "no" "$(has agents/outline-reviewer.md "$w")"
done
ck "outline-reviewer: tags severity by the delivered definition" "yes" "$(has agents/outline-reviewer.md 'Tag severity by the severity definition in the review criteria block.')"
case_end

case_begin "former-definers-reference-severity-md" "skills/_shared/severity.md"
ck "severity.md exists (precondition)" "yes" "$([ -f "$R/$SEV_REF" ] && printf yes || printf no)"
for f in skills/issue-create/SKILL.md skills/_shared/test-design.md skills/review-tests/SKILL.md rules/mid-workflow-findings.md rules/github-issues.md .github/labels.yml bin/github-issues/issue-create.sh bin/github-issues/severity-audit.sh; do
  ck "$f: references $SEV_REF" "yes" "$(has "$f" "$SEV_REF")"
done
ck "issue-create: keeps the no-inference sentence" "yes" "$(has skills/issue-create/SKILL.md 'no script under `bin/` infers severity')"
case_end

case_begin "old-tier-wording-removed" "skills/_shared/test-design.md"
ck "test-design: no 'critical:' tier" "no" "$(has skills/_shared/test-design.md 'critical:')"
ck "review-tests: no 'critical and high'" "no" "$(has skills/review-tests/SKILL.md 'critical and high')"
ck "review-tests: no '\`high\`-tier gap'" "no" "$(has skills/review-tests/SKILL.md '`high`-tier gap')"
case_end

# #2020: the CC fallback plan security reviewer points at the threat boundary section
# next to its axes and follows its #2020 marker form; the wording itself is the agent's to choose.
# #3331: security-scanner gets the same steps from `bin/procedure-steps security-scanner`.
case_begin "security-reviewers-reference-the-threat-boundary" "agents/plan-security-reviewer.md"
PSR="agents/plan-security-reviewer.md"
ck "plan-security-reviewer: references the Threat boundary section" "yes" "$(has "$PSR" 'Threat boundary')"
ck "plan-security-reviewer: names the [NOT-CONCERN] marker form" "yes" "$(has "$PSR" '[NOT-CONCERN]')"
ck "plan-security-reviewer: still fetches the criteria block (precondition)" "yes" "$(has "$PSR" 'skills/_shared/nfr-severity-calibration.md')"
case_end

case_begin "pause-looks-up-course-corrections" "agents/supervisor-audit.md"
ck "supervisor-audit: names the lookup file" "yes" "$(has agents/supervisor-audit.md 'agents/supervisor-audit/course-correction-lookup.md')"
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
