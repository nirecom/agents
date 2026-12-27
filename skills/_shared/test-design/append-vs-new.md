> Detail file of `skills/_shared/test-design.md`. Read it when deciding whether a planned test case goes into an existing file or a new one.

# Append vs New Test File

## The rule

- **Default is append.** Create a new file only when no categorized `tests/<category>/<file>` names the case's source set S in its `# Tests:` header.
- **Same-set rule.** A candidate qualifies only when `S ⊆ T`, T being its `# Tests:` set.
  - Never append to a file that overlaps S partially.
- **Size HARD limit.** Size never makes a new file: a target past the HARD limit, or pushed past it by the append, gives `split-then-append`.
- On `split-then-append`, split the target per Pattern A of `rules/coding/file-split.md` and append to its `<stem>/` fragment.
- **Time HARD limit.** When `--with-time` excludes every candidate as HARD heavy, the reason is `time-hard-limit`: create a new file tagged `dup-group-keep:time-hard-limit`.
- A time WARN leaves the verdict unchanged.
  - Follow `## Actions to take` of `rules/coding/file-split.md`.
- Make a split for time a new top-level test file; fragments under `<stem>/` save no time.
- On append, leave the target's `# Tests:` line unchanged, and only add to `# Tags:`, never remove or replace.

## `dup-group-keep:<reason>` is not an opt-out

- Only `dup-group-keep:time-hard-limit` justifies a new file while an appendable target exists, and only when the helper's `--with-time` row says `time-hard-limit`.
- `cross-hook` and `distinct-layer` serve only the later consolidation judgement of `bash "$AGENTS_MAIN_ROOT/bin/audit-tests.sh" --dup-groups`.
- `size-hard-limit` stays on existing files only.
- Review-tests disproves a false tag from the helper's `excluded` and `reason` columns.
- The only exception is the user's: the `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED` sentinel (`skills/review-tests/SKILL.md` `## Rules`).

## How the decision is made

- Run `bin/find-tests-for-source.sh` with `--with-language` and `--with-time`; never decide by eye or grep headers.
- Pass the planned cases' estimated line count as `--add-lines`.
- Pass every query of one step to a single invocation, repeating `--test-file` or `--sources`.
- Cap one invocation at 50 queries; split more into independent commands.

## Source set per case group

- Write-tests takes the changed code set P from the path column of `node "$AGENTS_MAIN_ROOT/bin/test-language-coverage" --branch`.
- A case group's S is every member of P equal to or under one of its case targets (a file or a directory).
- Query each case group with its own S.
- A case target with no such member of P (code not written yet) enters S itself.
- For a directory case target, also query with the directory itself as S, and adopt that row when its verdict is `append`.
- Show the members of P in no group's S in the `write-tests.case-plan-approve` dialog as paths left untested.
  - Without approval, revise the case plan.

## The unsupported-language stop

- On a row whose reason starts with `unsupported-language:` (verdict `skipped`), stop and ask about the reason's paths.
- Ask via `AskUserQuestion`: `metadata.source=write-tests.unsupported-language` in write-tests, `metadata.source=review-tests.unsupported-language` in review-tests.
- Offer three answers: write the test in a supported language, do not test these paths, or abort.
- On "write the test in a supported language", ask next for the test language L among the registry's `supported` ids.
  - Keep the paths in the group's `# Tests:`.
- On "do not test these paths", remove them from S and from `# Tests:`, and record the paths and the answer in the plan WT-7 receives.
- After each answer, drop the answered paths from `--sources` and query again.
  - Ask again when the re-query names a language other than L.
- Do not run an emptied query; its destination is a new top-level file in L.
- Review-tests shows an answer write-tests already got for the same paths and asks only for confirmation.
- A "do not test these paths" path whose answer review-tests confirmed is not an RT-1d gap.

## Reading the language columns

- `languages` lists registry ids or `unsupported`.
- `shapes` lists each language's new-file name shape in the same order, or `-`.
- Choose the language before the destination: an `append` target counts only when it is a file in the chosen language.
- One language listed: write the test in it, with that registry entry's `helperLibrary` and `notationDoc`.
- Two or more listed: pick the language of the code the test enters through, by the `rules/test.md` "Test Language" table.
- When the `append` target is not in the chosen language, query again with only the S members in that language.
- In review-tests' `--test-file` query, an append candidate in a language other than the reviewed file's is not a gap.
- `unsupported` with reason `unsupported-language:<paths>`: the stop above.
- `unsupported` and the target is not code (a document, a prompt file, data): follow the verdict as usual.
- Reason `runtime-unavailable` (verdict `new`): do not create the file.
  - Tell the user that the language's runtime is not installed here.
- Name a new file by the `shapes` entry of the chosen language.
- The last column `time` holds one `path:tier:basis:samples` per candidate.
  - Tier is `-`, `WARN`, `HARD`, or `?` when this host's ledger has no answer.
