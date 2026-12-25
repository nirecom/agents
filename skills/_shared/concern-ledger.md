# Concern Ledger — Shared Schema (SSOT)

One numbering for every concern a review produces, stable across rounds and across producers, so the author is told "this is the thing you already saw" instead of being handed a fresh list every round.

Implementation: `bin/lib/concern-ledger.sh`, reached through `bin/concern-ledger`. Design rationale: `docs/architecture/concern-ledger.md`. Never re-implement any rule below in a caller.

## Files

All paths derive from (`<session-id>`, `<format>`) — no caller passes one in. `<CTL>` is the session control dir `<WORKFLOW_STATE_DIR>/<session-id>.control/`; only the prose diagnostic stays in `<PLANS_DIR>`.

| File | Purpose |
|---|---|
| `<CTL>/<format>-concern-ledger.txt` | The ledger itself |
| `<CTL>/<format>-round-number.txt` | Round counter, one decimal integer |
| `<CTL>/<format>-round-<N>-delta-<producer>.txt` | One producer's staged round output |
| `<CTL>/<format>-concern-ledger-cap-snapshot.txt` | Ledger as it stood when the cap was reached |
| `<CTL>/<format>-unresolved-concerns.json` | Finalize artifact, schema `unresolved-concerns/v1` |
| `<PLANS_DIR>/<session-id>-<format>-finalize-diagnostic.txt` | Why a finalize failed |
| `<CTL>/<format>-concern-carrier.md` | DISCRIM-keyed carrier: open / FIXED / ACCEPTED re-derived + rejected preserved, for `CTX_CONCERNS_LOG` |
| `<CTL>/<format>-concern-journal.tsv` | Append-only concern journal of the threat boundary; owner `bin/lib/codex-review-loop/boundary-journal.sh` |
| `<first-sid CTL>/<FORMAT>-review-rounds.jsonl` | Step-wide review record, one row per committed round, keyed by the loop `FORMAT`; owner `bin/review-rounds` |

Journal rows: the `bj_journal_lines` comment owns the columns; column 16 is the boundary version (a legacy 15-column row reads as `unknown`, a `cc-fallback` row whose echo does not match the wrapper's record is `unknown`), a missing axis tag is `untagged`, and rows reach the journal only through the per-call buffer the wrapper flushes on an exit code whose Verdict column in `skills/_shared/codex-review-loop/exit-codes.md` counts the round.
The round's side record carries the boundary hash (line 1), version (line 2) and whether the project NFR block reached codex (line 3, `nfr:present` | `nfr:absent`); only `nfr:present` lets an `nfr:in`-tagged out-of-boundary row stay a concern (tag semantics: `## Threat boundary` of `review-criteria.md`).
A flush that cannot append parks the buffer as pending and replays it once on the next flush; a buffer that can be neither appended nor parked stays in place, and a sweep never removes a buffer whose writer pid is still alive — no failure path drops rows.

Formats in use: `outline-plan`, `detail-plan`, `security-plan`, `test-review`, `review-security-shared`.

## Ledger file

Line 1 is the header: `#concern-ledger-v2|<format>|<session-id>|cycle=<K>[|accepted_through=<ISO>][|id_base=<N>]`; `accepted_through` is the latest user acceptance already applied, and `id_base` is the highest `C<N>` the cycle carried over.

Every other `C<N>|` line is one concern, eleven pipe-delimited fields:

| # | Field | Meaning |
|---|---|---|
| 1 | ID | `C<N>`, unique within the session, never reused |
| 2 | SEVERITY | `HIGH` / `MEDIUM` / `LOW` |
| 3 | STATE | `open` / `reopened` / `resolved` / `rejected` / `accepted` |
| 4 | FIRST_ROUND | Round the concern was first seen |
| 5 | LAST_ROUND | Round it was last touched |
| 6 | SLOT | The review address — 8 hex over path + anchor + category |
| 7 | DISCRIM | 8 hex over the case-folded, token-sorted text, frozen at first sight |
| 8 | ORIGIN | Producer that first reported it |
| 9 | PRODUCERS | Comma-separated producers that have reported it |
| 10 | FLAGS | Comma-separated, `-` when none |
| 11 | TEXT | The concern verbatim — the only field that may contain `\|` |

Two auxiliary line kinds carry what is not a concern: `#unparsed|<raw line>` (reviewer output no parser could read) and `#merged-alt|<id>|<body>` (another producer's wording folded into an existing concern). Both are content the author has never seen — surface them, never drop them.

A round 1 that meets a live ledger opens a new cycle: `cycle=<K>` advances, every row carries over with its state, and new IDs continue from the highest `C<N>`. An approval closes the open rows instead of deleting the ledger; an escalate finalize snapshots it and leaves it in place.

The header's `cycle=<K>` is not the review cycle that `bin/review-loop-upstream` keys B returns on; that cycle is derived from the workflow events (`reviewCycleOf` in `hooks/workflow-state/reentry/reenters.js`), and neither reads the other.
The review record's `reentry` is a third count, of the step's reentries (`step_reentry` events); it is neither the header's `cycle=<K>` nor the return cycle.

## Lifecycle

| STATE | Set when |
|---|---|
| `open` | Reported in the current round, or carried unresolved from an earlier one |
| `reopened` | A `resolved` concern was reported again |
| `resolved` | Absent from a round every declared producer completed, or open when the review approved |
| `accepted` | Open when the user accepted the residual concerns (a `review_residual_accept` event, the `review_tests` warnings-accepted reason, or an exit-6 accept marker), or a MEDIUM open at a cap-downgraded approval (flag `cap-downgrade`); applied by every ledger read, once per acceptance |
| `rejected` | Explicitly dismissed at triage via `concern-ledger reject`; terminal, distinct from `resolved`. A HIGH is rejected only with the user's grant (AskUserQuestion `metadata.source=codex-review-loop.high-reject`, then `echo "<<WORKFLOW_HIGH_REJECT_ACCEPTED: fmt=<F> discrim=<D> <reason>>>"`), else exit 4; a fixed HIGH goes `resolved` via `bin/concern-ledger-confirm-fixed` (flag `confirmed-fixed`) |

Resolution is by absence, and absence only counts when the round was complete — see the fail-closed rule below. A `rejected` concern is terminal: `reduce` never reopens it even when a producer re-reports it (the binding recognition #2185 depends on). An `accepted` concern is terminal too, except that a re-report at a higher severity reopens it.

Tagged concern (TEXT holds `[glossary-drift ` or `[upstream-inconsistency `): `reject` always refuses with exit 4 and writes nothing.
`accept --id C<N> --reason R` closes a tagged concern only — as `rejected`, reason prefixed `accepted(glossary-drift)` or `accepted(upstream-inconsistency)`; otherwise exit 4.
- `[glossary-drift `: only when a `WORKFLOW_GLOSSARY_ACCEPTED` grant matches its term and DISCRIM. Rule owner: `bin/lib/concern-ledger/drift-tag.sh`.
- `[upstream-inconsistency `: only when the user's C or a course-correction record for that concern is recorded in the current return cycle by `bin/review-loop-upstream decide`. Rule owner: `bin/lib/concern-ledger/upstream-tag.sh`.

## Dual authority — ledger vs carrier, and durable identity

The rejection verdict lives in two places with different jobs, and the split is deliberate (CPR-SSOT).

- The ledger's `rejected` STATE is a machine-readable flag for **within-cycle binding recognition only**. The rejection reason is NOT stored on the ledger row — the row stays 11 fields.
- The `<CTL>/<format>-concern-carrier.md` carrier (append-only) is the durable transport for concerns **across rounds, cycles, and cleanup**, and the sole persistence point for rejection reasons. It qualifies as CPR-SSOT's excluded append-only stream record, not a second copy of ledger state.
- The carrier's entry key is the **DISCRIM** (field 7), never the `C<N>` ID. DISCRIM is recomputed deterministically from the concern text, so it survives a ledger that was deleted or written by an older cycle.
- STABILITY has two tiers. **In the ledger** (rows carry across cycles): `rejected` / `accepted` STATE + B2 binding mechanically block a re-mint. **Ledger lost**: the carrier's lines plus `CTX_CONCERNS_LOG` are passed to the reviewer as reference — this depends on the LLM honoring the prompt, not on a mechanical block. The carrier key carries transport, not recognition; recognition stays with B1/B2.
- The carrier's open, `FIXED` and `ACCEPTED` lines are a derived view re-generated each round from the ledger; the only durable record it preserves is the rejected lines.

## Vocabulary

Severity is `HIGH`, `MEDIUM`, or `LOW`; anything else is rendered but bucketed as OTHER.

Category is one of: `correctness`, `security`, `contract`, `performance`, `style`, `docs`, `test`, `maintainability`, `portability`, `concurrency`, `usability`, `scope`, `other`. Anything outside the list is normalised to `other`.

## Producer contract

A producer is a reviewer or scanner whose findings enter the ledger. Each writes a `## Concern Delta` section into its own report; the section is read by `concern-ledger stage --from-report`.

- One line per finding: `[<SEV>] <ref> | <repo-relative-path>#<anchor> | <category> | <text>`.
- `<ref>` is the `C<N>` this finding already carries, or `-` when it is new.
- `<anchor>` is the enclosing function, heading, or symbol — stable across edits that shift line numbers.
- Zero findings → the single line `(none)`. An omitted section is not "nothing found".
- The numbered format carries the category above as a `cat:<category>` TEXT prefix (missing or out of vocabulary → `other`); the `axis:` prefix and `[NOT-CONCERN]` marker lines follow the `## Threat boundary` section of `skills/_shared/review-criteria.md`.

`stage --from-report` rejects empty files — an empty report is indistinguishable from a failure to produce one. When a round has zero open concerns, the caller writes the sentinel line `<!-- concern-ledger: no open concerns in round <N> -->` to the report before staging; the parser skips this line as 0 records.

Delta existence does NOT imply the producer reviewed the round. Only the `#producer` header field 3 (completeness) = `COMPLETE` indicates a complete review. `check-staged` enforces this before `reduce`.

Each staged round also records how complete that producer's pass was:

| Label | Meaning | Reported as |
|---|---|---|
| `COMPLETE` | The producer swept its whole scope | `PERFORMED` / `COMPLETE` |
| `PARTIAL` | Truncated diff, untrustworthy base, partial scan | `TRUNCATED` / `PARTIAL` / `BASE-*` |
| `ABSENT` | Did not report, or reported nothing readable | anything else |

The round's label is the weaker of the execution label and the parse label (`COMPLETE > PARTIAL > ABSENT`).

## Binding — how a report reaches an existing ID

Applied by `concern-ledger bind`; there are exactly two paths in, and the third is deliberately a dead end.

| Tier | Rule |
|---|---|
| B1 | The producer declared a `C<N>` the ledger holds |
| B2 | The frozen DISCRIM matches an existing entry exactly |
| B3 | Everything else — a NEW ID, never a bind |

Position, ordering, cardinality, and similarity are NOT binding evidence. A reworded restatement therefore does not match B2 by design: silently handing one concern's ID to different text is worse than minting a new one.

## Merging — two producers, one concern

Applied within a single round by `concern-ledger reduce`, over the reports of all producers.

| Tier | Rule | Effect |
|---|---|---|
| M1 | Same declared reference ID | Fold into one entry |
| M2 | Same frozen DISCRIM | Fold into one entry |
| M3 | Same SLOT, exactly one finding per producer | Fold — merge only, never a bind |
| M4 | Same SLOT, more than one from a producer | Keep apart, flag `dup-suspect` |

M3 is the only rule that uses the address, and it is available to merging alone: within one round two producers describing the same place are one concern, but across rounds that inference would be a guess.

## Flags

| Flag | Meaning |
|---|---|
| `merged-slot:<N>` | `<N>` producer wordings folded into this entry |
| `dup-suspect` | Shares a slot with another entry that could not be told apart |
| `ambiguous` | Could not be resolved this round because its slot held rivals |
| `no-anchor` | Reported without an anchor; addressed by its wording alone |
| `stale` | Not reported in the latest round, and that round could not resolve it |
| `reopened` | Was `resolved` and came back |
| `rejected` | Dismissed at triage; the concern's STATE is `rejected` and stays so |

## The fail-closed rule

An entry may only be resolved by absence when every declared producer for the format reported `COMPLETE` in that round. A round that lost a producer, ran on a truncated diff, or produced an unreadable report resolves nothing: it flags the untouched entries `stale` and leaves them open.

A review that silently drops findings because a scanner crashed is the failure this rule exists to prevent.

`stage` writes atomically via tmp→rename; partial writes are never left on disk.

## Finalize

When a review ends without converging, `concern-ledger finalize` writes the still-open concerns to `<CTL>/<format>-unresolved-concerns.json` (schema `unresolved-concerns/v1`, terminated by an `"eof"` marker) and snapshots the ledger.

`concern-ledger check-finalized` re-reads that artifact and verifies four things: it exists and is non-empty, its round matches, its schema string is present, and its terminator is intact. Exit 1 means the artifact cannot be trusted.

Callers treat a failed finalize as terminal: `bin/run-codex-review-loop` returns exit 7 in place of the verdict, and a skill that cannot confirm the artifact withholds its completion sentinel. Marking a step complete over concerns nobody can read is the one outcome this pipeline may not produce.

## CLI

`bash "$AGENTS_MAIN_ROOT/bin/concern-ledger" <subcommand>` — every subcommand addresses the ledger by `--plans-dir`, `--session-id`, `--format`.

| Subcommand | Role |
|---|---|
| `begin-round --round N` | Open a new cycle (rows carried over) when round 1 meets a live ledger |
| `render-prior` | Every concern as `- C<N> [SEV] OPEN\|FIXED\|REJECTED\|ACCEPTED <text>`, the block a producer is handed |
| `close-on-approve [--downgraded-medium N]` | Close the open rows on an approval: `resolved`, or `accepted` for a MEDIUM when N > 0 |
| `apply-accepts` / `max-id` | Apply pending user acceptances (every other read does this first) / print the highest `C<N>` number, 0 when none |
| `render-concerns-log` | Re-derive the DISCRIM-keyed carrier (open + preserved rejected) and print its path; exit 3 when there is nothing to carry |
| `reject --id C<N> --reason R` | Mark one concern `rejected` (terminal) and record the reason in the carrier; exit 4 for a tagged concern |
| `accept --id C<N> --reason R` | Close a tagged concern under a matching glossary grant or recorded C; exit 4 when none, exit 2 for an untagged concern |
| `list-drift` | Open / reopened tagged concerns as `DISCRIM<TAB>term`; empty with exit 0 when no ledger, exit 1 when unreadable |
| `stage --producer P --from-report F` | Parse one producer's report into this round's delta |
| `check-staged --round N` | Report producers that have not completely staged this round; stdout: `<producer>:<reason>` (reasons: `missing` / `round-mismatch:<R>` / `incomplete:<LABEL>` / `producer-mismatch:<NAME>`); exit 1 when any unsatisfied, exit 0 when all satisfied. |
| `reduce --round N` | Bind, merge, and re-state the ledger from the round's deltas |
| `tally` | `open_high=… open_medium=… open_low=… reopened=… resolved=… rejected=…` |
| `finalize --mode M --reason R --round N` | Write the unresolved-concerns artifact |
| `check-finalized` | Verify that artifact; exit 1 when it cannot be trusted |
| `journal --session SID --format F --round N --producer P --reviewer codex\|cc-fallback --rows concern\|marker\|all --from-report FILE [--criteria-hash H] [--boundary-version v<N>\|unknown] [--buffer B]` | Append a report's rows to the concern journal, or to buffer `B` when given; addressed by `--session`, not `--plans-dir`; exit 5 when it cannot append |
| `journal-flush --session SID --format F --buffer B --rc 0-255` | Move a buffer's rows into the journal when wrapper exit code `--rc` counts the round, else drop them |

Exit codes: 0 ok, 2 usage, 4 refused for a `[glossary-drift]` or `[upstream-inconsistency]` concern, 5 finalize could not produce the artifact. `render-concerns-log` additionally uses exit 3 for "no ledger / nothing to carry" (benign) and exit 5 for a true render/merge failure.
