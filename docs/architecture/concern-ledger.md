# Concern Ledger

What the concern ledger is, and why it is built the way it is. The schema itself, the field list, and the CLI are specified in `skills/_shared/concern-ledger.md` (SSOT) — this document does not repeat them.

## The problem

Every review loop in this repository is multi-round: a reviewer reports, the author responds, the reviewer looks again. Before the ledger, each round produced its own numbering. Round 2's "concern 3" had no relationship to round 1's "concern 3", and a reviewer that reworded a finding produced what looked like a new one.

Three consequences followed, and all three were routinely observed:

- **The author could not tell repetition from novelty.** Every round read as a fresh list, so the natural response was to re-triage findings that had already been triaged.
- **A dropped finding was invisible.** A concern the reviewer simply stopped mentioning disappeared with no record that it had ever been raised, and no way to ask whether it was fixed or forgotten.
- **A second producer could not participate.** `/review-code-security` runs a codex reviewer and a security scanner over the same diff. Two independent numberings over one review is not a review the author can act on.

## What it is

A per-session, per-format text file holding one line per concern, with a stable ID that survives rounds. Rounds do not rewrite it; they are staged as deltas and reduced into it.

The pipeline is deliberately four separable steps — stage, bind, merge, reduce — because they answer four different questions, and conflating them is what makes concern tracking fragile:

| Step | Question |
|---|---|
| stage | What did this one producer say this round, and how complete was its pass? |
| bind | Which of those findings are concerns the ledger already holds? |
| merge | Which of them are the same concern seen by two producers? |
| reduce | Given all of that, what is each concern's state now? |

## Why identity is declared, not inferred

The ledger binds a report to an existing ID on exactly two grounds: the producer named the ID, or the concern's frozen discriminator — a hash of its case-folded, token-sorted text — matches exactly. Nothing else binds.

The rejected alternatives were all forms of inference: same position in the list, same count of findings, similar wording above some threshold. Each fails in the same direction. A wrong bind is silent and permanent: it stamps one concern's history, severity, and round span onto different text, and no later round can detect that it happened. A missed bind is visible and cheap — the author sees one concern twice and says so.

The discriminator is frozen at first sight rather than recomputed, which means a reworded restatement does **not** match. That is the intended behaviour. "The reviewer changed the words" and "the reviewer is talking about something else" are indistinguishable from the outside, and the safe reading of an ambiguous signal is the one that does not overwrite history.

## Why the address is available to merging but not to binding

Each concern carries a SLOT: a hash of file path, anchor, and category — where in the review the concern lives. Within one round, two producers reporting one finding each at the same slot are treated as the same concern. Across rounds, the same coincidence binds nothing.

The asymmetry is about what the evidence supports. Inside a single round the population is closed: two producers looked at one diff at one moment, and one-per-producer at one address is a strong claim of sameness. Across rounds the population is open — the author has edited the code in between, and a new concern at an old address is not just possible, it is the expected result of a fix. Reusing the address as identity would silently absorb new findings into resolved ones.

When a slot holds more than one finding from a single producer, they are kept apart and flagged `dup-suspect`. An unresolvable ambiguity is surfaced rather than guessed.

## Why absence is not resolution

The natural rule — "a concern the reviewer stopped mentioning is fixed" — is correct only when the reviewer actually looked. It is wrong, and dangerously wrong, when the scanner crashed, the diff was truncated, or the merge base was untrustworthy. In those rounds absence means "not examined", and reading it as "fixed" quietly discards findings.

So every staged round carries a three-valued completeness label (`COMPLETE` / `PARTIAL` / `ABSENT`), computed as the weaker of two independent signals: how the producer described its own execution, and how much of its report the parser could read. A producer that claims a clean sweep but emits an unreadable report is not complete.

Resolution by absence requires every declared producer of the format to have reported `COMPLETE`. Anything less leaves the entries open and flags them `stale`. The rule is fail-closed by construction: the failure modes of this system are all "a finding was silently lost", so every ambiguous case resolves toward keeping the concern visible.

## Why a cycle counter instead of renumbering

A round 1 arriving on top of a live ledger means a new review of the same session — a re-run, or a fresh pass after the previous one ended. Renumbering from C1 would collide with IDs the author has already seen in chat and in artifacts.

Instead the header's cycle counter advances and every format carries its entries forward (#3267; plan formats used to archive the old ledger and restart from C1), so an ID names one concern for the whole session — see the durability section below.

## Why finalize is terminal

A review that ends without converging still holds findings the author has not addressed. Those are written to a machine-readable `unresolved-concerns.json` artifact, and the ledger is snapshotted beside it, so the record outlives the loop that produced it.

That write is fail-closed. If the artifact cannot be produced, `bin/run-codex-review-loop` returns exit 7 **instead of** the verdict it would otherwise have returned, and skills withhold their completion sentinel. The alternative — return the verdict, log the write failure, let the step complete — is precisely the failure this whole subsystem exists to prevent: a workflow step marked done over concerns that no longer exist anywhere.

`check-finalized` verifies the artifact independently of the process that wrote it: it exists and is non-empty, its round matches, its schema string is present, and its terminator marker is intact. A partial write from a crash or a full disk fails the check rather than passing as a valid, mostly-empty artifact.

## Why discovery walks a directory instead of expanding a glob

Staging and finalize both need every file a producer left behind for a round — a pattern like `<control-dir>/<fmt>-round-<n>-delta-*.txt` (`<WORKFLOW_STATE_DIR>/<sid>.control/` since #2434; formerly session-prefixed in the plans dir). That pattern used to go straight to shell pathname expansion (`compgen -G` / a bare glob). On a plans dir with a Windows-shaped path — `C:\Users\...` — the backslashes in the directory component read as glob escape characters, not path separators, and the expansion silently matched nothing. Staged deltas existed on disk; the ledger reduced as if none had been staged, and the round exited 4 with a header-only ledger.

`_cl_list_pattern_files` (`bin/lib/concern-ledger/core.sh`) replaces that expansion. It splits the pattern into a directory and a basename with the shared `_sp_dirname`/`_sp_basename` helpers, treats the directory as a literal path handed to `find -- <dir> -maxdepth 1 -mindepth 1 -name <base>`, and only pattern-matches the basename. A directory component is never re-interpreted as glob syntax, so a Windows path in it is just a path. The directory is also opened with a trailing separator so a symlinked plans dir is walked rather than silently treated as its own only (and immediately excluded) entry — the same failure shape as the original bug, reached through a different door. Results are NUL-delimited and sorted under a fixed `LC_ALL=C`, since a byte-order guarantee independent of the caller's locale is part of what the discovery contract now promises.

## Why triage rejections are durable across cleanup

Within a single review session, the `rejected` terminal STATE on a ledger row is enough: `reduce` never reopens a rejected entry, and B2 binding blocks a re-mint while the ledger lives. The ledger used to have two erasure points — deletion when a review ended approved, and archive-and-clear by `cl_begin_cycle` on the next round 1 — and both reset the C-number space, so a concern rejected in cycle 1 could re-surface in cycle 2 as C1 without either B1 or B2 seeing the prior rejection.

Since #3267 the ledger outlives a step re-entry instead. An approval closes the open rows (`resolved`, or `accepted` for a MEDIUM the cap downgraded) rather than deleting the file; an escalate finalize snapshots it and leaves it live; a round 1 on a live ledger advances `cycle=<K>` and carries every row, so IDs stay unique within the session and new ones continue from the highest `C<N>`. The header's `id_base=<N>`, written by a carried-over cycle's first reduce before it mints and kept by every re-reduce of the cycle, records the highest ID the cycle inherited, because a carried row's FIRST_ROUND can equal the new cycle's round number: the ambiguity check treats an ID as new this round only when it is above the base. The reviewer of the re-entered step is handed every row with its outcome (`OPEN` / `FIXED` / `REJECTED` / `ACCEPTED`), so it neither re-raises what was fixed or rejected nor loses the thread of what is still open. `accepted` is terminal like `rejected`, with one exception: a re-report at a higher severity reopens it, because the user accepted the concern at the severity they were shown. User acceptances are recorded as workflow events and exit-6 markers, not on the ledger, so every ledger read first applies any acceptance newer than the header's `accepted_through`; the event's format names are mapped to the ledger's (`security-code` reads the `review-security-shared` ledger) before matching.

The carrier (`*-concern-carrier.md`) is the durable transport for that history. It is an append-only Markdown file beside the ledger, keyed on **DISCRIM** (ledger field 7: a SHA-256 prefix over the case-folded, token-sorted concern text, frozen at first sight) rather than on the `C<N>` ID. Because DISCRIM is recomputed from the concern text itself, the same concern maps to the same carrier key whether the ledger was deleted, archived, or renumbered — the cross-cycle false re-open that prompted #2185 is structurally gone.

The carrier stores two things: a re-derived section of open, `FIXED` and `ACCEPTED` lines (rebuilt each round from the live ledger) and the preserved rejection lines (the only durable record the carrier owns). `_cl_merge_concerns_log` discards any carrier-only non-rejected line, so stale open entries never persist beyond the round that rendered them. The rejection reason lives in the carrier line; the ledger row stays 11 fields.

`CTX_CONCERNS_LOG` exports the rendered carrier path to every review wrapper. The codex reviewer receives it as `--context`, giving it the rejection history as a reference prompt. This is the cross-cleanup suppression layer and it depends on the LLM honouring the prompt — intentionally so. A machine-enforced block at this layer would require extending `cl_bind` to consult the carrier, which conflates the ledger's binding role with the carrier's transport role. The carrier is transport; binding stays in B1/B2.

The five review wrappers generate `CTX_CONCERNS_LOG` symmetrically: each runs `concern-ledger render-concerns-log` before invoking `run-codex-review-loop`, exports the carrier path on exit 0, and silently omits it on exit 3 (nothing to carry). Each wrapper unsets any inherited value first so a stale path never leaks from a parent environment.

## Why every path builder validates its tokens first

`#2025` found the same gap on the write side: every function that derived a path under the plans dir — from a session ID, round number, producer name, or format — built that path first and asked no questions about the pieces. A token containing `..`, a `/` or `\`, a shell metacharacter, or a leading `-` (read as an option by the next command in the pipeline) could turn a derived path into a traversal or an injection, and each writer would have had to notice this on its own.

`_cl_reject_bad_tokens` (`bin/lib/concern-ledger/core.sh`) closes that gap once, at the shared boundary every path builder passes through, using the allowlist in `sp_valid_token` (`bin/lib/safe-state-path.sh`): plain `[A-Za-z0-9._-]` characters only, no bare `.`, no leading `-`. A token that fails is refused before any path string is built, with a diagnostic naming the caller — refusing at the point of construction means no writer downstream can forget the check exists. `bin/concern-ledger`'s CLI subcommands (`check-staged` among them) run the same `validate_glob_tokens` gate on their arguments before they ever reach a path builder.

Writing the resulting file safely is a separate question from naming it safely, and `bin/lib/safe-state-path.sh` is the shared answer: `sp_publish_stdin`/`sp_publish_copy` write to a private, exclusively-created temp file beside the destination and `rename(2)` it into place, so a symlink or a directory pre-placed at the destination name is refused rather than followed or written through; `sp_within_dir` / `sp_contained_publish_*` / `sp_contained_rm` add physical containment — resolving every symlink in the parent directory once and comparing the resolved paths — for the callers (`CL_LEDGER_OVERRIDE` among them) whose destination is not a name this library generated itself. Five separate callers used to each own a copy of "is this destination still inside the directory I meant to write to"; now there is one.

## One primary, one fallback, one ledger

`/review-code-security` runs a single primary reviewer — codex, via `bin/run-codex-review-loop --format security-code` → `bin/review-code-codex` — and falls back to the `security-scanner` subagent (model: `REVIEWER_MODEL`) only when codex is unavailable (loop exit 3). The two never run in the same round; the fallback re-enters the same loop with `--prestaged-report`, so its report is staged, reduced, judged, and finalized by exactly the code the codex round uses. The `review-security-shared` ledger token is shared by both so they address one ledger and one round counter.
The scanner is read-only (no Write tool), so it returns its report in its reply, first line `status:`; the orchestrator saves that reply as `<session-id>-security-code-fallback-raw.md` (a registered plans artifact) and passes that path as the prestaged report — the same reply-return form the plan-stage fallback reviewers use.

`cl_allowed_producers review-security-shared` is the closed set `{review-code-codex, security-scanner}`: a round completes on either producer alone, but no other producer name can stage into it. Whichever runs is handed the same rendered block of still-open concerns before it starts, so "have you seen this before" is answered identically, and a still-valid concern is re-reported under the ID it already has.

`FP_SCANNER_REQUIRED` distinguishes formats that carry a scanner from those that do not. For `review-security-shared` it is 1, meaning a round where the security scanner never reported is treated as fail-closed for resolution (an absent scanner is "not examined", not "nothing found"). For the four plan-review formats it is 0, meaning absence of the scanner is intentional and codex-only rounds may resolve concerns normally.

## Why a glossary-drift concern cannot be rejected

A reviewer that finds a term used outside its glossary definition, a coined term, or a variant the deterministic check cannot see raises it as an ordinary concern whose text carries the tag `[glossary-drift term=<term>]`. Triage would otherwise dismiss such a concern with one `reject`, and the drift the glossary exists to prevent would land unnoticed. So the rule lives in the ledger, which all four tagged formats (`outline-plan`, `detail-plan`, `test-review`, `review-security-shared`) already pass through: a tagged `reject` is refused with exit 4 and writes nothing, and the only dismissal is `accept`, which succeeds only when the user granted `WORKFLOW_GLOSSARY_ACCEPTED` for the same term and the same DISCRIM. The grant lives in workflow state, read through `bin/check-glossary-ledger-grant`, so the ledger row keeps its 11 fields and no new STATE is added; an accepted concern is stored as `rejected` with an `accepted(glossary-drift)` reason prefix. Recognition keys on the tag in the text, never on exit codes, because a `reject` after the ledger is deleted returns 1, not 4. Every failure to confirm a grant — no grant, no ledger, a malformed tag, a format with no stage — refuses (fail-closed).

## Why the terminal step and the round record are the wrapper's job

The wrapper, not the calling skill, owns what happens after a review ends and how many rounds a step has used. Exit codes, the accept flow and the record's sub-cases are specified in `skills/_shared/codex-review-loop/exit-codes.md` (SSOT); this section gives only the reasons.

- **Verdict sentinel.** The wrapper used to print the reviewer's raw output and let a separate step decide the exit code, so the printed sentinel and the exit could disagree (for example a MEDIUM downgrade that exited 0 under a non-approving sentinel). `verdict-sentinel.sh` makes the printed sentinel follow the final exit in both the codex and the prestaged dispatch paths.
- **Terminal reopen after exit 6.** A changed fingerprint alone no longer releases the guard. It releases only through a matching accept marker (`bin/accept-exit6-residual`) or when every HIGH of the ledger that exit 6 recorded is closed (exit 9 otherwise). Tying the release to that ledger path means an old accept cannot excuse a new terminal.
- **Per-round review record.** `bin/review-rounds` keeps a per-step record of every review round, so the count survives resets of the loop's own state and a later cap or ask decision (#2929) has real data. A round missing from the record is a gap that only the user can accept.
- **Fallback rounds take the codex path.** A CC fallback round used to be recorded through a separate route (`record-fallback` and a pending file), so it bypassed the round counter, the round cap, the ledger and the terminal marker. After a codex exit 3 that route also left dead ends where no command could finish the step. Now the fallback report re-enters the wrapper with `--prestaged-report`, so one code path counts, caps, records and carries rejects over for both producers (#2478, #3123). A fallback round that does not reach the record is undone as a whole: its control files return to a snapshot taken under the round lock. A row that landed although its append command failed keeps the round.
- **The next action is printed, not looked up.** Each skill used to carry its own table from exit code to next step, which every session paid to load and which could drift from the wrapper. `bin/codex-review-loop-next-action` now derives the action from the stage, the format and the exit code, so a skill runs the command and follows its output (#3275).

## Where the code lives

| Path | Role |
|---|---|
| `bin/lib/concern-ledger.sh` | Library entrypoint — the two identity decisions (bind, merge), every derived file name, and `_cl_carrier_from_ledger` (carrier path canonical derivation) |
| `bin/lib/concern-ledger/core.sh` | `cl_reject` (in-place STATE update + carrier upsert), `_cl_list_pattern_files`, `_cl_reject_bad_tokens` |
| `bin/lib/concern-ledger/drift-tag.sh` | Tagged concerns: the `reject` refusal and the `accept` grant check (`cl_is_drift_tagged`, `cl_drift_term`, `cl_guard_reject`, `cl_accept`) |
| `bin/lib/concern-ledger/upstream-tag.sh` | `[upstream-inconsistency …]` concerns: tag parsing, the return cycle and recorded choice, the `reject` refusal and the `accept` check against a current-cycle C (`cl_is_upstream_tagged`, `cl_upstream_guard_reject`, `cl_upstream_accept`) |
| `bin/lib/concern-ledger/upstream-recommend.sh` | The effective recommend of an upstream concern: the reviewer's recommend checked against the upstream artifact and the recorded decision history (`cl_upstream_effective_recommend`, `cl_upstream_b_check`) |
| `bin/lib/concern-ledger/render.sh` | `cl_tally`, `cl_render_prior`, `cl_render_concerns_log` (open+rejected re-derivation), `_cl_merge_concerns_log` (rejected-only carrier preservation) |
| `bin/lib/concern-ledger/` | The rest of the library: hashing, parsing, reduction, finalize, discovery, token validation |
| `bin/lib/safe-state-path.sh` | Shared primitive for every write under the session control dir: token validation, atomic publish, symlink/directory-pre-placement defense, containment |
| `bin/concern-ledger` | CLI front end; the only sanctioned entry point (`accept` / `list-drift` and exit 4 for tagged concerns) |
| `bin/run-codex-review-loop` | Plan / test / security-code review loops; owns the round counter and the exit-7 contract |
| `bin/lib/codex-review-loop/` | Wrapper internals: `verdict-sentinel.sh` (sentinel follows exit), `review-wrapper-control.sh` (terminal guard and ledger handover), `review-record.sh` + `review-rounds*.js` (per-round record) |
| `bin/codex-review-loop-next-action` | CLI that prints the next action for a wrapper exit code; the table it reads is `bin/lib/codex-review-loop-actions.js` |
| `bin/review-rounds` | CLI for the per-round review record (append, has-run, gap acceptance, extension derivation) |
| `bin/accept-exit6-residual` | Records the accept marker for an exit 6 terminal |
| `bin/review-code-codex` | The security-code primary reviewer (diff-based); invoked by the loop's ref-kind branch |
| `bin/review-loop-summarize-concerns` | Renders the ledger for the cap-reach dialog |
| `skills/_shared/concern-ledger.md` | Schema and CLI specification (SSOT) |
| `*-concern-carrier.md` (runtime) | Append-only concern carrier; lives in the session control dir beside the ledger; DISCRIM-keyed; the sole persistence point for rejection reasons across cleanup |

## Known limits

- Identity is per session. A concern raised in one session and left unresolved has no relationship to the same concern raised in the next.
- The discriminator is exact-match by design, so a rewording produces a new ID. The cost is a duplicate the author can see; the alternative cost is a wrong bind nobody can see.
- Anchors come from the producer. A producer that reports a file with no anchor gets a body-derived slot instead, flagged `no-anchor` — such concerns can merge only on their wording.
