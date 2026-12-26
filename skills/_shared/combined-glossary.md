# Combined Glossary

SSOT for how writers and reviewers use the combined glossary: the agreed terms of the project, so every artifact names one concept with one word.

**Source.** The combined glossary is the session worktree's `docs/glossary/*.md` (the worktree of the branch under work) plus the `## Glossary` table of the session intent.md (the intent glossary). In a codex prompt the file part arrives as the delimited combined glossary data, read from the main worktree instead, and the intent glossary sits in the intent context.

**Missing sides.** When one side is missing, use the other; when both are empty, this fragment asks nothing.

**Category.** The category values (user / internal / session) and their meaning are owned by `rules/docs/glossary.md`.

**Deterministic check.** `bin/check-glossary-drift` flags the spelling variants that the matching rules (`docs/architecture/claude-code/glossary-check.md#matching-rules`) count as drift; run it and resolve its findings per `skills/_shared/glossary-drift-check.md`.

**Referencing.** Outline and detail plans reference the intent glossary by term; never copy its table or definitions into the plan.

## Writer directives

- Use every glossary term with its exact spelling, and only in the meaning its definition gives.
- Never substitute a synonym, a rewording, or a spelling variant that the matching rules (`docs/architecture/claude-code/glossary-check.md#matching-rules`) count as drift.
- In markdown prose, wrap every identifier in backticks and spell it exactly as the identifier is written.
- Write an identifier that a glossary entry declares in its Identifier field with exactly that declared spelling.
- Write a short form only where the context points to the term's concept; when it is ambiguous, write the term.
- When the work needs a concept the glossary lacks, name the new term explicitly as a glossary candidate instead of silently coining it.

## Reviewer directives

- Check the artifact against each glossary term's definition, and raise a concern for every synonym, rewording, or spelling variant the matching rules (`docs/architecture/claude-code/glossary-check.md#matching-rules`) count as drift that stands in for a glossary term.
- Tell `identifier context` from `prose context` by that section before raising a spelling-variant concern.
- Treat a fixed schema heading (`## Steps`) as `identifier context`; raise no glossary-drift concern for it.
- Raise no concern for a form the matching rules tolerate: a regular plural, a sentence-initial or heading capital, a spelling declared in the entry's Identifier field, or a spelling those rules do not read because it is used as an identifier; this exempts only the spelling concern, never the LOW concern below for an identifier without backticks.
- A generic use ("step by step") of a word from a term, or of a short form declared in the entry's `Short forms` field, is no rewording of the term; its mere presence raises no concern.
- Never map a Japanese expression to a glossary term.
- In markdown prose, an identifier written without backticks (a term holding `_`, or a command name or value spelled like a term) gets an untagged LOW concern, with no `[glossary-drift ...]` tag; a bare lower-case word written as an identifier is resolved by wrapping it in backticks.
- Raise a misspelled identifier as a glossary-drift concern, backticked or not, including one split at whitespace or hyphens, split into lower-case words, or with a missing or extra character.
- Raise a concern for a glossary term used in a meaning its definition does not cover, and for a new term coined without being named as a glossary candidate.
- Start the text of every such glossary-drift concern with the tag `[glossary-drift term=<term>]`, right after `[SEV]` (anchored form: at the start of the field after `ref|path#anchor|cat|`), never at line start, where the parser drops it.
