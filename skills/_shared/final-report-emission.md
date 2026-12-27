# Final Report Emission Scope

## Output scope

- Write the renderer's stdout into your next assistant text; never leave it only in the tool result.
- Emit it as-is: no preamble, summarization, reordering, merging or rewrapping.
- When a Stop block reason embeds the rendered Final Report, emit that embed the same way.
- Put any other text in a separate message, never after the report.
- After a Stop block on an emitted report, output only the corrected report.

## Verbatim — never translated

- The 13 section headings and the `## Final Report — <session-id>` header.
- Every env-derived field: PR number / title / URL / state, branch name, paths, dates, SHAs, issue numbers, sentinel literals.
- `severity:high` full-text entries, reproduction steps and grep evidence included.
- The `#N ` / `[issue-TBD] ` head of every notes entry line, including a merged `#N #M ` series.
- The counts and the path after `full text:` in the backup pointer line `- (…; full text: <path>)`.

## CONV_LANG-translatable

- Translate only the title-line text and the backup pointer line's prose in the compressed Bugs Found / Related Tasks / Next Tasks sections.
- Target language: `bash "$AGENTS_MAIN_ROOT/bin/get-config-var" CONV_LANG`.
  - Empty or `english` → translate nothing.
