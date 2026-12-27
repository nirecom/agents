# md-contracts check

## Why

Some prompt and doc files carry a value that code owns: a vocabulary, a schema version, a sentinel name, a CLI flag, a hook's row in a table.
When the code changes and the copy does not, a model follows a stale instruction.
The tests that once guarded these copies read the prose and broke on every rewording, so #1452 deleted them ([prose-read-gate.md](prose-read-gate.md)).
`bin/check-md-contracts.sh` keeps the machine-checkable part: it reads the expected value from the code that owns it and compares the copy, and it matches no wording.

## What it checks

Each check id prints as the first field of a violation line (`<check>: <file>: <message>`).

| Group | Checks | Owner of the expected value |
|---|---|---|
| Marker table | `marker-table` | `settings.json` hook registrations and the `isWorkflowOff` / `isWorktreeOff` calls in a hook's own files, against the Honoring-hooks table of [marker-bypass-contract.md](marker-bypass-contract.md) |
| Values | `off-clearance`, `glossary-categories`, `glossary-paths`, `same-fix`, `survey-schema`, `contract-b-journal`, `review-severities`, `audit-triggers`, `signal-ids`, `finalize-schema-version`, `fail-open-declarers`, `codegraph-tools`, `plan-headings`, `alert-eligible-phase` | the JS constant or shell case each check loads (`bin/check-md-contracts/values.js`) |
| Literals | `required-literals` | the rows of `bin/check-md-contracts/required-literals.json`: a literal a prompt must (or must not) hold, with the source file that still spells it |
| References | `referenced-paths`, `tool-flags`, `sentinels` | the tree itself: every `$AGENTS_MAIN_ROOT/<path>` a prompt names exists, every flag it passes to a bin tool is known to that tool's files, every `<<WORKFLOW_...>>` it shows is accepted by `hooks/lib/sentinel-patterns.js` or spelled by hook or bin code |
| Frontmatter | `skill-frontmatter`, `agent-tools`, `user-invocable` | a skill's directory name; the tool contracts of the agents and the human-started skills named in `bin/check-md-contracts/frontmatter.js` |
| Worker contracts | `commit-push-outcomes`, `worktree-worker-status`, `close-worker-status`, `worker-payload` | the worker modules under `bin/worker-dispatch/` and the `payloadSpec` of `hooks/lib/worker-dispatch-registry.js` |
| Token vocabularies | `supervisor-status`, `pr-state-values`, `migrate-ids-values`, `release-wait-reasons`, `abort-reasons`, `confirm-gates`, `skip-condition-keys`, `finalize-actions`, `dispatch-line-not-copied` | the script or module that prints each value (`bin/check-md-contracts/vocab.js`); for the dispatch line, `rules/shell-commands.md` |
| Procedures | `upstream-pause`, `upstream-causes`, `raw-file-names`, `notes-promotion`, `sweep-hub`, `scanner-input-contract`, `verdict-tokens`, `review-tests-exits` | the parser or producer of each name, grammar or set (`bin/check-md-contracts/procedures.js`) |
| Names in prompts | `step-names`, `step-refs`, `pm-timings`, `gate-actions`, `dispatch-exempt-tools`, `plan-steps`, `jev-points` | every `--advance --step` name is in `stepNames()` of `hooks/workflow-state/step-table.js`; every `<file> <PREFIX>-<N>` reference is defined in that file; every `--timing` is in `TIMINGS` of `hooks/lib/pm-instructions/sections.js`; the gate verdicts of `skills/_shared/confirm-plan.md` and the glossary equal the `HINTS` of `gate-mode.js`; the exempt tools of `rules/shell-commands.md` equal `WRITE_CAPABLE_TOOLS` of the dispatch hook; every `plan-artifact-path --step` is a key of `PLAN_STEP_TABLE`; the (point, stage) pairs prompts pass to `jev-two-stage-judge.md` equal those of `hooks/lib/jev/registry.js` (`bin/check-md-contracts/refs.js`) |

`bin/check-askuser-dialog-ids`, not this check, covers each dialog ID (`metadata.source=<id>`).

A hook's own files are its entry, `hooks/<name>/` and `hooks/lib/<name>/`; a call through a shared library is not the hook's own decision, so it does not demand a row.
A sentinel that only appears in a transcript and no code reads is declared in `textSentinels` of the JSON table with its reason.
The code that may spell a sentinel is the hook and bin code files only; this checker's own files and data files (a JSON table, a token list) do not count.
A flag is known to a tool only where a parser reads it — a quoted `"--x"` or bare `"x"`, a shell case arm `--x)`, a parseArgs option, or a property read `args.x`; a comment or a variable name does not count.
A JSON table row with an unknown key, or one that checks nothing (neither `has` nor `lacks`), is an input error (exit 2), never a clean pass.

## Where it runs

- Commit time: a `GATE_ROWS` row of `hooks/pre-commit.d/registry.js` (snapshot read, `--staged`); a merge-narrowed commit reports only the violations of its staged files.
- CI: `.github/workflows/migration-blocks-audit.yml`.
- By hand: `bash bin/check-md-contracts.sh` (this checkout), `--root <dir>` (a fixture tree), `--only <check>`.

## Adding a contract

Put a value check in `values.js`, `workers.js`, `vocab.js`, `procedures.js` or `refs.js` when code owns the value; put a fixed literal in `required-literals.json`, naming its source file.
Never add a row that only pins wording; a rewording that keeps the contract must pass.
