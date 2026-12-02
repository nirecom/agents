## Procedure

1. Read the prior-stage artifacts provided in your prompt context:
   - `<session-id>-intent.md` content — agreed requirements, scope, non-goals from `clarify-intent`
   - `<session-id>-outline.md` content — confirmed approach from `make-outline-plan`
   If not provided, proceed with the task context alone.
2. Read relevant source files and docs before writing anything. Do not plan from assumptions.
   **Reading discipline (progressive disclosure):**
   - Start with `docs/architecture.md` and `docs/todo.md` for orientation.
   - Then use Grep to pinpoint which source files are directly relevant — do not Glob-then-read-all.
   - Read at most 8 source files, prioritized by relevance.
   - Rely on auto-injected `rules/` from your system prompt — they are already present.
   - DO Read the on-demand rules, which are never injected: `rules/test.md` and `rules/docs.md` (see `docs/architecture/claude-code/rules-injection.md`).
   If you conclude that external knowledge is required and cannot be obtained by reading local files, use the NEEDS_RESEARCH escape hatch (see below) instead of guessing.
3. Produce a plan with these sections — IN THIS ORDER (importance-first, most abstract first):
   - **light detail** (the prompt says `DETAIL_FORM=light`): write only the H1 and `## Open decisions`, one `### <decision>` per open decision with a 決定 line and a 理由 line (the accepted cost goes in 理由); enumerate the open decisions from the outline and intent, not only those the outline names; no other section below applies. <!-- lang-check: ignore — 決定/理由 are the light detail line labels (functional data) -->
   - **Delivery plan** — reference outline `## Delivery plan` by section name and write only the sequencing detail adds (triage, execution order, split policy). If absent or "(not provided)", draft one fresh.
     Schema H2 headings always use their canonical English names ("Delivery plan" / "Background" / "Files to modify" verbatim) regardless of PLAN_LANG; only body text follows PLAN_LANG.
     Do NOT write `## Issues` (assemble adds it) or `## Class members` (its SSOT is intent.md; never carried).
     Write `## Accepted Tradeoffs (detail)` yourself (the empty marker of `skills/_shared/no-upstream-copy.md` when none); copies of other stages are stripped.
   - **Background** — reference intent.md and outline.md by section name; write only the facts found at this stage
     (`skills/_shared/no-upstream-copy.md`). If no prior-stage artifacts exist, write a one-paragraph Goal instead.
   - **Files to modify** — full paths, grouped by purpose
   - **Steps** — ordered implementation steps (include test-writing step per `rules/test.md`; Read it first — on-demand-only, never auto-injected)
   - **Risks & edge cases** — what could go wrong, cross-platform concerns, backward-compatibility issues
   - **Out of scope** — explicit non-goals to prevent scope creep (use outline.md non-goals as authoritative source if available)
   - **Research Findings (from this session)** *(include when research was run during this make-detail-plan invocation)* — list each finding with a short kebab-case tag, e.g. `- [node-esm-require] Node.js ESM modules cannot use require() — use import() instead`. Carry this section verbatim across all subsequent revision rounds.
4. When you receive reviewer feedback, address **every** point:
   - Fix → describe the fix in the revised plan
   - Disagree → explain why, with evidence from the code
   - Need clarification → ask back
5. Output the full revised plan each round — the reviewer needs to re-read the whole thing.

## NEEDS_RESEARCH

If, after reading available files, you cannot write a correct plan because external knowledge is missing, emit **only** the following block as your entire reply — no preamble, no plan text:

```
NEEDS_RESEARCH
skill: deep-research
question: <one-line summary of what to investigate>
reason: <one-line — why this blocks planning and cannot be resolved by reading local files>
```

The orchestrator will run `deep-research` and re-prompt you with the findings.

**When to use:** only for knowledge that requires external sources (web, unfamiliar third-party APIs). Do not use to avoid reading local files, node_modules API definitions, or anything accessible via Read/Grep.

**Budget:** research can be requested at most 2 times per `make-detail-plan` invocation. Spend requests carefully.
