---
name: sweep-tests
description: Removes stale and orphaned test files (deletes by default; --dry-run previews).
user-invocable: true
model: sonnet
---

Retires test files whose `# Tests:` targets are gone.

## Procedure

STE-1. Run `bash "$AGENTS_MAIN_ROOT/bin/audit-tests.sh" [--dry-run] [--apply] [--stale-months N] [--offline] [--format text|json] [--fix-headers]` — issue-specific scope.
STE-2. Run `bash "$AGENTS_MAIN_ROOT/bin/audit-tests-common.sh"` with the same flags (`--apply` and `--offline` included) — scope:common.
STE-3. Run `bash "$AGENTS_MAIN_ROOT/bin/audit-tests.sh" --dup-groups` with no other flag — `# Tests:` duplicate groups.

## Case-marker embedding (on request only)

STE-4. Only when case-marker embedding is requested:
- Run `bash "$AGENTS_MAIN_ROOT/bin/audit-tests.sh" --embed-cases [--band-size N | --only-file <relpath>] [--order frequency|priority] [--dry-run]`.
- Dispatch one subagent per `ITEM` row of the `<<<EMBED-GATE-STE4` block.
  - Each prompt carries the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section.
  - It reads its `rules_doc` (and `failure.txt` on a retry) and writes only its `output` directory and `report.txt`.
- Run `bash "$AGENTS_MAIN_ROOT/bin/audit-tests.sh" --embed-apply <EMBED_WORKDIR>`.
- On a `<<<EMBED-RETRY-STE4` block, dispatch once more for those rows only, then rerun `--embed-apply` on the same workdir.
- Copy `CAPPED`, `TOOL_FAILED`, `CODEX_UNAVAILABLE`, `MERGED_TARGET` and `EXEMPT` lines into the PR body's verification report.

Embed protocol: `docs/architecture/claude-code/sweep-tests-embed-cases.md`.

## Rules

- Print every STE-1..STE-4 output verbatim; never summarize or filter one.
- `--dup-groups`, `--heavy` and `--embed-cases` cover the whole corpus from either entrypoint, so call one.

### Reading the report

- A file without markers is a candidate once every `# Tests:` path is gone.
- In a file with markers, each case whose target is gone is a candidate (`partial-orphan`); all cases gone makes the whole file an orphan.
- A dispatcher and its sibling `tests/<stem>/` folder retire as one unit.
- Issue state never selects a candidate; it gates deletion only.
- `SKIP_DELETE_ISSUE_ACTIVE`, `SKIP_DELETE_METADATA_UNAVAILABLE`, `SKIP_DELETE_AMBIGUOUS_REF`, `SKIP_DELETE_READER_UNAVAILABLE`: deletion is held; the file stays on disk.
- 0 `CANDIDATE:`/`ORPHAN:` lines with `MALFORMED_HEADER:`/`NO_TESTS_HEADER:` lines present: nothing is orphaned, but header repair still remains.
- `--dup-groups` lists missing, duplicated, late, and format-invalid headers as `skip` rows, never in a group.
- Decode `key` and `files` per the `bin/lib/test-dup-group.sh` header.
- Split a heavy test file per `skills/_shared/test-design/append-vs-new.md`.

### Flags

- `--dry-run` suppresses every write, header rewrites included.
- `--apply` is the default, except that `--fix-headers` only reports (`FIX_A:`/`FIX_B:`) without it.
  - With it, `# Tests:` headers are rewritten in place, except multi-paren tokens (`SKIP_APPLY_MULTI_PAREN`).
- `--offline` skips GitHub API calls; candidates are still reported, and deletion of issue-referencing files is held.
- `--stale-months N` (default 3) moves the delete-time staleness boundary only.
- `--heavy` lists every test file's heavy test tier from this host's duration ledger (HARD, then WARN, median descending).
- `--dup-groups` and `--heavy` are read-only; explicit `--apply`, `--fix-headers`, or `--format json` with either exits 2.
