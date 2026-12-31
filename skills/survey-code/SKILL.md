---
name: survey-code
description: Explore the codebase to understand existing patterns, constraints, and relevant files before planning.
model: sonnet
user-invocable: false
---

## Procedure

Run `node "$AGENTS_MAIN_ROOT/skills/survey-code/scripts/survey-code-driver.js" --at start --session <session-id>` and follow what it prints.
When the orchestrator passes `artifact_path` and `context_path`, add `--input <scratchpad file with both as one JSON object>`.

SVC-1. Extract up to 5 behavioral/factual claims ("X does Y", "X is broken") from Background/Motivation and Scope.
   - Exclude aesthetic claims and preferences.
SVC-2. Find the relevant source files, configs, tests, and docs with Glob and Grep, and read them.
   - Verify each claim against the codebase: `holds`, `contradicted`, or `indeterminate` (insufficient evidence).
   - Summarize patterns, constraints, relevant files (with line numbers), and anything else that affects implementation.
SVC-3. Write the findings to ARTIFACT, with both sections below, then present them for user review before proceeding to plan.
   - `## Verified Claims` — per claim, a `- claim: <text>` line, then two indented lines:
     - `verdict: holds | contradicted | indeterminate`
     - `evidence: <file:line or "no matching code found">`
   - With no claims, write "No verifiable behavioral/factual claims found in intent.md or context.md." there.
   - `## Candidate class members` — per sibling of the class being changed (CPR-E2C), two lines; when none, only `- (none detected)`:
     - `- <member name>: <one-line role> (<file>:<line>)`
     - indented: `proposed triage: <MUST | OPTIONAL | NA> — <one-line rationale from the survey evidence>`
   - Triage values:
     - `MUST` — symmetric to the requested change; leaving it unfixed makes the class inconsistent.
     - `OPTIONAL` — related but independently fixable; also when uncertain.
     - `NA` — genuinely orthogonal; no fix needed for this task.

## Rules

- Never modify project source files.
  - The SVC-3 artifact write is required (validity: `skills/_shared/survey-artifact-valid.md`).
- Use Explore subagents for broad searches when needed.
  - Each Explore prompt carries the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section.
- Follow `rules/core-principles.md`.
- Do NOT emit the research-complete sentinel; `make-outline-plan` MOP-0 does.

## Completion

- Skip this skill when the change target is already known (single file/function).
- If the task needs no research (typo fix, docs-only change), run `echo "<<WORKFLOW_RESEARCH_NOT_NEEDED: {reason}>>"`.
  - `{reason}`: ≥3 non-space chars, no placeholder like "none", no `>`.
