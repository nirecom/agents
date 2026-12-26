# shellcheck shell=bash
# tests/skills/feature-2263-subagent-dispatch-prompts/inventory.sh
# Tests: skills/write-code/SKILL.md, agents/test-reviewer.md
# Tags: TL2, skills, dispatch, inventory, scope:issue-specific, pwsh-not-required
# The dispatch inventory as DATA (the test-side SSOT), consumed by detection.sh. Items 3 and 10 carry two sites each.
# Sites are found by anchor pattern, never by line number.
# #3275: row 2 (WT-7) joins because the test-writer dispatch still owes the canonical line (the
# window stops short of WT-8); 10a anchors on `## Procedure` because gate.js replaces RT-0.

# Row: id|file|anchor-ere|lo|hi|form   (form: plain | json | delegated:<id>)
INV_ROWS=(
  '1|skills/write-code/SKILL.md|^WCD-4\. |0|12|plain'
  '2|skills/write-tests/SKILL.md|^WT-7\. |0|30|plain'
  '3a|skills/make-outline-plan/SKILL.md|Delegate to \*\*outline-planner\*\*|0|3|plain'
  '3b|skills/make-outline-plan/SKILL.md|^MOP-C1\. |0|0|delegated:5'
  '4|skills/make-detail-plan/SKILL.md|Delegate to \*\*planner\*\*|0|3|plain'
  '5|skills/_shared/jev-two-stage-judge.md|^[-*#[:space:]]*JJ-2[^0-9]|0|10|plain'
  '8|skills/review-plan-codex/SKILL.md|before\*\* launching reviewer subagent|0|4|plain'
  '9|skills/review-plan-security/SKILL.md|launch .plan-security-reviewer. subagent|0|2|plain'
  '10a|skills/review-tests/SKILL.md|^## Procedure|0|8|plain'
  '10b|skills/review-tests/SKILL.md|launch .test-reviewer. in the foreground|0|2|plain'
  '11|skills/review-code-security/SKILL.md|^RCS-2\. |0|2|json'
  '12|skills/issue-create/SKILL.md|^2b\. Invoke the .issue-create-survey-worker.|0|2|json'
  '13|skills/deep-research/SKILL.md|^DR-1\. |0|8|json'
  '14|skills/refactor-prompts/SKILL.md|Resolve .<PLANS_DIR>.|0|2|plain'
  '15|skills/resume-session/scripts/summarize-transcript-tail.md|^## Brief|-5|12|plain'
  '17|skills/sweep-tests/SKILL.md|^STE-4\. |0|2|plain'
  '18|skills/survey-code/SKILL.md|Use Explore subagents|-1|2|plain'
  '19|agents/test-reviewer.md|^Do not call Edit/Write|0|2|plain'
  '20|skills/sweep-issues/SKILL.md|^SI-[0-9]+\. .*sweep-issues-auditor|0|2|json'
)
