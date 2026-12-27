# Concern Ledger — Shared Schema (SSOT)

Reach the ledger only through `bin/concern-ledger`.
Never re-implement a rule below in a caller. Rationale: `docs/architecture/concern-ledger.md`.

## Files

The CLI derives every path; never pass one in.
`<CTL>` = `<WORKFLOW_STATE_DIR>/<session-id>.control/`.
Formats: `outline-plan`, `detail-plan`, `security-plan`, `test-review`, `review-security-shared`.

| File | Purpose |
|---|---|
| `<CTL>/<format>-concern-ledger.txt` | Ledger |
| `<CTL>/<format>-round-number.txt` | Round counter |
| `<CTL>/<format>-round-<N>-delta-<producer>.txt` | One producer's staged round |
| `<CTL>/<format>-concern-ledger-cap-snapshot.txt` | Ledger when the cap was reached |
| `<CTL>/<format>-unresolved-concerns.json` | Finalize artifact |
| `<PLANS_DIR>/<session-id>-<format>-finalize-diagnostic.txt` | Why a finalize failed |
| `<CTL>/<format>-concern-carrier.md` | DISCRIM-keyed lines for `CTX_CONCERNS_LOG`; the only record of rejection reasons |
| `<CTL>/<format>-concern-journal.tsv` | Journal for the threat boundary; owner of columns and append rules: `bin/lib/codex-review-loop/boundary-journal.sh` |
| `<first-sid CTL>/<FORMAT>-review-rounds.jsonl` | One row per committed round, keyed by the loop `FORMAT`; owner `bin/review-rounds` |

- Rows reach the journal only on an exit code whose Verdict column in `skills/_shared/codex-review-loop/exit-codes.md` is `yes`.
- Journal values:
  - `unknown` = boundary version not confirmed.
  - `untagged` = axis tag missing.
- An `nfr:in`-tagged out-of-boundary finding stays a concern only when the project NFR block reached codex (`## Threat boundary` of `review-criteria.md`).

## Ledger file

Line 1: `#concern-ledger-v2|<format>|<session-id>|cycle=<K>[|accepted_through=<ISO>][|id_base=<N>]`.
`accepted_through` = latest user acceptance applied.
`id_base` = highest `C<N>` carried over.
Each `C<N>|` line is one concern of eleven pipe-delimited fields:

| # | Field | Meaning |
|---|---|---|
| 1 | ID | `C<N>`, unique within the session, never reused |
| 2 | SEVERITY | `HIGH` / `MEDIUM` / `LOW` |
| 3 | STATE | See Lifecycle |
| 4 | FIRST_ROUND | Round first seen |
| 5 | LAST_ROUND | Round last touched |
| 6 | SLOT | Hash of path + anchor + category |
| 7 | DISCRIM | Hash of the case-folded, token-sorted text, frozen at first sight |
| 8 | ORIGIN | First producer |
| 9 | PRODUCERS | Comma-separated |
| 10 | FLAGS | Comma-separated, `-` when none |
| 11 | TEXT | Verbatim; the only field that may contain `\|` |

- Show the author every `#unparsed|<raw line>` (unreadable reviewer output) and `#merged-alt|<id>|<body>` (wording folded into a concern); never drop them.
- Round 1 on a live ledger advances `cycle=<K>`, carries every row with its state, and continues the numbering.
- Three separate counts: the header's `cycle=<K>`, the return cycle of `bin/review-loop-upstream` (`reviewCycleOf`), and the review record's `reentry` (`step_reentry` events).

## Lifecycle

| STATE | Set when |
|---|---|
| `open` | Reported, or carried unresolved |
| `reopened` | A `resolved` concern was reported again |
| `resolved` | Absent from a round every declared producer completed, open at approval, or confirmed fixed |
| `accepted` | Open when the user accepted the residual concerns, or a MEDIUM open at a cap-downgraded approval |
| `rejected` | Dismissed at triage with `reject` |

- A re-report never reopens `rejected`; it reopens `accepted` only at a higher severity.
- Unless every declared producer reported `COMPLETE`, absence resolves nothing: untouched entries stay open, flagged `stale`.
- Never reject a fixed HIGH; close it with `bin/concern-ledger-confirm-fixed`.
- Reject a HIGH only with the user's grant, else exit 4: ask AskUserQuestion (`metadata.source=codex-review-loop.high-reject`).
- On approval, before `reject`, run `echo "<<WORKFLOW_HIGH_REJECT_ACCEPTED: fmt=<F> discrim=<D> <reason>>>"`.

A tagged concern (TEXT holds `[glossary-drift ` or `[upstream-inconsistency `) cannot be rejected (exit 4).
Close it only with `accept`, which records it as `rejected` and needs:

- `[glossary-drift `: a `WORKFLOW_GLOSSARY_ACCEPTED` grant matching its term and DISCRIM. Rule owner: `bin/lib/concern-ledger/drift-tag.sh`.
- `[upstream-inconsistency `: the user's C or a course-correction record from `bin/review-loop-upstream decide` in the current return cycle. Rule owner: `bin/lib/concern-ledger/upstream-tag.sh`.

## Vocabulary

Severity: `HIGH`, `MEDIUM`, `LOW`.
Category: `correctness`, `security`, `contract`, `performance`, `style`, `docs`, `test`, `maintainability`, `portability`, `concurrency`, `usability`, `scope`, `other`; anything else becomes `other`.

## Producer contract

Each reviewer or scanner writes a `## Concern Delta` section into its report:

- One line per finding: `[<SEV>] <ref> | <repo-relative-path>#<anchor> | <category> | <text>`.
- `<ref>`: the `C<N>` the finding already carries, or `-` when new.
- `<anchor>`: the enclosing function, heading, or symbol, never a line number.
- Zero findings: the single line `(none)`; an omitted section does not mean "nothing found".
- Numbered format: put the category in TEXT as a `cat:<category>` prefix.
- `axis:` prefix and `[NOT-CONCERN]` lines: `## Threat boundary` of `skills/_shared/review-criteria.md`.

Never stage an empty report.
For a round with zero open concerns, the caller first writes `<!-- concern-ledger: no open concerns in round <N> -->` to it.
A delta file does not prove a review; only completeness `COMPLETE` (`#producer` field 3) does.
Completeness is the weaker of the execution label and the parse label:

| Label | Meaning | Reported as |
|---|---|---|
| `COMPLETE` | Whole scope swept | `PERFORMED` / `COMPLETE` |
| `PARTIAL` | Changed file unreviewed, untrustworthy base, partial scan | `TRUNCATED` / `PARTIAL` / `BASE-*` |
| `ABSENT` | No report, or nothing readable | anything else |

## Binding and merging

| Tier | Rule | Effect |
|---|---|---|
| B1 | Producer declared a `C<N>` the ledger holds | Bind to it |
| B2 | Exact DISCRIM match | Bind to it |
| B3 | Anything else, including a reworded restatement | New ID |
| M1 | Same round, same declared ID | Fold |
| M2 | Same round, same DISCRIM | Fold |
| M3 | Same round, same SLOT, one finding per producer | Fold |
| M4 | Same round, same SLOT, several from one producer | Keep apart, flag `dup-suspect` |

## Flags

| Flag | Meaning |
|---|---|
| `merged-slot:<N>` | `<N>` producer wordings folded in |
| `dup-suspect` | Shares a slot with an entry it could not be told apart from |
| `ambiguous` | Unresolved this round because its slot held rivals |
| `no-anchor` | Reported without an anchor; matched on wording alone |
| `stale` | Not reported in the latest round, which could not resolve it |
| `reopened` / `rejected` | Came back after `resolved` / dismissed at triage |
| `cap-downgrade` / `confirmed-fixed` / `user-rejected` | MEDIUM accepted at the cap / HIGH confirmed fixed / HIGH rejected with the grant |

## Finalize

A review that ends without converging runs `finalize`, which writes the open concerns (schema `unresolved-concerns/v1`) and snapshots the ledger.
Do not trust the artifact when `check-finalized` exits 1.
Treat a failed finalize as terminal: `bin/run-codex-review-loop` exits 7 in place of the verdict, and a skill that cannot confirm the artifact withholds its completion sentinel.

## CLI

`bash "$AGENTS_MAIN_ROOT/bin/concern-ledger" <subcommand> --plans-dir D --session-id S --format F`.
`--help` lists every option.

| Subcommand | Role |
|---|---|
| `begin-round --round N` | Open a new cycle when round 1 meets a live ledger |
| `render-prior` | Print every concern as `- C<N> [SEV] OPEN\|FIXED\|REJECTED\|ACCEPTED <text>` for the producer |
| `close-on-approve [--downgraded-medium N]` | Close open rows: `resolved`, or `accepted` for a MEDIUM when N > 0 |
| `apply-accepts` / `max-id` | Apply pending user acceptances (every other read does this first) / print the highest `C<N>` number |
| `render-concerns-log` | Rebuild the carrier and print its path; exit 3 = nothing to carry (benign), 5 = failure |
| `reject --id C<N> --reason R` | Dismiss an untagged concern, reason into the carrier |
| `accept --id C<N> --reason R` | Close a tagged concern; exit 4 without a grant or record, 2 when untagged |
| `list-drift` | Print open tagged concerns as `DISCRIM<TAB>term`; no ledger = empty, exit 0; unreadable = exit 1 |
| `stage --producer P --from-report F` | Parse one report into the round's delta |
| `check-staged --round N` | Run before `reduce`; exit 1 prints `<producer>:<reason>` for each producer not completely staged |
| `reduce --round N` | Bind, merge, and update the ledger from the deltas |
| `tally` | Print open counts by severity, and reopened / resolved / rejected counts |
| `finalize --mode M --reason R --round N --cap C` | Write the unresolved-concerns artifact |
| `check-finalized` | Verify that artifact |
| `journal` | Append a report's rows to the journal, or to `--buffer`; takes `--session`, not `--plans-dir`; exit 5 when it cannot |
| `journal-flush --session SID --format F --buffer B --rc 0-255` | Move the buffer into the journal when exit code `--rc` counts the round, else drop it |

Exit codes: 0 ok, 1 not satisfied, 2 usage, 3 nothing to carry or (`check-staged`) deltas unreadable, 4 refused (tagged concern or ungranted HIGH), 5 could not write.
