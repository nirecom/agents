# Glossary Check

Three checks keep the project's wording on the glossary (#2529). Entry criteria and file placement
are owned by [rules/docs/glossary.md](../../../rules/docs/glossary.md); how writers and reviewers use the
combined glossary is owned by [combined-glossary.md](../../../skills/_shared/combined-glossary.md).

| Check | Question | Owner |
|---|---|---|
| glossary provenance check | did every glossary add / delete / redefine come from the approved intent glossary? | `bin/check-glossary-provenance`, `bin/lib/glossary-provenance.js` |
| deterministic drift | does a step's artifact spell a glossary term with a variant the [matching rules](#matching-rules) count as drift? | `bin/check-glossary-drift`, `bin/lib/glossary-drift.js` |
| tagged concern | did a reviewer raise a glossary-drift concern that is still open? | `bin/lib/concern-ledger/drift-tag.sh` |

No sentinel lifts a check (#3314). A stop is cleared by fixing the text, or by changing the approved intent glossary.

## Re-approval of the intent glossary

The approved intent glossary is the one place that records which terms change, so the way out of every
check goes back to it. An acceptance stored beside it would be a second record of the same decision,
bound to a fingerprint and lost with every unrelated edit.

A changed Glossary section counts only after a new `CONFIRM_INTENT`; `glossary-check/intent-approval.js` owns
both that judgment and the one recovery text that every check prints. The Stop hook then asks the
session to resume the step that stopped, not to start the outline again
(`hooks/lib/presentation-turn/reapproval-follow-up.js`).

## Steps

The check runs on the workflow steps whose completion it gates (`GLOSSARY_STEPS`,
`hooks/workflow-state/glossary-check/scope.js`); every key, record and CLI value is the step name:

| Step | Rule | Ledger format |
|---|---|---|
| `clarify_intent` | R-A | — |
| `outline` | R-A | `outline-plan` |
| `detail` | R-A | `detail-plan` |
| `review_tests` | R-S | `test-review` |
| `review_security` | R-S | `review-security-shared` |
| `review_docs` | R-S | — |

**R-A (plan artifact).** The step reads the file of its plan artifact name under `<PLANS_DIR>`
(`rowFor(step).suffix` of `hooks/workflow-state/plan-step-table.js`) once and cuts it with
`artifactRangeOfBuffer(buf, step)`, which drops the same `digestExcludes` ranges as the plan approval
hash. The scan and the fingerprint read that one range. The `## Issues` section of intent, outline and
detail is outside it: it copies GitHub issue titles (Path C backfill writes intent's, the later plans
carry it verbatim), so its wording is not the writer's, and a backfill must not stale the record.

**Named exception — title lines (#3169).** The scan alone also blanks the first H1 and every
`**Title:**` line that comes before the first H2 outside a fence (`skipTitles` on the R-A file,
`blankTitleLines` in `bin/lib/glossary-drift/extract.js`), because they copy the issue title too. The
fingerprint and the approval sha keep these lines: a plan's title is also the planner's own text, so
editing it still stales the record and asks for re-approval.

**R-S (committed files).** The step reads the staged paths (`git diff --cached --name-only -z
--no-renames`) that `reviewStepOfFile` assigns to it: `review_tests` takes a `tests/` or `test/` prefix,
`review_docs` takes the `DOCS_ONLY_ALLOWLIST` of `hooks/workflow-gate/staged-evidence.js`, and
`review_security` takes everything else. Content comes from the index blobs (`stagedOids`, read through `git cat-file --batch`),
never from the working tree. A staged deletion enters as the pair (path, `"deleted"`). The digest is the
sha256 of `JSON.stringify(pairs)`; `empty` is true when no path matched.

**Merge-incoming exclusion.** While a merge is in progress (a `MERGE_HEAD` file exists), R-S drops
every merge-incoming file before reading blobs: a staged path whose index state (blob ID, or absence)
equals the state of the same path in `MERGE_HEAD`. Such a file came in with the merge untouched by the
branch, so scanning it would report drift the branch never introduced. `hooks/lib/merge-incoming.js`
decides this by reading the `git rev-parse --git-path MERGE_HEAD` file once (a ref named `MERGE_HEAD`
is never consulted) and asking git once for the index-versus-`MERGE_HEAD` diff. An octopus merge, a
malformed `MERGE_HEAD`, or a git failure is undecidable, and the step keeps every path (fail-safe).
Outside a merge the pairs and the digest are unchanged; inside one the digest covers the remaining
pairs. `artifact.mergeIncoming` reports the outcome for diagnostics and is not part of the digest. The
module inherits `GIT_DIR` / `GIT_INDEX_FILE` from the environment. It reads the merge state through
`hooks/lib/merge-state.js` (`readMergeState`), which the tests gates' merge-parent baseline also uses
([case-marker-gate.md](case-marker-gate.md#merge-commits)).

Worktree resolution order: `opts.repoDir`, then `resolveSessionWorktreePath(sid)`, then the git root of
the cwd. The resolver accepts a candidate only when `isOwnedLinkedWorktree` proves it a live linked
worktree from its gitlink alone, so a WE-11 leftover never resolves (#2875). None resolving is the error `worktree-unresolved`.

## Fingerprint (invariant I-FP)

The fingerprint covers exactly the inputs the check reads, and `loadStepInputs` in `scope.js` is the
only reader of them. It is the sha256 of `JSON.stringify` of the four input digests:

| Input | Digest |
|---|---|
| `artifact` | R-A range or R-S pairs, as above |
| `glossary` | sha256 of `JSON.stringify([[label, sha]…], legacy)` over `listMainGlossaryFiles` of the session's own worktree (`git rev-parse --show-toplevel` of the resolved worktree, #2796), so a glossary change on main stales a branch's records only once the branch takes it in; a read failure is `glossary-unavailable` |
| `intent_rows` | sha256 of the sorted JSON of `[term (case-exact, as the drift scan reads it), category, operation, normalizeDefinition(definition)]`; the `clarify_intent` step builds rows from its own range, every other step reads intent.md once, and a missing file means no rows |
| `rules` | sha256 over the path-sorted per-file sha256 of `RULE_MODULES`: `bin/lib/glossary-drift.js`, `hooks/lib/glossary-term.js`, `hooks/lib/comment-block-scan.js`, `hooks/lib/markdown-fence.js`, `bin/lib/glossary-provenance.js`, and the modules of `bin/lib/glossary-drift/` (`extract.js`, `terms.js`, `context.js`, `match.js`, `scan.js`), and `hooks/workflow-state/glossary-check/scope/changed-lines.js` |

A changed matcher therefore stales every record, exactly as a changed artifact or glossary does.

## Deterministic drift check

`bin/check-glossary-drift --session <sid> --step <step> [--record]` scans the step inputs for
spelling variants only — intent Accepted Tradeoff "the deterministic drift check covers spelling variants only".
Which variants count is set by the [matching rules](#matching-rules).
A term an intent row deletes is no longer canonical, so its variants are not checked, even while the worktree's glossary file still lists it; a delete paired with an add of the same term (a category move) keeps it. A delete row matches its own spelling only (case-insensitive, not singularized), so deleting `workflows` keeps a distinct `workflow`.
Meaning drift stays with the reviewers. The `clarify_intent` step reads its own rows as they are, since it runs before the approval;
every later step counts intent rows only when the approved version holds them (#3314).

Exit codes: `0` no open finding, `1` open findings or unapproved intent rows, `2` usage error, unreadable inputs, or
fingerprint unavailable. Each open finding prints `  DRIFT: <step> "<variant>" -> "<term>" at <file>:<line>`,
and one `FIX:` line gives the ways out: fix the text, or re-approve the intent glossary.
The former flag name and its plan artifact name values stay accepted as a deprecated alias that warns
on stderr, until its temporary migration under `hooks/lib/temporary-migrations/` is removed.

### Matching rules

Words are matched in one of two contexts (#2763). In `identifier context` (code spans, chunks with
`_ = $ { }`, capital words, fixed-format lines) a naming-convention difference is not drift, but a
changed word form or a whitespace split is. In `prose context` a regular plural and the capitals of a
sentence start, a heading line or a table header row are tolerated, and a camelCase, lower-case
kebab-case or lower-case one-word spelling used as an identifier is not read (#3169, #2763); case
mid-sentence, a hyphen for a space, and a split identifier stay drift. The full rules are in
[matching-rules.md](glossary-check/matching-rules.md).

### Scan scope

The `review_tests`, `review_security` and `review_docs` steps report a hit only on a line the staged change adds or modifies
against HEAD (#2770): `scope/changed-lines.js` reads one zero-context `git diff --cached` and gives each
staged file its `changedLines`, the line numbers in the staged file. A new file counts every line; a
deletion counts none. The file is still extracted whole, so context such as a comment block is read as
before, and the reported line is the staged file's line. During a merge the filter applies to the paths
left after the merge-incoming exclusion; when that exclusion is undecidable, every path stays and the
filter still applies. The artifact digest stays over the staged pairs. The `clarify_intent`, `outline`
and `detail` steps scan their whole range, apart from the [title lines](#steps): a plan file has no
HEAD to diff against.

### `glossary_check` record

`--record` writes a step annotation on its step (provenance `observed`, origin
`check-glossary-drift`):

```json
{ "v": 1, "step": "review_docs", "fingerprint": "<sha256>",
  "inputs": { "artifact": "…", "glossary": "…", "intent_rows": "…", "rules": "…" },
  "findings": [ { "source": "deterministic", "class": "spelling", "term": "…", "norm": "…", "variant": "…", "where": "…" } ],
  "term_fields": { "<norm>": "<sha256>" } }
```

A re-record replaces the whole value, so nothing in an older record can settle a finding: the grant fields that
records written before #3314 still hold are never read.
`term_fields` maps each norm of the findings to the sha of its entry's matching fields
([Term set](glossary-check/matching-rules.md#term-set)), null when no entry has it; it stays out of the fingerprint.

### Evaluation

`evaluateGlossaryCheck` (`record.js`) judges in this order:

1. Commit mode, an R-S step, and `artifact.empty` — ok (this commit stages nothing for the step, including when every staged path of the step is a merge-incoming file).
2. No record, or no `fingerprint` in it — `glossary-check-missing`.
3. The Glossary section of intent.md is not the approved version — `intent-glossary-unapproved`; any other input that cannot be read — `glossary-fingerprint-unavailable`.
4. The fingerprints differ — when only the glossary changed and the record has `term_fields`, `glossary-check/rescan.js` scans the step inputs again: the same findings (`[norm, variant, where]`) and `term_fields` keep the record current (go on to 5), and a failed scan is `glossary-fingerprint-unavailable` (`error: rescan-failed`). Otherwise `glossary-check-stale`, with `detail.changed` (the changed inputs) and `detail.terms` (the terms the re-scan saw move).
5. Any finding in the record — `glossary-findings-unresolved`.

### Completion boundary

`events.js` calls `glossaryBoundaryForBatch` right after `completionBoundaryEventsForBatch`. When one of
the six steps moves from not-complete to `complete` without a valid record it throws
`GlossaryCheckIncompleteError`, so every writer — hooks, `next-step`, `reconcile-state` — is gated alike.
An inherited batch (`origin: "session-inherit"`) and a `RESET_FROM` batch (one carrying a `reset` event)
are not judged. On the read side, `canResolveFromEvidence` (`effective-state.js`) also
requires `evaluateGlossaryCheck(...).ok` before it resolves an approval-gated step from pending to
complete. The boundary requires a record even when the R-S file set is empty.
A plan step already recorded complete whose record no longer verifies reads as `pending`:
`gatedCompleteRefusal` (`effective-state.js`) is the one predicate the reconciled view, `current-step.js`
and the `--advance` "already complete" answer share, so a re-issued `--advance` is refused, not `already`.
A post-delivery session is exempt (#2796): once `final_report` is recorded complete or `merge_to_main` is
recorded settled (complete or skipped), `gatedCompleteRefusal` returns null, so the delivered plan steps
stay complete when main's glossary changes and the stop guard stops demanding a re-plan.
`isPostDeliverySession` (`effective-state/post-delivery.js`) judges the raw record, not the table-skip
projection, so a WF-META session whose `merge_to_main` is only table-skipped stays pre-delivery.
Once `push_branch` is recorded complete (`isBranchPushedSession`), a glossary refusal no longer demotes a
complete plan step; next-step prints a warn-only `GLOSSARY_AFTER_PUSH=` line naming each step and code
instead (#2909). The approval re-check (`unapproved-complete`) still demotes, and a `push_branch` reset
restores the refusal.

### Commit gate

`hooks/workflow-gate/commit-gate-steps.js` runs `checkGlossaryRecord`
(`hooks/workflow-gate/glossary-record-checker.js`) for `review_tests`, `review_security` and
`review_docs` at every step status, `pending` included, before any other checker, bypass or status
shortcut. A step with none of its targets staged passes; otherwise a missing record blocks
with `glossary-check-missing`. The record is re-verified against that commit's staged files, so its lifetime is one commit: a commit
staging nothing for a step passes that step, and any other commit needs a fresh `--record` (the
record keeps the latest value only). A block reads

`<step>: <code> — <recovery>`, where `<recovery>` is the shared `recoveryFor` text (it names `check-glossary-drift --session <sid> --step <step> --record`).

## Glossary provenance check

`bin/check-glossary-provenance --staged [--session <sid>] --repo <root>` compares the HEAD term sets
(both sides read old paths alike, see [Migration](#migration-temporary)) with the index term sets and derives the
add / delete / redefine operations per category. A redefinition is any change of the definition text —
intent Accepted Tradeoff "a redefinition covers every change of the definition text"; delete is not compared on definition.
The definition text is compared against the intent row only when the approved intent is loaded and
`definitionTranslation` (`hooks/lib/lang-config.js`, #2969) answers no translation: when `PLAN_LANG` and the
docs language routed by repo visibility (`DOCS_LANG_PUBLIC` / `DOCS_LANG_PRIVATE`) differ, the promoted
Definition is a translation of the intent wording, so the check skips the comparison (`definition_match: "skip"`).
An unknown visibility, or a non-strict language setting, keeps the comparison. Cases B / A / P / C never ask.
A heading's case is part of the term: a case-only heading rename is a delete of the old heading plus
an add of the new one, approved by a `delete` row and an `add` row (the `use-redefine` BLOCK pairs only
terms spelled identically). Zero operations exit 0 before any session is resolved. Only an unborn
HEAD is an absent side: a blob that HEAD or the index lists but cannot be read exits 2, and
`bin/review-doc-glossary` also BLOCKs it in its format scan (fail-closed).

The glossary provenance check compares category-file term sets only, so the format scan also reads a staged (non-deleted) `docs/glossary.md` index blob and BLOCKs any `### ` heading outside fenced code there (`check-index`; an unreadable blob or an unclosed fence BLOCKs too).

`resolveProvenanceSession` resolves the session explicit (`--session`) → env (`CLAUDE_CODE_SESSION_ID`)
→ none:

| Source | Result |
|---|---|
| none | `BLOCK: no-session` on stdout, nothing recorded, exit 1 |
| env | case B: every operation blocked as `session-unverified`, recorded on the env session, hint to re-run with `--session` |
| explicit | `loadIntentGlossary` judges, in order: A `intent-missing`; P `intent-unapproved` (no confirm-sentinel approval, no sha, or another session's id); P `intent-modified` (sha differs); C `intent-unreadable`; else `matchOperations` reasons `not-in-intent`, `category-mismatch`, `session-term`, `definition-mismatch` (only when the definition is compared), `fields-mismatch` (a V3 row whose Identifier or `Short forms` differ from the entry), `fields-unrecorded` (a V1 or V2 row on an operation that changes those fields) |

During a merge, whichever branch is merged, an operation whose entry in the index equals the merge source's entry is
not judged (#3314): it was checked where it was committed, and this branch's intent has no reason to hold it.
An undecidable merge state, or a merge source whose glossary cannot be read, drops nothing, because an exit 2 there would leave no way on.

A failed record write still exits 1 and prints the recovery. Each blocked operation prints
`  BLOCK: <term> <op> <cat>: <reason>`, and one `FIX:` line names the [re-approval](#re-approval-of-the-intent-glossary).

Callers: `bin/glossary-promote` before its write, and the commit gate through
`commit-gate-steps` → `review-docs-checker` → `bin/review-doc-gates` → `bin/review-doc-glossary` →
`bin/check-glossary-provenance`, which forwards the session id only when it is valid.

The `glossary_provenance` record on `review_docs`, and how `bin/glossary-promote` writes only what the
approved intent glossary says, are in [provenance.md](glossary-check/provenance.md).

## Tagged concerns

A reviewer marks a glossary-drift concern with the tag `[glossary-drift term=<term>]`. It is never rejected, and
it closes only when a rescan finds the term no longer drifts in the text under review. The tag, the
rescan's range and checkout, and the rule per step are in [tagged-concerns.md](glossary-check/tagged-concerns.md).

## WORKFLOW_OFF hole

The git `pre-commit` hook calls no review-doc or glossary check. A commit under `WORKFLOW_OFF` therefore
skips both the glossary provenance check and the entry-form check. Afterwards, an entry-form error still surfaces in a later session's advisory `review-doc-gates --all` scan, but an unapproved add, delete or redefine is not detected: the glossary provenance check compares staged content with HEAD, and the change is already in HEAD.

## Approval migration (temporary)

It bridges state recorded before #3169; the module lives in `hooks/lib/temporary-migrations/`. This
block and its code blocks carry the same marker lines and are deleted together.

`--- BEGIN temporary: whole-file outline/detail approval sha -> ## Issues-cut approval sha migration added 2026-11-28 ---`
deletion-condition: no workflow state holds an outline / detail plan_approval recorded before the #3169 merge

`pre-issues-cut-approval.js`: an outline or detail plan approval recorded while the approval range was
the whole file still approves while the whole file hashes to the recorded sha. The record's time is not
checked: the whole-file match alone admits it.

`--- END temporary: whole-file outline/detail approval sha -> ## Issues-cut approval sha migration ---`

## Migration (temporary)

Each code block that bridges the move window opens with the marker line below; this section is
bounded by the same markers.

`--- BEGIN temporary: docs/glossary-<category>.md -> docs/glossary/<category>.md migration added 2026-10-17 ---`

Until the PR that moved the files merges, the main worktree holds only `docs/glossary-user.md` and
`docs/glossary-internal.md`.

- `bin/lib/glossary-format/files.js` (`LEGACY_NAME_RE`): the read paths (codex prompt data, drift)
  fall back to the old names per category, only for a category with no `docs/glossary/` file; a
  `docs/` read failure other than absence throws. The write paths (`glossary-promote`,
  `review-doc-glossary`) never fall back. `legacyLayoutBlocks` names a staged add / modify /
  rename-into of an old-layout path.
- `bin/lib/glossary-provenance.js` (`legacyCategoryOf`): both sides read an old-layout path under
  the same per-category rule, so the move commit and an untouched old file diff as zero operations.
  `legacyIndexBlocks`: a staged add / modify of an old-layout path is refused.
- `bin/lib/glossary-format/cli.js` (`legacy-paths`), `bin/review-doc-glossary` and
  `bin/check-glossary-provenance`: the staged gates BLOCK such a path (provenance is not judged);
  a deletion, i.e. the move away, passes, and in `review-doc-glossary` it still triggers the glossary
  provenance check, which reports the terms it removes.

Delete all of these blocks together, with `tests/bin/feat-2529-glossary-legacy-read.sh`, once origin/main
has neither old file and no worktree in `git worktree list` still has them; `files.js` lists them.

`--- END temporary: docs/glossary-<category>.md -> docs/glossary/<category>.md migration ---`
