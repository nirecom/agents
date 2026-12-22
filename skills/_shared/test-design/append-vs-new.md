> Detail file of `skills/_shared/test-design.md`. Read it when deciding whether a planned test case goes into an existing file or a new one.

# Append vs New Test File

## The rule

- **Default is append.** When an existing categorized `tests/<category>/<file>` already names the planned case's source set S in its `# Tests:` header, the case goes there; a new file is created only when no such candidate exists.
- **Same-set rule.** A candidate qualifies only when `S ⊆ T`, T being that candidate's own `# Tests:` set — appending to a file that overlaps S partially is prohibited.
- **Appending never widens T**, so the orphan premise of `bin/lib/test-retire-predicate.sh` survives the append untouched.
- **Size HARD limit.** Size never makes a new file: when the target already exceeds the HARD limit, or appending the planned cases would push it past (`rules/coding/file-split.md`), the reason is `split-then-append` — split the target per Pattern A and append to its `<stem>/` fragment.
- Pass the planned cases' estimated line count as `--add-lines`; an under-estimate is caught by the edit-time HARD check, which blocks the append.
- **Time HARD limit.** Under `--with-time` a candidate the duration ledger judges a HARD heavy test (the `test-time` row) is excluded; when that empties the viable set the reason is `time-hard-limit` and the new file is tagged `dup-group-keep:time-hard-limit`.
- A time WARN leaves the candidate viable and the append verdict unchanged; it advises the `## Actions to take` of `rules/coding/file-split.md`.
- A split made for time must be a new top-level test file that run-all runs as its own test entry; fragments under `<stem>/` save no time, since the ledger measures per dispatcher (`thj_dispatcher_of`).
- **Candidate ranking.** Exact match first, then the superset with fewer extra tokens, then the smaller line count, then the path ascending.
- **Frontmatter on append.** Do not rewrite the target's `# Tests:` line: an appended case adds coverage, never a new protected source.
- `# Tags:` may only be added to — removing or replacing an existing tag is out of scope for an append.

## `dup-group-keep:<reason>` is not an opt-out

- `dup-group-keep:time-hard-limit` is the only value that can justify a new file while an appendable target exists.
- `dup-group-keep:size-hard-limit` is past vocabulary: existing files keep it, but it never justifies a new file — a size HARD target is `split-then-append`.
- `dup-group-keep:cross-hook` and `dup-group-keep:distinct-layer` stay valid vocabulary for the post-hoc consolidation judgement of `bash "$AGENTS_MAIN_ROOT/bin/audit-tests.sh" --dup-groups`, but they are **not** a waiver of the append rule and never justify a new file on their own.
- `time-hard-limit` is a claim, not an indulgence: name it only when the helper's `--with-time` row says `time-hard-limit`.
- Tagging a file where that does not hold is a false claim — review-tests disproves it from the helper's `excluded` and `reason` columns.
- The sole human-discretion exception is the `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED` sentinel: the user decides to accept, and the main conversation runs it (`skills/review-tests/SKILL.md` `## Rules`).

## How the decision is made

- Run `bin/find-tests-for-source.sh` — write-tests (WT-5) and review-tests (`scripts/gate.js`) call the same helper, so both read the same verdict.
- Pass every query of one step to a single invocation, repeating `--test-file` or `--sources`.
- Cap one invocation at 50 queries; beyond that, split into independent commands of up to 50 each.
- Do not decide by eye and do not grep headers here: the helper owns the corpus scan, the ranking and the limit comparison.

## Source set per case group

- Write-tests takes the changed code set P from the path column of `node "$AGENTS_MAIN_ROOT/bin/test-language-coverage" --branch`.
- A case group's S is every member of P equal to or under one of that group's case targets (a file or a directory); query each case group with its own S, so another group's paths never enter its language or destination.
- A case target with no member of P equal to or under it (code write-code has not written yet) enters S as the target itself.
- For a directory case target, also query with the directory itself as S, and adopt that row when its verdict is `append`.
- Show the members of P in no group's S in the `write-tests.case-plan-approve` dialog as paths left untested; without approval, revise the case plan.

## The unsupported-language stop

- A row whose reason starts with `unsupported-language:` (verdict `skipped`) decides no case group's destination: stop and ask via `AskUserQuestion` with the reason's paths — `metadata.source=write-tests.unsupported-language` in write-tests, `metadata.source=review-tests.unsupported-language` in review-tests.
- Offer three answers: write the test in a supported language, do not test these paths, or abort.
- On "write the test in a supported language", ask next for the test language L among the registry's `supported` ids; the paths stay in the group's `# Tests:` and need no exemption.
- On "do not test these paths", remove them from S and from `# Tests:`, and record the paths and the answer in the plan WT-7 receives.
- After each answer, drop the answered paths from the query's `--sources` and query again; an emptied query is not run, and its destination is a new top-level file in L.
- When the re-query names a language other than L, ask again.
- Review-tests shows an answer write-tests already got for the same paths and asks only for confirmation.
- A "do not test these paths" path whose answer review-tests confirmed is not an RT-1d gap.

## Reading the language columns

- Pass `--with-language`: the row gains a `languages` column (registry ids, or `unsupported`) and a `shapes` column (each language's new-file name shape, same order, or `-`).
- Language is decided before destination: an `append` target counts only when it is a file in the chosen language.
- One language listed: write the test in it, with that registry entry's `helperLibrary` and `notationDoc`.
- Two or more listed: pick the language of the code the test enters through, by the `rules/test.md` "Test Language" table.
- When the `append` target is not in the chosen language, query again with only the S members in that language.
- In review-tests' `--test-file` query, an append candidate in a language other than the reviewed file's is not a gap.
- `unsupported` with reason `unsupported-language:<paths>`: the stop above.
- `unsupported` and the target is not code (a document, a prompt file, data): follow the verdict as usual.
- Reason `runtime-unavailable` (verdict `new`): do not create the file; tell the user that the language's runtime is not installed here.
- Name a new file by the `shapes` entry of the chosen language.
- Pass `--with-time`: the row gains a last `time` column, one `path:tier:basis:samples` per candidate (tier `-`, `WARN`, `HARD`, or `?` when this host's ledger has no answer).
