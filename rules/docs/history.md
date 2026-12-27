---
paths:
  - "docs/history.md"
  - "docs/history/**/*.md"
---

## history.md Rules

- Record completed work with **why** (background, incidents, migration rationale), not just what.
- Keep one ascending stream of `###` entries, incidents included.
  - No tables, no `##` sections, no insertion in the middle.
- Append with `doc-append`.
- Never Edit.
- Under `ENFORCE_WORKTREE=on`, write bullets to `WORKTREE_NOTES.md` `## History Notes` instead.
  - `/worktree-end` WE-17 appends them.
- Date every entry.
- Write commit hashes as 7 characters without links.
- `--test-gap` (BUGFIX): name in one short line the missing test that would have caught the regression.
- For anything not in `history.md`, look it up in `history/index.md`, then read the archive file it lists.

## Append-Only Tools

- `doc-append [path] --category CATEGORY ...`: `path` defaults to `docs/history.md`.
  - Omit `--commits` for `CHANGELOG.md`. Categories and fields: `--help`.
- `doc-append ... --allow-backdate`: only to backfill work that was never logged.
  - Then run `uv run bin/sort-history.py <path>`.
- `uv run bin/doc-rotate.py <path> --rebuild-index`: rebuild `history/index.md` without rotating.
- `uv run bin/convert-history-table.py <path>`: convert a legacy table-format file.

`doc-append` rotates at the `history` row of [../coding/file-split.md](../coding/file-split.md#size-limits).
