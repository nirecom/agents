---
paths:
  - "docs/glossary.md"
  - "docs/glossary/*.md"
---

# Glossary Entry Criteria

## What's a glossary

The glossary defines terms used across multiple subsystems, so every artifact uses one wording per concept.
Never list a term used in only one subsystem.
Add an entry only by glossary promotion of an intent glossary row of the same category.

## Category

`user`: a keyword the user sees — a skill name, a `.env` key, a workflow step.
`internal`: a key design concept the user never sees.
`session`: unifies wording within one session only; never promoted.

## Files

The category decides the file: `user` goes to `docs/glossary/user.md`, `internal` to `docs/glossary/internal.md`.
Treat a file as a glossary file exactly when it sits directly under `docs/glossary/`; put no other file there.
Keep `docs/glossary.md` outside that directory as a short index that links both files; put no entries in it.
When a category file exceeds the docs HARD of [../coding/file-split.md](../coding/file-split.md#size-limits), split it by alphabetical range into `docs/glossary/<category>-<from>-<to>.md`.
Write `<from>` and `<to>` as single lowercase letters; both ends are inclusive.
Make the ranges of one category non-overlapping and together cover a to z.
After a split, delete the unsplit category file.
Place a term in the file whose range holds the first letter of the lowercased term.
Place a term whose first character is not a to z in the file whose range starts at a.

## Entry form

Write each entry as a `### <term>` heading, one `- **Definition**:` line, and one `- **Related**:` line.
Never put `$`, a backtick, `"`, `\`, `(`, `)`, `<`, `>`, `;`, `|`, `&`, `=`, or a control character in a term: the term is embedded in shell-copyable sentinel commands.
Keep the definition to 1-2 lines; state what the term is and where the reader meets it.
Expand an abbreviation inside the definition; write no Full name or Level line.
Never state file placement or storage paths in the definition.
Give Related exactly one Markdown link, to the document that owns the term; never link an issue URL.
Optionally add one `- **Identifier**:` line and one `- **Short forms**:` line, in that order between Definition and Related.
Write each value as backticked spellings joined by `, `, such as `` `allow-deny-hook` ``.
Declare in Identifier only identifier spellings of the term itself, matching the term once case and the `-`, `_`, and space separators are dropped.
Add the Identifier line only after its false positive actually occurs.
Declare in `Short forms` only a proper subsequence of the term's words; never the term itself, a synonym, or a term or short form of another entry.
Register a generic word as a multi-word term, and declare the short spelling you want to write in `Short forms`.
Write a one-word term's definition so it does not claim the word's generic use.
Two layers judge drift: the spelling layer treats a spelling with the term's normalized key as the term, and a reviewer judges whether a use is generic (`skills/_shared/combined-glossary.md`); matching rules: `docs/architecture/claude-code/glossary-check/matching-rules.md`.
Sort all entries alphabetically, case-insensitive (lowercased, code-unit order).
Put no section headings in a glossary file other than the H1.

## Enforcement

The glossary gate (`bin/review-doc-glossary`) enforces the entry form, the order, and the file ranges.
The review_docs step checks that each added or moved term carries the right category.
The glossary provenance check (`bin/check-glossary-provenance`) runs before the glossary promotion write and at commit, pinned to the CONFIRM_INTENT-approved intent glossary.
When `PLAN_LANG` and the visibility-routed docs language differ, glossary promotion writes translated Definitions and the provenance check skips the definition comparison; `glossary-check.md` owns the condition.
Each stage completes only with a deterministic drift-check record (`bin/check-glossary-drift --record`) bound to its input fingerprint; the commit gate re-verifies it against that commit's staged files.
Under WORKFLOW_OFF the git pre-commit hook calls no glossary gate, so neither provenance nor entry form is checked.
Contracts, records, and the `WORKFLOW_GLOSSARY_ACCEPTED` grant: `docs/architecture/claude-code/glossary-check.md`.
