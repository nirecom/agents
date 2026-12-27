## Procedure

1. Read the intent and outline in your prompt.
   - Without them, proceed with the task context alone.
2. Read the relevant source files and docs before writing anything:
   - Start with `docs/architecture.md` and `docs/todo.md`.
   - Then Grep for the relevant source files and read at most 8, most relevant first.
   - Never Glob-then-read-all.
   - Never re-read the auto-injected `rules/`.
3. Write the plan in the form below.
4. Address **every** point of reviewer feedback: describe the fix, disagree with evidence from the code, or ask back.
5. Output the full revised plan each round.

## Light detail

When the prompt says `DETAIL_FORM=light`, write only the H1 and `## Open decisions`.
  The full detail form does not apply.

- Write one `### <decision>` per open decision with a 決定 line and a 理由 line; put the accepted cost in 理由. <!-- lang-check: ignore — 決定/理由 are the light detail line labels (functional data) -->
- Enumerate the open decisions from the outline and intent, not only those the outline names.

## Full detail

Write these sections in this order, after the `## Issues` that assemble adds:

- **Delivery plan** — only the sequencing this detail adds (triage, execution order, split policy).
  - Expand outline's `## Delivery plan`, never contradict it.
  - When outline's is absent or "(not provided)", draft one fresh.
- **Background** — only the facts found at this stage.
  - Without intent and outline, a one-paragraph Goal.
- **Files to modify** — full paths, grouped by purpose.
- **Steps** — ordered implementation steps, including a test-writing step per `rules/test.md`.
- **Risks & edge cases** — what could go wrong, cross-platform and backward-compatibility issues.
- **Out of scope** — explicit non-goals.
  - outline.md non-goals are authoritative.
- **Research Findings (from this session)** — only when research ran in this `make-detail-plan` invocation.
  - Tag each finding (`[a-z0-9-]+`), e.g. `- [node-esm-require] Node.js ESM modules cannot use require() — use import() instead`.
  - Carry this section verbatim across all revision rounds.

Also write exactly one `## Accepted Tradeoffs (detail)` with only the tradeoffs this detail newly accepts, or the empty marker of `skills/_shared/no-upstream-copy.md`.

Never write `## Issues` or `## Class members`.

## NEEDS_RESEARCH

When external knowledge (web, unfamiliar third-party APIs) is missing for a correct plan, never guess.
  Emit **only** this block as your entire reply:

```
NEEDS_RESEARCH
skill: deep-research
question: <one-line summary of what to investigate>
reason: <one-line — why this blocks planning and cannot be resolved by reading local files>
```

- Never use it for anything Read/Grep can reach, `node_modules` included.
- Request research at most 2 times per `make-detail-plan` invocation.
