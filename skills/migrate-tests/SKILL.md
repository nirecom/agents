---
name: migrate-tests
description: Write the target repo's .agents.json tests section (layout, harness, case markers) from what its tests/ already holds, and commit it.
user-invocable: true
---

## Inputs

- `ROOT`: the target repo's checkout root, passed by `/migrate`.
  - Run directly, use `git rev-parse --show-toplevel` of the CWD.
- `--no-push`: forwarded to MTS-3.
- `--dry-run`: run MTS-1 and MTS-2, show the section MTS-3 would write, and skip MTS-3.

## Procedure

MTS-1. Run `node "$AGENTS_MAIN_ROOT/skills/migrate-tests/scripts/needs.js" --root "<ROOT>"`.
   On exit 0 report "already valid" and end.
MTS-2. Run `node "$AGENTS_MAIN_ROOT/skills/migrate-tests/scripts/detect.js" --root "<ROOT>"` and read its JSON proposal.
   When any list in `uncoveredByCandidate` is non-empty, before AskUserQuestion:
   - Show the user each candidate's count and paths, so the candidates can be compared.
   - Say each listed path is a test that candidate's section cannot place.
   Confirm through AskUserQuestion (`metadata.source=migrate-tests.proposal-confirm`):
   - `categorization`: one of `candidates` (first one recommended), with `categories` / `supportDirs` from `sections[<choice>]`
   - `testHarness` / `caseMarker`: as proposed
MTS-3. Run `bash "$AGENTS_MAIN_ROOT/skills/migrate-tests/scripts/apply-section.sh" "<ROOT>" '<json>'` (plus `--no-push`).
   `<json>` is `sections[<choice>]` with the confirmed answers applied.
   - Exit 0: report the written section and the commit to the user.
   - Exit 3 (malformed settings file): ask through AskUserQuestion (`metadata.source=migrate-tests.reset-malformed`).
     "Reset, keeping the original as `.agents.json.malformed`": run the reset below, then re-run the same write.
     `node "$AGENTS_MAIN_ROOT/bin/repo-settings" --root "<ROOT>" --reset-malformed`
     "Stop": stop.
   - Any other exit: show the error and stop.

## Rules

- Never write the section without the MTS-2 confirmation.
- Schema and state meanings: `docs/architecture/claude-code/repo-settings-file.md`.
