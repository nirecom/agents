# Glossary Drift Matching Rules

What `bin/check-glossary-drift` counts as drift (#2763). The summary and the check itself are in
[glossary-check.md](../glossary-check.md#matching-rules); the code is `bin/lib/glossary-drift/`.
Examples use fictional identifiers (`FOO_BARS_DIR`): code spans are checked too, so a variant of a
real identifier written here would be drift in this file.

## Two contexts

An identifier and an English word follow different spelling rules. An identifier's naming
convention (case, `_` or `-`) belongs to the language it lives in, while a prose term is spelled as
the glossary spells it. Every word is therefore matched in one of two contexts.

**`identifier context`** covers:

- The contents of a markdown code span, matched as a layer of its own (`extractIdentifierText`).
- A chunk without whitespace that holds `_`, `=`, `$`, `{` or `}`, such as `FOO_BAR=1`, `${FOO_DIR}`, or each element of `{A,B}`.
- A spelling declared in a glossary entry's Identifier field, where it appears exactly (same case and separators) with no word character on either side (`declaredRanges` in `context.js`).
- A fixed-format line, such as a `Tags:` line. `FIXED_FORMAT_LINE_RE` in `context.js` is the only list of these.
- Fixed schema headings such as `## Steps`. The matcher keeps no list of them: they spell their words correctly, so the heading tolerance below gives the same result. Reviewers read them as `identifier context`.

**Capital words.** A run of capital words (two or more characters, `[A-Z][A-Z0-9]+`) is matched first
as an identifier. When no identifier term fits, it is matched only against terms spelled in capitals
at the same positions (`RTK`, `WF-CODE`), then judged by the prose rules. It never meets a term
spelled in lower case, so a capital `WORKFLOW` is no variant of the one-word term.

## Identifier context

Each identifier has two keys:

- Raw key: lower case, separators removed.
- Folded key: the raw key with each word singularized.

Against `FOO_BARS_DIR`:

| Window | Result | Why |
|---|---|---|
| `foo_bars_dir`, `FOO-BARS-DIR`, `FOOBARSDIR` | no drift | same raw key, no whitespace: a naming convention |
| `FOO_BAR_DIR` | drift | the folded keys meet but the raw keys differ: a word form |
| `foo bars dir` | drift | split at whitespace |
| `fooBarsDir` | not matched | camelCase and PascalCase may name it in another language |

## Prose context

Tolerated:

- A regular plural of the last word (`glossary drifts`).
- A capital first letter on the first word of a sentence.
- A capital first letter on every word of a heading line or a table header row (`## Glossary Drifts`).

Not read (#3169, #2763): a spelling used as an identifier, in markdown prose and in code comments
alike. Each hit is judged on the unprocessed line, one whitespace-separated run at a time. When every
run is an identifier, there is no drift; when only some are, those count as spelled like the term and
the rest must pass the tolerances above. A run is an identifier in these cases:

- **camelCase** (a lower-case first letter and a later capital, such as `fooBar`), whatever stands next to it.
- **Lower-case kebab-case** (such as `foo-bar`), when each side is a line edge, whitespace, or ASCII or Japanese punctuation. A letter, a Japanese particle or `'s` attached to it keeps it prose.
- **One lower-case word** (such as `foo`) whose term is one word spelled with capitals, when the line shows one of these uses:
  - Quoted: the same quote mark on both sides.
  - A key: `:` right after it, then a closed value (a quoted string, a number, `true` / `false` / `null`, or a bracketed value), with no prose after the value.
  - An option between `|`, outside a table row.
  - Beside a container word: `key`, `field`, `value`, `recipient`, `record`, `enum`, `flag`, `column` or `property`. A container word before it may be joined by the Japanese particle "ni" or "no"; one after it follows a blank.

The container words are a closed list: fix a new false positive with backticks, never by adding a word.
They name the kinds of thing that hold a name or a value, so the list does not grow with the glossary.
That is the difference from the per-term idiom list rejected on 2026-11-01.

Still read: a hyphenated form with a capital (`Foo-Bar`), PascalCase (`FooBar`), `snake_case`, a key
whose value is followed by prose, `|` cells of a table row, and the code-span layer of
`identifier context`.

Still drift:

- Case mid-sentence (`the Glossary drift`), and a table body row's first cell.
- A hyphen for a space or a space for a hyphen, heading lines included, outside the skipped tokens. A hyphen variant is matched on the separator-stripped form, so splitting a one-word term (`Work-Flow`) or joining a multi-word term (`glossarydrift`) counts.
- An identifier term split into English words, written without backticks.

A whitespace break counts only where the term itself has a word break: for a term spelled `foo-bar-baz`, the words foo, bar and baz are a variant, but `set up` is ordinary English, not a variant of `setup`.

**Lowercase acronym in code comment.** In a comment line of a code file, a term spelled wholly in
capitals (`RTK`, `WF-CODE`) and written wholly in lower case with the same separators is not drift:
the lower-case form there is the command or value name. Markdown does not get this rule, because
markdown marks an identifier with backticks: a bare lower-case word there stays prose unless the line
shows it in use as an identifier, as above.

**`Short forms` field.** A glossary entry's `Short forms` field lists shorter spellings of the term,
each a proper subsequence of its words. The matcher does not match them: a short form is neither
drift nor a match. Whether a given use means the term is left to the semantic layer below; the
reason is in the intent's Accepted Tradeoffs (#2763).

## Two layers

The spelling layer (this matcher) treats every spelling whose normalized key equals a term's as that
term, and flags the variants the rules above count as drift. It never decides meaning.

The semantic layer (the LLM reviewers, per `skills/_shared/combined-glossary.md`) decides whether a
word is used in the term's meaning: a generic use of a word from a term or of a declared short form
("step by step") is no rewording, and a short form used where the context is ambiguous is a concern.

## Backticks in markdown prose

Writers put every identifier in markdown prose in backticks, spelled exactly. Only the LLM reviewers
check a missing backtick, as an untagged LOW concern: a correctly spelled identifier outside backticks
changes no meaning, and no deterministic rule can tell a command name from the English word.

## Term set

`identifierSpellings(terms)` in `terms.js` is the one function that picks the spellings matched as
identifiers: the terms holding `_`, and the spellings declared in an entry's Identifier field (or in
a V3 intent glossary row), each reported under its owning term. The gate admits a declared spelling
only when its raw key equals the term's.

The matching fields of an entry are its heading, `Identifier` and `Short forms`; a change to them
concerns the entry's findings and grants, while a Definition or Related change does not (#2962).
`termFieldsOf` (`glossary-check/scope/sources.js`) hashes those fields per norm into the record's `term_fields`.

A declared spelling removes only its exact occurrences. A naming-convention variant (snake case, all
capitals), a separator variant, a lower-case word split, or another word form stays drift. A term
holding `_` keeps the naming-convention tolerance of the identifier context table, because its own
spelling is the identifier and convention belongs to the language; a declared spelling is an alias
beside a prose term, so tolerating convention there would hide real variants.

Plurals are matched by suffix rules in `hooks/lib/glossary-term.js`: `-ies`, `-es` after `s` / `x` / `z` / `ch` / `sh`, `-s`, with `-us` / `-sis` / `-ss` singulars kept whole (`statuses` → `status`, `analyses` → `analysis`) and acronym plurals (`GPUs`) dropping their `s`. `-ves`, `-oes` (`echoes`), irregular plurals (`indices`) and `-us` plurals (`menus`) are not matched: a missed variant costs one review miss, while a looser stem match would flag derived words (`tester`, `gating`).

Terms that share a separator-stripped form (`workflow`, `work flow`) are all candidates. A variant goes to the one whose word breaks admit its whitespace breaks and whose separators differ least from its own, ties broken by sorted order.

## Known false positives

Resolve these through the accept path, or by putting the spelling in backticks:

- A proper noun that capitalizes a term mid-sentence (`AWS Step Functions`), or put it in backticks.
- Ordinary English that spells out an identifier term's words in order, such as the words foo, bars and dir against `FOO_BARS_DIR`.
- A distinct identifier that differs from an identifier term only by a plural word.
- A bare lower-case word used as an identifier in a way the line does not show (`foo is set`).
- A multi-word hit of which a code span covers only a part: its text differs from the unprocessed line, so the identifier judgment is skipped.
- A key whose quoted value holds an unbalanced bracket or an escaped quote, or whose next key is an empty string.

## Known misses

The identifier judgment accepts these real variants, because no line-level rule separates them from identifiers:

- A lower-case hyphen variant set off by punctuation or whitespace, such as `foo-bar` between a Japanese comma and a blank, for the term `foo bar`.
- A quoted lower-case acronym used as a word, such as `The "foo" classifier` for the term `FOO`.
