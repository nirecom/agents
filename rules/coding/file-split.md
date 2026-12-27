---
paths:
  - "**/*.js"
  - "**/*.ts"
  - "**/*.py"
  - "**/*.sh"
  - "rules/**/*.md"
  - "skills/**/SKILL.md"
  - "agents/**/*.md"
  - "docs/**/*.md"
  - "README.md"
---

# File Split Rule

## Size limits

Change numbers only in `hooks/lib/size-limits.js`, then regenerate this table with `bin/print-size-limits --markdown-table`; never edit its rows.
Over HARD, only an edit that shrinks the file passes.
Over WARN, follow `## Actions to take`.

<!-- BEGIN GENERATED: size-limits -->
| Kind | Applies to | Unit | WARN (over) | HARD (over) |
|---|---|---|---|---|
| code | Code files (`CODE_FILE_EXTENSIONS`, default `js;sh;py`) | lines | 300 | 500 |
| prompt | `skills/**/SKILL.md`, `rules/**/*.md`, `agents/**/*.md`, `skills/_shared/**/*.md` | lines | 100 | 200 |
| docs | Other `.md` files (`docs/**/*.md`, `README.md`) | lines | 300 | 500 |
| history | `history.md`, `CHANGELOG.md` — rotation threshold, used by `bin/doc-rotate.py` | lines | 500 | 800 |
| intent | Plan artifact `<sid>-intent.md` | lines | 100 | 200 |
| outline | Plan artifact `<sid>-outline.md` | lines | 100 | 200 |
| detail | Plan artifact `<sid>-detail.md` | lines | 300 | 500 |
| progress | The `## Current state` section of `<sid>-session-progress.md` | chars | 400 | 600 |
| test-time | Median wall time of one top-level test file in the duration ledger — budget, judged by `bin/lib/test-heavy-judge.sh` | seconds | 60 | 150 |
<!-- END GENERATED: size-limits -->

## Actions to take

- Over WARN on `code`, `prompt`, or `docs`: split the file by its Pattern in the same PR, or write the reason in the PR body.
- Over WARN on `test-time`: split or lighten the test file in the same PR, or write the reason in the PR body.
- Plan artifact rows: Pattern D.
- `progress`: Pattern E.
- `history`: rotate.

## Pattern A — Code files

- Keep `<name>.<ext>` as dispatch + re-export only.
- Entrypoint-private modules: sibling `<name>/`.
- Shared across entrypoints: adjacent `lib/`.

## Pattern B — Prompt files (SKILL.md, rules/*.md, agents/*.md, skills/_shared/*.md)

- Never reduce `SKILL.md` to dispatch-only.
- Skill-private procedures (3+ steps): `skills/<name>/scripts/<verb>.sh`.
- Shared across skills or tools: `bin/<tool>`.
- Other prompt files over HARD: split into a sibling `<name>/` directory.

## Pattern C — Documentation files (`docs/**/*.md`, `README.md`)

- Over the limit: trim, or split the topic into a `docs/<topic>/` sibling and leave a summary + pointer.
- Never split on size: `history.md`, `CHANGELOG.md`, and any `_archive`/`_archived` path.
- README.md also obeys the section order in `rules/docs/readme.md`.

## Pattern D — Plan artifacts (`<sid>-intent.md`, `<sid>-outline.md`, `<sid>-detail.md`)

- Over WARN: compress — drop restatement, keep decisions and their reasons.
- Over HARD: return the plan to its planner for a compressed revision; never split a plan file.

## Pattern E — Session progress (`## Current state` of `<sid>-session-progress.md`)

- Over the limit: rewrite `Current state` as a few lines of now and next.
  - Move durable facts to their own sections.
