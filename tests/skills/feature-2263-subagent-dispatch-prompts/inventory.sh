# shellcheck shell=bash
# tests/skills/feature-2263-subagent-dispatch-prompts/inventory.sh
# Tests: skills/write-code/SKILL.md, agents/test-reviewer.md
# Tags: TL2, skills, dispatch, inventory, scope:issue-specific, pwsh-not-required
# The dispatch inventory as DATA (the test-side SSOT), run below and consumed by detection.sh. Item 10 carries two sites.
# Sites are found by anchor pattern, never by line number.
# #3275: row 2 (WT-7) joins because the test-writer dispatch still owes the canonical line (the
# window stops short of WT-8); 10a anchors on `## Procedure` because gate.js replaces RT-0.
# #3331: items 3, 4 and 12 left: the drivers of make-outline-plan, make-detail-plan and issue-create print those launches.

# Row: id|file|anchor-ere|lo|hi|form   (form: plain | json | delegated:<id>)
INV_ROWS=(
  '1|skills/write-code/SKILL.md|^WCD-4\. |0|12|plain'
  '2|skills/write-tests/SKILL.md|^WT-7\. |0|30|plain'
  '5|skills/_shared/jev-two-stage-judge.md|^[-*#[:space:]]*JJ-2[^0-9]|0|10|plain'
  '8|skills/review-plan-codex/SKILL.md|before\*\* launching reviewer subagent|0|4|plain'
  '9|skills/review-plan-security/SKILL.md|launch .plan-security-reviewer. subagent|0|2|plain'
  '10a|skills/review-tests/SKILL.md|^## Procedure|0|8|plain'
  '10b|skills/review-tests/SKILL.md|launch .test-reviewer. in the foreground|0|2|plain'
  '11|skills/review-code-security/SKILL.md|^RCS-2\. |0|9|json'
  '13|skills/deep-research/SKILL.md|^DR-1\. |0|8|json'
  '14|skills/refactor-prompts/SKILL.md|^2\. Scan|0|2|plain'
  '15|skills/resume-session/scripts/summarize-transcript-tail.md|^## Brief|-5|12|plain'
  '17|skills/sweep-tests/SKILL.md|^STE-4\. |0|3|plain'
  '18|skills/survey-code/SKILL.md|Use Explore subagents|-1|2|plain'
  '19|agents/test-reviewer.md|^Do not call Edit/Write|0|2|plain'
  '20|skills/sweep-issues/SKILL.md|^SI-[0-9]+\. .*sweep-issues-auditor|0|2|json'
)

# Every row runs against the real files: a dead anchor or a site without its reference fails here.
case_begin "INV-rows-hold" "skills/write-code/SKILL.md"
for row in "${INV_ROWS[@]}"; do
  ROWS=$((ROWS + 1))
  IFS='|' read -r inv_id inv_file inv_anchor inv_lo inv_hi inv_form <<<"$row"
  ck "INV row $inv_id: $inv_file names the section at its dispatch site" "yes" \
    "$(inv_verdict "$SCRIPT_CHECKOUT_ROOT" "$inv_file" "$inv_anchor" "$inv_lo" "$inv_hi" "$inv_form")"
done
case_end
