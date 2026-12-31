# intent.md Schema

Format rules for the file `INTENT_PATH` names.

## Section order

- H1 title
- `**Title:** <human-readable one-line title>`; it becomes the title of the issue a session without one creates.
- `**PM type:** waterfall`; no other type is accepted yet (`agile` is reserved for #2565).
- `## Issues` (mandatory, schema below)
- `## Glossary` (mandatory heading, body may be empty, schema below)
- Background/Motivation
- Scope: each not-do work item on its own line as `- not-do: <item> — <reason>`; an item the user takes back becomes a user instruction and moves to the do items.
- Constraints
- Interview Log (optional)
- `## Class members` (mandatory, schema below)
- `## Accepted Tradeoffs (intent)`: one `### <title>` heading and a 1-paragraph rationale per design decision already settled; later reviews never raise it again.
  - Without any, write the empty marker of `skills/_shared/no-upstream-copy.md`.
  - Write only the tradeoffs the intent stage accepts; never restate the issue body (`skills/_shared/no-upstream-copy.md`).
  - A legacy `## Accepted Tradeoffs` heading is still read as the intent stage.
- `## worktrees` (optional, schema below)

Write the body text in `PLAN_LANG` (`$AGENTS_MAIN_ROOT/.env`); write English when it is unset, `any` or `english`.
Keep the H2 headings of this schema in their canonical English names whatever `PLAN_LANG` is.

## `## Issues` schema (mandatory)

Single SSOT for `closes_issues` (canonical parser: `hooks/lib/parse-closes-issues.js`); write no separate `## closes_issues` section.

- One line per issue of `CLOSES_ISSUES`, in order: `- #<N>: <title>`.
  - Another repository: `- owner/repo#<N>: <title>`, or `- repo#<N>: <title>` when the owner is unknown.
- Take the first title from the `title:` line of `## Issue metadata` in the context file.
- Take the others from `gh issue view <N> --json title --jq .title`, with `--repo <owner/repo>` for another repository.
- A title that cannot be read is written as `(title unavailable)`.
- Without any issue, write the placeholder `(none — pending issue creation or NON_GITHUB)` as the body.

## `## Glossary` schema (mandatory heading)

Immediately after `## Issues`. The intent glossary lists only the terms this session adds, deletes, or redefines.

- Write the heading always; leave the body empty when no term changes — no fixed placeholder such as `(none)`.
- Non-empty body: one table with the header `| Term | Category | Operation | Definition |`, a separator row, then one row per change.
- Operation: `add` (a new term), `delete` (Definition may be empty), `redefine` (a new definition for an existing term in the same category).
- Write a row for every change this session makes to a main glossary entry, `redefine` and `delete` included.
- Write no row for a change a merge brings in from main.
- Rename, a change of case only included: a `delete` row for the old term plus an `add` row for the new one.
- Category move: a `delete` row in the old category plus an `add` row in the new one.
- Never write a `delete` + `add` pair for the same term and category (BLOCK `use-redefine`); use one `redefine` row.
- A legacy 3-column table (`| Term | Category | Definition |`) is still accepted; every row reads as `add`.
- When any row adds or changes Identifier or `Short forms`, make the whole table 6-column, else it is blocked as `fields-unrecorded`.
  - Header: `| Term | Category | Operation | Definition | Identifier | Short forms |`.
  - Write a field cell in the glossary bullet's value form (`rules/docs/glossary.md`).
  - Leave it empty on a `delete` row and on a row that declares no field.
- The `session` category allows `add` only.
- Category values and how to pick one: `rules/docs/glossary.md`.
- Term + Operation must be unique (case-insensitive term) within the table.

## `## Class members` schema (mandatory)

One line per member: `- <name>: <description> — triage: <MUST | OPTIONAL | NA>`.
The triage is one of these exact strings:
- `triage: MUST` — symmetric change required for class consistency; planner MUST cover.
- `triage: OPTIONAL` — related; planner SHOULD address or explicitly defer in `## Confirmed non-goals`.
- `triage: NA` — sibling exists but orthogonal; out of scope for this task.

No candidates detected → `- (none detected)` (no triage field).

## `## worktrees` schema (optional)

Write it only when the driver printed a `WORKTREE` line.
Write two lines per entry: `- repo: <owner/repo>`, then `worktree_path: <absolute path>` indented by 2 spaces.
