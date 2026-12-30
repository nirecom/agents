# Glossary Check — Provenance Record and Promotion

What the glossary provenance check records, and how a term reaches the main glossary. Split out of
[glossary-check.md](../glossary-check.md#glossary-provenance-check), which holds the check itself.

## `glossary_provenance` record

Written on `review_docs` (origin `check-glossary-provenance`):

```json
{ "v": 1, "fingerprint": "<sha256>",
  "inputs": { "ops": "…", "intent_rows": "<approval sha or null>", "rules": "…" },
  "session_source": "explicit",
  "blocked": [ { "term": "…", "norm": "…", "operation": "redefine", "category": "user", "reason": "…", "definition": "…", "fields_changed": false } ],
  "unmatched": [ "…the same entries as blocked…" ] }
```

Both lists hold every operation the intent does not cover, and each record replaces the last one whole.
`fields_changed`: the operation changes the `Identifier` / `Short forms` fields.

`provenanceFingerprint` binds `ops` (`opsFingerprint`), the approval sha (null for cases B / A / P / C)
and `rulesVersion`; `inputs.definition_match` is `"skip"` only when the definition is not compared, and absent otherwise.
`session_source` is `explicit` or `env`.

## Promotion

`bin/glossary-promote` writes only what the approved intent glossary says. Before the write, layer 0
pins the approved intent (A / P / C), layer 1 is `checkIntentRows`, and layer 2 is `computeOperations` +
`matchOperations`; one stopped row stops them all.

- An add whose term is already registered is skipped, not compared, and exits 0, because a normal re-run
  looks the same. stderr names it and points to `check-glossary-provenance`, which does compare it.
- `--related "<term>=<link>"` (#2962) gives each add its Related, exactly one Markdown link on one line; a redefine keeps its own.
- `--translated-definitions "<file>"` (#2969), a JSON object (term → translated Definition), replaces the
  written Definitions, and layer 2 then skips the definition comparison. A file it cannot use, or a
  call when `definitionTranslation` answers no translation, is a usage error (exit 2).
