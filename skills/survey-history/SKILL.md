---
name: survey-history
description: Investigate git history, docs/history.md, and GitHub issue/PR timeline since the relevant issue opened, to surface changes that may invalidate the issue's premises.
model: sonnet
user-invocable: false
---

## Procedure

Resolve `<PLANS_DIR>` once per `skills/_shared/resolve-plans-dir.md`.
When workflow-init passes `artifact_path` and `context_path`, use those instead.

SH-1. **Input:** read the first that exists, and take the issue number N from it.
   - The path printed by `node "$AGENTS_MAIN_ROOT/bin/plan-artifact-path" --step clarify_intent`.
     - N is in `## Issues`.
   - `<PLANS_DIR>/<session-id>-context.md`.
     - N is `issue-number` in `## Session metadata`.
   - N is `(none)`, absent, or non-integer → SH-3.

SH-2. Set `openedAt` from `gh issue view <N> --json createdAt --jq .createdAt`.
   - On failure, to 90 days ago.
   - Go to SH-4.

SH-3. **Keyword-only mode:** run `bash "$AGENTS_MAIN_ROOT/skills/survey-history/scripts/keyword-only-mode.sh"`, follow its output, write the artifact (SH-6), and stop.

SH-4. Run in parallel:
   a. `git log --since=<openedAt> --pretty=format:"%h %ad %s" --date=short`
   b. `bash "$AGENTS_MAIN_ROOT/skills/survey-history/scripts/history-docs-search.sh" --since <openedAt>`, then follow its output.
   c. `gh pr list --state merged --search "merged:>=<openedAt>" --limit 20 --json number,title,mergedAt`

SH-5. **Relevance:** score each commit/PR subject by its count of keywords from intent.md Background/Motivation and Scope.
   - Keywords: ≥4 characters, not the, and, for, with, that, this, from, into, have, been.
   - Keep every score ≥ 1, plus the top 5.

SH-6. Write `<PLANS_DIR>/<session-id>-survey-history.md` in the format printed by `bash "$AGENTS_MAIN_ROOT/skills/survey-history/scripts/artifact-template.sh"`.
   - `## Candidate class members` is required in every mode: siblings found in the history (`rules/core-principles.md` CPR-E2C), or `- (none detected)`.
   - Triage:
     - `MUST` = class consistency needs the symmetric change.
     - `OPTIONAL` = related but independently fixable, or uncertain.
     - `NA` = orthogonal.

## Rules

- Modify no file but the artifact.
- Never emit the research-complete, premise-fail or premise-ack sentinel; `make-outline-plan` owns them.
- As a subagent, never emit `WORKFLOW_RESEARCH_NOT_NEEDED`.
- On a gh failure, record it under `## Data gaps` at the top of the artifact and continue.

## Skip conditions

- `closes_issues` absent or empty and no context.md → emit `WORKFLOW_RESEARCH_NOT_NEEDED`.
- docs-only or typo task with no behavioral claims → `echo "<<WORKFLOW_RESEARCH_NOT_NEEDED: docs-only task — history check not applicable>>"`.
- No issue number → never skip; use SH-3.
