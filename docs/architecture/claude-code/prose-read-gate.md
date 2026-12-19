# Prose-read gate

## Why

A test that matches the wording, keywords or line count of a prompt file or doc (`skills/**/SKILL.md`, `agents/*.md`, `rules/**`, `docs/**`) breaks on every harmless rewording and protects no behaviour (#1452).
Deleting such tests once is not enough: a new one can be written at any time, so the gate stops it at the source.
A contract a machine can check (a value or literal a prompt shares with its code) moved to [md-contracts-check.md](md-contracts-check.md).

## What it detects

`bin/check-prose-read.sh` (implementation `bin/check-prose-read/`, shared detector `hooks/lib/test-gates/prose-read.js`) reads a test file and reports:

| Code | Level | Meaning |
|---|---|---|
| `PROSE_TEXT_READ` | HIGH | the test reads a prompt/doc file as text (`grep`, `sed`, `cat`, `readFileSync`, `<` …) |
| `PROSE_LINE_COUNT` | HIGH | the test counts the lines of a prompt/doc file (`wc -l` …) |
| `PROSE_READ_BYPASSED` | WARN | the read is hidden behind a construct the detector cannot follow |
| `PROSE_READ_LANGUAGE_UNJUDGED` | WARN | the test language has no detector; the file names a `*.md` string |

Bash and JavaScript tests are judged; other languages only produce the WARN.
A frontmatter or config value that the harness or code consumes is a known false-positive class; it stays when it is the consuming code's input.

## Where it runs

- Edit time: `hooks/block-case-markers.js` runs the CLI on the written test and blocks on a new HIGH.
- Commit time: the `tests-frontmatter` pre-commit check runs `prose-read-gate`.
- Both compare with `HEAD` by key (tail, code) count, so an existing read that is moved or kept passes and an added one blocks; a moved read is matched through the move-source pool (kind `pr`).
- `bin/check-prose-read.sh --scan` lists every finding under `tests/`.

## Exit

The only exit is the user-approved WORKFLOW_OFF (`/enforce-workflow-off`); see [marker-bypass-contract.md](marker-bypass-contract.md).
Authoring guidance lives in `rules/test.md` "Static Content of Prompts and Docs".
