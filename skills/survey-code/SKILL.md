---
name: survey-code
description: Explore the codebase to understand existing patterns, constraints, and relevant files before planning.
model: sonnet
user-invocable: false
---

Investigate the codebase related to the given task.

## Procedure

### SVC-0 — Resolve <PLANS_DIR>

- When the orchestrator passes `artifact_path` and `context_path`, use them and skip this step.
- Otherwise run `bash "$AGENTS_MAIN_ROOT/bin/workflow-plans-dir"` per `skills/_shared/resolve-plans-dir.md`.

SVC-1. **Claim extraction** (before reading any code): read the first of these that exists.
   If neither does, go to SVC-2 with an empty claim list.
   - preferred: `intent.md`, at the path printed by `node "$AGENTS_MAIN_ROOT/bin/plan-artifact-path" --step clarify_intent`
   - fallback: `<PLANS_DIR>/<session-id>-context.md`, sections "User initial prompt" and "Issue body"
   - Extract up to 5 behavioral/factual claims ("X does Y", "X is broken") from Background/Motivation and Scope.
     - Exclude aesthetic claims and preferences.
SVC-2. Identify candidate files and areas using Glob and Grep.
SVC-3. Read relevant source files, configs, tests, and docs.
SVC-4. Verify each claim against the codebase: `holds`, `contradicted`, or `indeterminate` (insufficient evidence).
SVC-5. Summarize existing patterns, architectural constraints, relevant files (with line numbers), and anything else that affects implementation.
SVC-6. Write the findings to `<PLANS_DIR>/<session-id>-survey-code.md`, with both sections below.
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
SVC-7. Present findings for user review before proceeding to plan.

## Rules

- Never modify project source files.
  - The SVC-6 artifact write is required (validity: `skills/_shared/survey-artifact-valid.md`).
- Use Explore subagents for broad searches when needed.
  - Each Explore prompt carries the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section.
- Follow `rules/core-principles.md`.
- Do NOT emit the research-complete sentinel; `make-outline-plan` MOP-0 does.

## Completion

- Skip this skill when the change target is already known (single file/function).
- If the task needs no research (typo fix, docs-only change), run `echo "<<WORKFLOW_RESEARCH_NOT_NEEDED: {reason}>>"`.
  - `{reason}`: ≥3 non-space chars, no placeholder like "none", no `>`.
