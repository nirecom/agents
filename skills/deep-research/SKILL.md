---
name: deep-research
description: Research external information (APIs, libraries, best practices, existing solutions) via web search before planning or implementation.
model: opus
---

When the task needs no external knowledge, skip this skill: emit `echo "<<WORKFLOW_RESEARCH_NOT_NEEDED: {reason}>>"`.
`{reason}`: at least 3 non-space characters, no placeholder like "none", no `>`.

## Procedure

DR-1. Launch the Agent tool with `subagent_type: "web-researcher"` and, as the prompt string, one serialized JSON object:
   - `topic`, `context`
   - `artifact_dir`: PLANS_DIR
   - `dispatch_directive`: the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section
   On `failed` status: surface the summary to the user and stop.
DR-2. Read the report from `artifact_path` once.
DR-3. Present only `## Deep Research: PERFORMED|FAILED`, one line pointing at `artifact_path`, and a summary of ≤200 characters.
   The caller must not re-summarize or paraphrase the findings.

## Rules

- Do not modify any project files.
- Always include source URLs.
- Prefer primary sources (official docs, RFCs) over blog posts.
- When sources contradict each other, report both sides.

## Completion

Run standalone `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --advance --step research --complete --next` and follow the returned `ACTION`.
