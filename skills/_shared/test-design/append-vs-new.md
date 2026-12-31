> Detail file of `skills/_shared/test-design.md`. Read it when deciding whether a planned test case goes into an existing file or a new one.

# Append vs New Test File

## How the decision is made

- Never decide by eye or grep headers; write a scratchpad JSON file and run the first call:
  - File: `{"caller": "write-tests|review-tests", "add_lines": <estimated lines>, "groups": [[<source>, …], …]}`.
  - `node "$AGENTS_MAIN_ROOT/bin/procedure-steps" append-vs-new --at start --session "$CLAUDE_CODE_SESSION_ID" --input <file>`
- Follow each printed `NEXT_HINT` until it says the procedure ends.
- When a caller runs `bin/find-tests-for-source.sh` itself:
  - Pass every query of one step to a single invocation, repeating `--test-file` or `--sources`.
  - Cap one invocation at 50 queries; split more into independent commands.

## The rule

- **Default is append.** Create a new file only when no categorized `tests/<category>/<file>` names the case's source set S in its `# Tests:` header.
- **Same-set rule.** A candidate qualifies only when `S ⊆ T`, T being its `# Tests:` set.
  - Never append to a file that overlaps S partially.
- **Size HARD limit.** Size never makes a new file; it gives `split-then-append`.
- **Time HARD limit.** A new file comes from the reason `time-hard-limit` only.
- A time WARN leaves the verdict unchanged.
  - Follow `## Actions to take` of `rules/coding/file-split.md`.
- Make a split for time a new top-level test file; fragments under `<stem>/` save no time.

## `dup-group-keep:<reason>` is not an opt-out

- Only `dup-group-keep:time-hard-limit` justifies a new file while an appendable target exists, and only when the printed row says `time-hard-limit`.
- `cross-hook` and `distinct-layer` serve only the later consolidation judgement of `bash "$AGENTS_MAIN_ROOT/bin/audit-tests.sh" --dup-groups`.
- `size-hard-limit` stays on existing files only.
- Review-tests disproves a false tag from the `excluded` and `reason` columns.
- The only exception is the user's: the `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED` sentinel (`skills/review-tests/SKILL.md` `## Rules`).

## Source set per case group

- Write-tests takes the changed code set P from the path column of `node "$AGENTS_MAIN_ROOT/bin/test-language-coverage" --branch`.
- A case group's S is every member of P equal to or under one of its case targets (a file or a directory).
- Give each case group its own S in `groups`.
- A case target with no such member of P (code not written yet) enters S itself.
- For a directory case target, also query with the directory itself as S, and adopt that row when its verdict is `append`.
- Show the members of P in no group's S in the `write-tests.case-plan-approve` dialog as paths left untested.
  - Without approval, revise the case plan.

## The unsupported-language stop

- A row whose reason starts with `unsupported-language:` stops the procedure with a question: `write-tests.unsupported-language` or `review-tests.unsupported-language`.
- Ask it as printed; decide no destination before the answer.
- Ask again when a later question names a language other than the answered one.
- A "do not test these paths" path whose answer review-tests confirmed is not an RT-1d gap.

## Reading the language columns

- Take `helperLibrary` and `notationDoc` from the chosen language's registry entry.
- In review-tests' `--test-file` query, an append candidate in a language other than the reviewed file's is not a gap.
- `unsupported` and the target is not code (a document, a prompt file, data): follow the verdict as usual.
- Reason `runtime-unavailable` (verdict `new`): create no file.
- The last column `time` holds one `path:tier:basis:samples` per candidate.
  - Tier is `-`, `WARN`, `HARD`, or `?` when this host's ledger has no answer.
