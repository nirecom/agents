---
name: save-research
description: Save useful research findings to my-specs-repo research-results for future reference.
model: sonnet
argument-hint: "<topic-slug>"
context: fork
---

`<RESULTS>` = `../my-specs-repo/projects/engineering/research-results`, beside the main worktree.

## Procedure

SR-1. Pick the findings worth preserving from the current conversation.
   If there is no research yet, tell the user and stop.
   Use the argument, or a name derived from the topic, as the kebab-case `slug`.
   When `<RESULTS>/` already holds a file on the topic, propose updating that one.
SR-2. Draft the document in chat, in the format of the existing files and in this order:
   - `# <Title>`, `Date: <YYYY-MM-DD>`, `Motivation: <the question or decision the research informed>`
   - `## Background`: context that motivated the investigation
   - `## Key Findings`: per finding, `### <N>. <Finding>`, a summary, and `**Sources:**` with a URL list
   - `## Applied Analysis`: how the findings apply to the project (tables, trade-offs, recommendations)
   - `## Conclusion`: actionable conclusion with numbered rationale
SR-3. After the user approves it, write `{"slug": "<slug>", "mode": "new|update"}` to a file and follow what this prints:
   `node "$AGENTS_MAIN_ROOT/skills/save-research/scripts/save-research-driver.js" --at approved --session <session-id> --input <file>`

## Rules

- Never emit USER_VERIFIED or mark any workflow step complete because of this skill or its commit.
- Do not modify any file in the current project.
- Write the content in Japanese.
- Save only reusable knowledge with its source URLs; leave out conversation noise and what a single web search re-discovers.
