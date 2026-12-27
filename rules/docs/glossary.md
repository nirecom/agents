---
paths:
  - "docs/glossary.md"
  - "docs/glossary/*.md"
---

# Glossary Entry Criteria

## What's a glossary

List only terms used across multiple subsystems.
Add an entry only by glossary promotion of an intent glossary row of the same category.

## Category

`user`: a keyword the user sees — a skill name, a `.env` key, a workflow step.
`internal`: a key design concept the user never sees.
`session`: unifies wording within one session only; never promoted.

## Files

Put `user` terms in `docs/glossary/user.md` and `internal` terms in `docs/glossary/internal.md`; put no other file there.
Keep `docs/glossary.md` a short index that links both files, with no entries.
When a category file exceeds the docs HARD of [../coding/file-split.md](../coding/file-split.md#size-limits), split it into `docs/glossary/<category>-<from>-<to>.md` and delete the original.
Write `<from>` and `<to>` as single lowercase letters, both inclusive.
Make the ranges cover a to z without overlap.
Place a term by its lowercased first character; one outside a to z goes to the range starting at a.

## Entry form

Write each entry as a `### <term>` heading, one `- **Definition**:` line, and one `- **Related**:` line.
Optionally add `- **Identifier**:`, then `- **Short forms**:`, between Definition and Related, as backticked spellings joined by `, `.
Never put `$`, a backtick, `"`, `\`, `(`, `)`, `<`, `>`, `;`, `|`, `&`, `=`, or a control character in a term.
Definition: state in 1-2 lines what the term is and where the reader meets it, with abbreviations expanded and no file placement or storage paths.
Definition of a one-word term: do not claim the word's generic use.
Related: exactly one Markdown link, to the document that owns the term; never an issue URL.
Identifier: only spellings that match the term once case and `-`, `_`, and space are dropped; add it only after its false positive occurs.
Short forms: only a proper subsequence of the term's words, never a synonym or a term or short form of another entry.
Register a generic word as a multi-word term, and declare the short spelling in `Short forms`.
Sort entries by lowercased term in code-unit order.
Add no heading other than the H1 and the `### <term>` entries.

## Enforcement

Gates, records, and the `WORKFLOW_GLOSSARY_ACCEPTED` grant: `docs/architecture/claude-code/glossary-check.md`.
