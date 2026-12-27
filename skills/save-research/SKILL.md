---
name: save-research
description: Save useful research findings to my-specs-repo research-results for future reference.
model: sonnet
argument-hint: "<topic-slug>"
context: fork
---

`<RESULTS>` = `../my-specs-repo/projects/engineering/research-results`.

## Procedure

SR-1. Pick the findings worth preserving from the current conversation.
   If there is no research yet, tell the user and stop.
SR-2. Use the argument as the kebab-case `<slug>`.
   Without one, derive it from the topic.
SR-3. Look in `<RESULTS>/` for a file on the same topic.
   If one exists, propose updating it instead of creating a new one.
SR-4. Draft the document in chat, in this order:
   - `# <Title>`
   - `Date: <YYYY-MM-DD>`
   - `Motivation: <the question or decision the research informed>`
   - `## Background`: context that motivated the investigation
   - `## Key Findings`: per finding, `### <N>. <Finding>`, a summary, and `**Sources:**` with a URL list
   - `## Applied Analysis`: how the findings apply to the project (tables, trade-offs, recommendations)
   - `## Conclusion`: actionable conclusion with numbered rationale
SR-5. Wait for user approval.
SR-6. Write `<RESULTS>/<slug>.md`.
SR-7. Commit that file with `git -C ../my-specs-repo add` and `git -C ../my-specs-repo commit`.
SR-8. State which workflow step to resume (e.g. "save-research complete. Resuming the research workflow step.").

## Rules

- Never emit USER_VERIFIED or mark any workflow step complete because of this skill or its commit.
- Do not modify any file in the current project.
- Always include source URLs; findings without URLs are not worth saving.
- Write the content in Japanese.
- Follow the format of the existing files in `<RESULTS>/`.
- Save only reusable knowledge; strip conversation-specific noise.
- Do not save findings that a single web search re-discovers.
