---
name: survey-history
description: Investigate git history, docs/history.md, and GitHub issue/PR timeline since the relevant issue opened, to surface changes that may invalidate the issue's premises.
model: sonnet
user-invocable: false
---

## Procedure

Run `node "$AGENTS_MAIN_ROOT/skills/survey-history/scripts/survey-history-driver.js" --at start --session <session-id>`.
When workflow-init passes `artifact_path` and `context_path`, add `--input <scratchpad file with both as one JSON object>`.
Follow what it prints: the input, the commits and merged PRs since the issue opened, and the format of the artifact.

SH-5. **Relevance:** score each commit/PR subject by its count of keywords from intent.md Background/Motivation and Scope.
   - Keywords: ≥4 characters, not the, and, for, with, that, this, from, into, have, been.
   - Keep every score ≥ 1, plus the top 5.

SH-6. Write ARTIFACT.
   - `## Candidate class members` is required in every mode: siblings found in the history (`rules/core-principles.md` CPR-E2C), or `- (none detected)`.
   - Triage:
     - `MUST` = class consistency needs the symmetric change.
     - `OPTIONAL` = related but independently fixable, or uncertain.
     - `NA` = orthogonal.
   - Record each `DATA_GAP` line under `## Data gaps` at the top.

## Rules

- Modify no file but the artifact.
- Never emit the research-complete, premise-fail or premise-ack sentinel; `make-outline-plan` owns them.
- As a subagent, never emit `WORKFLOW_RESEARCH_NOT_NEEDED`.

## Skip conditions

- `closes_issues` absent or empty and no context.md → emit `WORKFLOW_RESEARCH_NOT_NEEDED`.
- docs-only or typo task with no behavioral claims → `echo "<<WORKFLOW_RESEARCH_NOT_NEEDED: docs-only task — history check not applicable>>"`.
- No issue number → never skip.
