---
name: review-docs
description: Verify staged doc changes satisfy the size, README section-order and glossary gates; use after /update-docs, before commit.
model: sonnet
---

## Rules

- Review again after every later staged edit; the commit gate re-checks the staged blobs.
- Judge each changed glossary entry's category fit against `rules/docs/glossary.md`.
- Apply `skills/_shared/combined-glossary.md` (reviewer directives) to the changed docs.
- On a size WARN, take `rules/coding/file-split.md` `## Actions to take`.

## Procedure

RD-1. Run `bash "$AGENTS_MAIN_ROOT/bin/review-doc-gates" --all` for an advisory full-tree scan.
RD-2. Run `bash "$AGENTS_MAIN_ROOT/bin/resolve-session-id"` as a standalone command.
   Then run `bash "$AGENTS_MAIN_ROOT/bin/review-doc-gates" --staged --session <its stdout>`.
   Exit 1 means the commit gate will block.
   When `resolve-session-id` exits 2 (no session), omit `--session`.
   On any other non-zero exit, HALT and surface its stderr.
RD-3. Fix each HARD failure per `rules/coding/file-split.md`, `rules/docs/readme.md` or `rules/docs/glossary.md`, then re-run RD-2 until it exits 0.
   With the docs staged, run the `--record` of `skills/_shared/glossary-drift-check.md` with `--step review_docs` and resolve its findings there.

## Completion

Emit only after RD-2 exits 0 and RD-3 leaves no unresolved finding, as a standalone Bash call: `echo "<<WORKFLOW_MARK_STEP_review_docs_complete>>"`.

When no doc change is staged or intended, skip instead: `echo "<<WORKFLOW_REVIEW_DOCS_NOT_NEEDED: reason>>"` (reason mandatory, >=3 non-space chars, no `>`).
