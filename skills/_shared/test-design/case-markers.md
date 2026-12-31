> Detail file of `skills/_shared/test-design.md`. Read it when writing or editing a test whose `Tests:` header lists 2+ paths.

# Case Markers

Scope: every NEW test entrypoint (`tests/<category>/<file>`) whose `Tests:` header lists two or more paths, in a language whose registry entry names a `caseMarkerReader`.
Hard gate: `bin/check-case-markers.sh`, run by the Edit-time hook `hooks/block-case-markers.js` and by `hooks/pre-commit`.
Why: retire splits such a file per case, and a marker the reader cannot split makes it retire the whole file.
Write markers in every language, although only bash retires per case until #2502.
Design and fail-open behavior: `docs/architecture/claude-code/case-marker-gate.md`.

## Notation per language

- Match the file name to its entry in `hooks/lib/test-language-registry.json`, then Read that entry's `notationDoc` before writing a marker.
  - It owns the marker spelling, the helper-library load line, and the malformed reasons.

## Rules common to every language

- Give every case exactly one target (the file it guards).
- Make each target a repo-relative path of `A-Z a-z 0-9 . _ / -` only, with no leading `/` or `./` and no `..` segment.
- Make each target a path that also appears in the `Tests:` header.
- Write name and target as literal strings; the reader never runs the file.
- Place markers at the top level of the file only; cases never nest or overlap.
- Read a case's range as the lines from its opening marker to its closing line, both included.
- Give each case a name unique within its file.
- Name each case descriptively (`missing-header-blocks`), not by a serial id like `T1`.

## What the hard gate checks

- Blocks: no markers at all (`MISSING_CASE_MARKERS`); a marker the reader rejects (`MALFORMED_CASE_MARKER`, reason in parentheses).
- Warns only: a placement the reader cannot settle (`UNCERTAIN_CASE_MARKER`); a runtime not installed (`CASE_MARKER_RUNTIME_UNAVAILABLE`).
- Not checked: descriptive names and agreement between a target and the `Tests:` header.
- Out of scope: files already in HEAD (in a merge commit, in either parent); a rename counts as a new file.
- `bin/check-test-language-match.sh` blocks a case added to a marker-less file whose header lists 2+ paths or none (`CASE_ADDED_WITHOUT_MARKERS`).
- Migrate existing marker-less files with `/sweep-tests` STE-4 (`--embed-cases`), never by hand in bulk.
