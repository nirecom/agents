# Combined Glossary

SSOT for how writers and reviewers use the agreed terms of the project, so every artifact names one concept with one word.

**Source.** The session worktree's `docs/glossary/*.md` plus the `## Glossary` table of the session intent.md (the intent glossary).

- In a codex prompt, the file part arrives as the delimited combined glossary data, read from the main worktree instead.
  - The intent glossary sits in the intent context.
- When one side is missing, use the other; when both are empty, this fragment asks nothing.

**Category.** `rules/docs/glossary.md` owns the category values (user / internal / session).

**Matching rules.** `docs/architecture/claude-code/glossary-check.md#matching-rules` decides which spelling variants count as drift.

**Deterministic check.** Run `bin/check-glossary-drift` and resolve its findings per `skills/_shared/glossary-drift-check.md`.

**Referencing.** Outline and detail plans reference the intent glossary by term; never copy its table or definitions into the plan.

## Writer directives

- Use every glossary term with its exact spelling, and only in the meaning its definition gives.
- Never substitute a synonym, a rewording, or a spelling variant that the matching rules count as drift.
- In markdown prose, wrap every identifier in backticks and spell it exactly as the identifier is written.
- Write an identifier that a glossary entry declares in its Identifier field with exactly that spelling.
- Write a short form only where the context points to the term's concept; when it is ambiguous, write the term.
- When the work needs a concept the glossary lacks, name the new term as a glossary candidate; never coin it silently.

## Reviewer directives

- Raise a concern for every synonym, rewording, or drifting spelling variant that stands in for a glossary term.
- Raise a concern for a glossary term used in a meaning its definition does not cover.
- Raise a concern for a new term coined without being named as a glossary candidate.
- Tell `identifier context` from `prose context` by the matching rules before raising a spelling-variant concern.
- Treat a fixed schema heading (`## Steps`) as `identifier context`; raise no glossary-drift concern for it.
- Raise no spelling concern for a form the matching rules tolerate:
  - a regular plural;
  - a sentence-initial or heading capital;
  - a spelling declared in the entry's Identifier field;
  - a spelling those rules do not read because it is used as an identifier.
- Raise no concern for the mere presence of a generic use ("step by step") of a term's word, or of one declared in `Short forms`.
- Never map a Japanese expression to a glossary term.
- In markdown prose, give an identifier written without backticks an untagged LOW concern, with no `[glossary-drift ...]` tag.
  - It is a term holding `_`, or a command name or value spelled like a term.
  - Wrapping it in backticks resolves a bare lower-case word written as an identifier.
  - The tolerated forms above do not exempt this concern.
- Raise a misspelled identifier as a glossary-drift concern, backticked or not.
  - Count one split at whitespace or hyphens, split into lower-case words, or with a missing or extra character.
- Start the text of every glossary-drift concern with the tag `[glossary-drift term=<term>]`, right after `[SEV]`.
  - Anchored form: at the start of the field after `ref|path#anchor|cat|`.
  - Never put it at line start; the parser drops it there.
