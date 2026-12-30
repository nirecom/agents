# Workflow state directories: artifacts vs control files

Two directories hold per-session workflow files. Which one a file belongs in is
a policy, not a convention: the placement guard, the RC-4 lint and the one-time
migration all enforce it from the same registry. Every kind name below is
declared in the data file `hooks/lib/plans-artifact-registry.json` (SSOT), which
`hooks/lib/plans-artifact-registry.js` reads.

| Directory | Holds | Who may write |
|---|---|---|
| `WORKFLOW_PLANS_DIR` (default `~/.workflow-plans/`) | **Artifacts** — prose a human reads (`<sid>-detail.md`, surveys, raw review round output) | The model (Write), workers, wrappers |
| `<WORKFLOW_STATE_DIR>/<sid>.control/` (default root `~/.workflow-state/`) | **Control files** — JSON and numbers a machine reads to drive a gate (round counters, terminal markers, ledgers, payloads, outcomes) | Only the owning CLI or hook, never the model while `WORKFLOW=on` |

When `PLAN_SYNC_REMOTE_URL` is set and `bin/plan-sync-init` has run, the artifacts
directory is also a git working tree: it gains a `.git/` and an allowlist `.gitignore`
that tracks only `*-intent.md`, `*-outline.md` and `*-detail.md`. Every other artifact
stays untracked and local; control files live outside it. See
[plan-sync.md](plan-sync.md).

## Why the split

A control file decides what a gate does next: a round number caps the review
loop, a terminal file ends it, an exit6 marker accepts residual HIGH findings.
When those files sat beside the prose in PLANS_DIR, the model could write them
with the same Write call it uses for plans — and so could skip a gate by
touching a file (#2434, #1814). Moving them under `WORKFLOW_STATE_DIR` lets the
guard refuse every model write there without touching the artifact workflow.

## Classification rule

- A prose file a human reads is an artifact. A JSON or number file a machine
  reads, or a file whose mere existence changes a gate, is control.
- Extension is not a signal: `concern-carrier.md` and
  `workflow-init-aborted-*.md` are control files.
- Names are parsed kind-first (`parsePlansEntry`): the basename is split at
  every `-`, the prefix must match the one session-id grammar
  (`SESSION_ID_VALID_RE` in `hooks/workflow-state/state-io/core.js`), and the
  remainder must fully match one registered kind. More than one reading is
  `ambiguous` — treated as control, never migrated, a lint error.
- One tie-break is fixed: when the shortest-sid reading is a single control
  kind and every longer-sid reading is an artifact, the control reading wins.
  `<uuid>-codex-context.md` is the control file `codex-context.md` (likewise
  `<uuid>-test-review-codex-context.md`), not the
  artifact `context.md` of a session named `<uuid>-codex`. Two control readings
  stay ambiguous.
- A name that matches no kind is `unregistered` when some `-`-prefix is a live
  session (its `-context.md`, `-intent.md` or `<wf>/<prefix>.json` exists) and
  `no-sid` otherwise.

## Inventory

`<fmt>` is one of the registry's `FORMAT_TOKENS`: `outline-plan`,
`detail-plan`, `test-review`, `security-code`, `security-plan`,
`review-security-shared`.

### Artifacts (stay in PLANS_DIR)

| Kind (after `<sid>-`) | Writer | Main readers |
|---|---|---|
| `intent.md`, `outline.md`, `detail.md`, `context.md` | Model | Skills and hooks (confirm-checkpoint, completion-approval, diff-fingerprint, branch-diff) |
| `session-progress.md` | Model (`/update-progress`, seeded from `templates/progress.md` by `bin/progress-file`) | resume-session, supervisor codex input, plan-sync ([progress-file.md](progress-file.md)) |
| `survey-<name>.md` | Model | Plan skills |
| `issue-prefill.md` | Model | Issue skills |
| `test-review.md` | `bin/assemble-test-review-input.js` (review-tests RT-2) | review-tests, the test reviewer |
| `[<stage>-]concerns-log.md`, `[<stage>-]codex-round-<N>-raw.md`, `<stage>-debug.log` | Orchestrator, wrapper | Planner, human |
| `{complexity,outline,detail,write-tests,write-code}-judge-raw.txt` | Model | `normalize-judge-signals` (the normalized signals drive the gate) |
| `write-code-files.txt` | Model (write-code WCD-2) | `jev-judge query` (the only input of the deterministic S1b / S4 signals) |
| `jev-<ticket>-answer.txt` | Model (JJ-2: the main conversation Writes the backup subagent's answer) | `jev-judge finalize` |
| `<fmt>-finalize-diagnostic.txt` | `concern-ledger finalize` (on failure) | Human |
| `worker-<name>[-<seq>].draft.json` | Model (WD-2) | `bin/worker-dispatch-payload` only; deleted on publish |
| `notes-backup/` | `capture-env.sh` | worktree-end |
| `issue-create-dispatch.txt`, `issue-create-survey.json`, `refactor-prompts-scan.json`, `sweep-plans-approved-sessions.txt` | Model, subagents, scratchpad scripts | Owning skill |
| `sweep-issues-{batch,result}-<k>.json` (one pair per subagent, deleted once ingested) | `bin/sweep-issues/pipeline.js begin` (batch), `sweep-issues-auditor` (result) | The auditor reads the batch, `pipeline.js ingest` the result |
| `issue-create-confirm.log` | `skills/issue-create/scripts/record-confirm-decision.sh` (Phase 3 confirm decision, auto or asked) | Human (traces a filing CC decided without asking) |
| `followup-consult.json`, `followup-consult-message.md`, `followup-consult-self.txt` | `worktree-notes-triage.js consult prepare` (record, PM message, empty self file); the model fills the self file; `consult resolve` marks the record consumed | `consult resolve`, `consult dialog`, `/issue-create` `run-placement.sh` (a placement is used only when the resolved record holds it) |
| `note-<topic>.{md,txt,json,tsv}` | Model scratch notes | Human |
| `user-requested-<topic>.{md,txt,json,tsv}` | Model, only when the user explicitly asks for a separate file (the model's own scratch stays `note-`) | Human |

### Control files (in `<sid>.control/`, stored without the `<sid>-` prefix)

| Kind | Canonical writer | Readers |
|---|---|---|
| `<fmt>-round-number.txt`, `-last-round.txt`, `-terminal.txt`, `-continuing.txt` (test-review exit 1/5; recovery rule: `skills/_shared/codex-review-loop/exit-codes.md` "Accepted-warning recovery"), `-unresolved-concerns.json` | `run-codex-review-loop` via the wrappers | Wrappers, evidence-resolver, `state-io/review-tests.js` |
| `<fmt>-concern-ledger[-cycle<N>\|-cap-snapshot].txt`, `-concern-carrier.md`, `-round-<N>-delta-<producer>.txt` | `bin/concern-ledger`, `bin/lib/concern-ledger/` | concern-ledger, evidence-resolver |
| `<fmt>-upstream-seen.tsv` (cycle, round, id, text_hash; each `list` replaces the cycle's rows at its round and later, so `decide` accepts only the latest list), `-upstream-decisions.tsv` (a `course-correction` row carries a 7th column `record=<path>`; `list` itself records an effective recommend A as `choice=A reason=auto-a`, which is no user approval; a planner objection is recorded under the id `O<N>`), `<fmt>-course-correction-c<cycle>-<id>.md` (the record that row points at), `-upstream-return.tsv` (journal of an unfinished `return`: an `op` row, then `done <fmt> finalized\|cleared\|returned` rows a re-run resumes from; removed when it completes). The cycle these files carry is derived from the workflow events (`reviewCycleOf`, #3038); the retired `<fmt>-review-cycle.txt` is never read, and `return` removes it | `bin/review-loop-upstream` | `bin/lib/concern-ledger/upstream-tag.sh` (`accept` / `reject` checks), `bin/lib/concern-ledger/upstream-recommend.sh` (effective recommend) |
| `test-review-unreviewed.txt` (RT-2 full selection not yet reviewed: line 1 `scope-full:<REASON>`, line 2 fingerprint) | `bin/select-review-scope.js` (removed by a delta selection, the wrapper right before it launches the review, and the review_tests sentinels) | `state-io/review-tests.js` (WARNINGS_ACCEPTED recovery) |
| `review-tests-accepted-gaps.jsonl` (one `{v:2, kind, key, path, oid, row, reason}` per accepted gate HIGH; `oid` binds it to the path's working tree and index content; the retired `write-tests-accepted-gaps.jsonl` is never read) | `skills/review-tests/scripts/gate.js --accept-gap`; the review_tests handler (`review-tests-handler/carry-accepted-gaps.js`) on an applied `WARNINGS_ACCEPTED` | `skills/review-tests/scripts/gate.js` (demotes a HIGH to ADVISORY only on a key and OID match) |
| `review-tests-gate-high.json` (`{v:1, root, at, rows}`: the HIGH rows left after demotion; replaced by every CLI gate run, `rows: []` on a halt or an unresolved worktree) | `skills/review-tests/scripts/gate.js` CLI run (temp file + rename) | The review_tests handler: carries it on an applied `WARNINGS_ACCEPTED`, then removes it |
| `test-review-wsid.txt` (in the CC sid dir: the wsid whose markers this run writes) | The review-tests wrapper (`rwc_record_wsid_pointer`) | `state-io/review-tests-markers.js` (the review_tests handler) |
| `{security-code,review-plan-security,review-tests}-exit6-accepted.txt` | `bin/accept-exit6-residual` | The three security/test wrappers |
| `{outline,detail}-risk-signal.txt` | `bin/record-risk-signal` | make-{outline,detail}-plan wrappers |
| `worker-<name>[-<seq>].json`, `.dispatched` | `bin/worker-dispatch-payload`; the dispatcher writes `.dispatched` | worker-dispatch |
| `worker-<name>[-<seq>].outcome.json` | The worker-dispatch dispatcher (test-runner only, exclusive create) | `hooks/workflow-run-tests.js`, `run-tests-baseline-evidence`, `show-dispatch-outcome.sh` |
| `worker-<name>[-<seq>].ingested` | `hooks/workflow-run-tests.js` after it recorded that outcome | `dispatch-settlement.js`, the run_tests hook |
| `<fmt>-codex-context.md` (legacy `codex-context.md`) and its `<fmt>-codex-context.md.plan-files.json`, `codex-context.<fmt>.built`, `plan.jsonl`, `changed-files.txt` | `build-codex-context`, `run-codex-review-loop`, `review-plan-codex` | Wrappers |
| `{complexity,outline,detail,write-tests,write-code}-signals.txt` | `normalize-judge-signals` | `derive-complexity-level`, handoff-record |
| `finalize-state-<N>.json`, `finalize-binding-<N>.json`, `issue-close-outcome.json`, `session-close-gate.json`, `final-report-env.json` | Workers, `issue-close-write-outcome.js`, `capture-env.sh` | Close-family skills, `bin/render-final-report.js`, `bin/session-close-complete.js`, session-close-build-env |
| `cycle-archive/<N>/` | `hooks/workflow-state/cycle-state.js` (`CONTROL_FILES` owns which files move) when a re-init closes cycle `<N>` | Nobody automatically; kept as the closed cycle's evidence |
| `supervisor-state.json` | `hooks/lib/supervisor-state-writer/` | Supervisor agents, `bin/supervisor-*`, sweep-supervisor-state |
| `wi-checkpoint.json`, `wt-cleanup-active`, `workflow-init-aborted-*.md` | checkpoint.js, worktree-cleanup-marker.js, path-a-label-and-board.sh | The same modules, workflow-init |
| `risk-signal.json`, `progress-pressure.json` | control-sidecar.js (`recordRiskSignal`; the progress request, `recordCompaction`, `bin/progress-file`) | progress-pressure.js, risk-signal.js, progress-nudge.js ([progress-file.md](progress-file.md#state-file)) |
| `handoff.md`, `handoff-{risk,pressure,flush-mark}.json` (kind `legacy-handoff`) | Nobody since #2652; the state handoff records live in the state file ([state-handoff-record.md](state-handoff-record.md)) | The state handoff reader reads a leftover `handoff.md` during the migration; the JSON files are read by nobody |
| `companion-precheck.json` | `precheck-companions/worker.sh` (removes the previous one first, then temp file + rename) | clarify-intent, which matches its `run_id` ([companion-extraction.md](companion-extraction.md)) |
| `pm-destination.json` (in `<first_session_id>.control/`, shared by the chain) | `bin/lib/pm-destination.js`, when the user picks one of several PMs | `bin/pm-destination`, the plan-stage audit route ([cross-session-messaging.md](../cross-session-messaging.md) §7) |
| `intent-scan-block.txt`, `guard-attempt.tmp` | clarify-commit-scope.sh, clarify-guard-loop.sh | clarify-intent |
| `calibration-asked.txt` | `skills/run-tests/scripts/mark-calibration-asked.sh` (before the dialog), `answer-calibration.sh` | `probe-calibration.sh` |
| `sweep-plans-gate.tsv` | `bin/sweep-plans/gate-artifact.js` (pass 1 of `--include-plan-and-user-requested`) | The same script in pass 2, which consumes it |
| `prompt-turn.json` | `hooks/user-prompt-submit-turn-id.js` via `hooks/lib/prompt-turn-id.js` (unlink, then temp file + rename, once per user prompt) | `hooks/show-plan-link.js` (plan-sync's turn commit, [plan-sync/turn-commit.md](plan-sync/turn-commit.md)) |
| `issue-title.json` (in `<first_session_id>.control/`, shared by the chain) | `hooks/user-prompt-submit-issue-title.js` (temp file + rename) | The same hook only (last emitted title, title and failure caches) |
| `plan-confirmed-<step>-<sha256>.md` (in `<first_session_id>.control/`, shared by the chain) | `hooks/workflow-state/plan-impact/confirm-capture.js`, when a plan version is confirmed (temp file + rename) | `bin/workflow/lib/plan-impact/plan-diff.js` ([plan-impact-judgment.md](plan-impact-judgment.md)) |
| `plan-impact-input-<key>.md`, `plan-impact-changes.md` | `bin/workflow/plan-impact input`; `next-step` while a plan change is being fixed | The `plan-impact-judge` agent; the main conversation |

Named exceptions:

- The sid-less `cache/` lives at `<WORKFLOW_STATE_DIR>/cache/`.
- Sid-less worker logs live at `<WORKFLOW_STATE_DIR>/worker-logs/` (see "Worker logs").
- The sid-less `codex-context-built/` holds one empty file per live `build-codex-context` output, named by the sha256 of its bytes; `review-plan-codex` splits a `<fmt>-codex-context.md` by its section markers only when that record exists, so a same-named file from anywhere else stays untrusted text (#2814). Owner: `bin/lib/codex-context-marker.sh`.
- The sid-less `sweep-issues/<owner>__<repo>/` holds the candidates and the last verification dates of `/sweep-issues` (`state.json`, `candidates/<N>.json`, `surveys/<id>.moves.tsv`, `store.lock`), so a candidate outlives the session that found it. Only `bin/sweep-issues/pipeline.js` writes it, and no sweep removes it.
- The sid-less file `codex-usage-limit` holds the recorded Codex recovery time, shared by every session ([codex-launch.md](codex-launch.md#the-usage-limit-record)).
- Never moved: `*.lock`, `*.tmp`, `*.migrating.*.tmp`, `.sg-*`, `.prev-*`. `guard-attempt.tmp` is a short-lived marker that expires in place (`MIGRATABLE_KINDS` excludes it).
- Never migrated from the plans dir: `worker-outcome` and `worker-ingested`, so a
  forged outcome placed there cannot be carried into the control dir (#2544).

## Resolving the state root

`hooks/workflow-state/state-io/state-root.js` owns the root (SSOT); shell and
prompts use `bin/workflow-state-dir --session <sid> | --global | --roots`.

- `WORKFLOW_STATE_DIR` set (the pin) → every session uses it. It must be
  absolute (an MSYS-style drive spelling is converted); a relative value is
  refused, as for `WORKFLOW_PLANS_DIR`, since it would follow each reader's cwd.
- Unset → `~/.workflow-state/`. `getStateRoot()` is the root for sid-less
  files (`cache/`); `getSessionStateDir(sid)` is the root for one session;
  `listStateRoots()` is every root a scan must cover (sweeps, zombie cleanup,
  active-session enumeration, guards); the legacy root is listed even when
  absent, and every caller reads it as empty then. A missing primary root
  still leaves the active-session enumeration incomplete (fail-closed).
- commit-push `gate.js` alone passes `envFallback: false`: its pin comes from
  `.env`, never from the parent process environment.

While the legacy root still exists, an unpinned session routes per the
migration below.

## Worker logs

Worker logs are neither plan artifacts nor gate inputs, so they stay out of
PLANS_DIR, which syncs to the plans repository and has no retention for them (#2558).

- Location: `<sid>.control/<stamp>-<label>` when the run has a session id, else
  `<state root>/worker-logs/<stamp>-<label>`. An invalid sid falls back
  to `worker-logs/`.
- The dispatcher (`writeContext` in `bin/worker-dispatch.js`) decides the
  directory once per run; workers never pick one. fsguard's `log-dir` write
  scope confines writes to it.
- When the final path component is a symlink or a non-directory, no log is
  written and the worker reports `(none)`; there is no fallback location.
- Name SSOT: `bin/worker-dispatch/worker-log.js` (`stamp`, labels) and
  `hooks/workflow-state/state-io/control-dir.js` (`WORKER_LOGS_DIRNAME`).
- Exception: issue-reconcile's `<stamp>-issue-reconcile-worker.jsonl` is a
  worklist its caller reads, so it stays in PLANS_DIR.

## Resolving a control path

Every reader and writer goes through one entry point:

- JS: `controlPath(sid, name, {forWrite})` in
  `hooks/workflow-state/state-io/control-dir.js`. A read never creates the
  directory; `forWrite` creates `<sid>.control/` but not the file. A symlinked
  or non-directory `<sid>.control` is refused.
- Shell and prompts: `bin/workflow-control-dir --session <sid> [--file <name>] [--for-write]`.
  Exit 2 is a bad sid or name, 3 a legacy file that could not be migrated
  (`ControlMigrationError`), 1 any other refusal. Review-loop wrappers turn any
  nonzero exit into the public exit 4 (`skills/_shared/codex-review-loop/exit-codes.md`).
- The session-facts block exposes the directory as `CONTROL_DIR`.

Readers that bypass the entry point are caught by the import allowlist test and
by the RC-4 lint below.

## Canonical writer CLIs

| Need | CLI |
|---|---|
| Accept residual HIGH after exit 6 | `bin/accept-exit6-residual --session <sid> --format <security-code\|security-plan\|test-review> --reason <text>` |
| Raise a planner risk signal | `bin/record-risk-signal --session <sid> --planner <outline\|detail> --reason <one line>` (write-once) |
| Publish a worker payload | `bin/worker-dispatch-payload --session <sid> --worker <name> [--seq <n>] --draft <path>` (write-once) |
| Record an empty issue-close outcome (a bag that already holds entries is kept) | `bin/issue-close-write-outcome.js --session <sid> --empty` |

## Guard classes

The Write/Edit/Bash guard (`hooks/block-clearance-token-write/`) sorts a write
target into three classes:

| Class | Target | `WORKFLOW=off` |
|---|---|---|
| (a) | Protected tokens and OFF markers (`.off-clearance`, any sentinel) | Still blocked |
| (b) `control-dir` | Anything under any state root, by spelling or through a symlink or junction (an unresolvable path counts as inside): control dirs, any session's `<sid>.json` and other sessions' files (#1814) | Allowed |
| (c) `plans-unregistered` | A PLANS_DIR entry that parses as control, ambiguous or unregistered | Allowed |

Reads are never judged. An unresolved sid is treated as `WORKFLOW=on`.
Detection expands `~`, `$HOME`, `$WORKFLOW_STATE_DIR`, `$WORKFLOW_PLANS_DIR`
and their `${X:-default}` forms (`hooks/lib/bash-write-targets/detection-expand.js`);
any other operator on a known alias fails closed.

Known limits: a PLANS_DIR write whose basename is fully dynamic is not blocked,
and an arbitrary variable that is unset at hook time is not expanded (#2233).

Accepted residual: the guard blocks writes under `WORKFLOW_STATE_DIR`, but deleting the directory root itself (e.g. `rm -rf` on it) is not detected — accepted because recovery rebuilds the state, unless `PROJECT_NFR` states a shared host or several users; there, an undetected removal could discard another user's session state.

Division of labor: enforce-worktree decides *which worktree* a write may land
in; this guard decides *which state directory* a file may land in. Neither
relaxes the other.

## Migration (temporary)

Existing sessions keep control files under PLANS_DIR until they migrate. The
code lives in `hooks/lib/temporary-migrations/control-dir-split/` with the
manual face `bin/migrate-control-dir --session <sid> | --all`.

- **Gate**: only names that parse as a `MIGRATABLE_KINDS` control kind for the
  owning sid move; unregistered, ambiguous, artifact, lock and tmp files stay.
- **Triggers**: SessionStart runs `migrateAll` with a 2 s budget; a directory
  scan cursor (`<wf>/.control-migration-cursor.json`) skips unchanged
  directories. `controlPath` migrates the requested file of its own session
  on demand. Other sessions wait out a 10-minute quiet period so a running
  flow is never moved under its feet.
- **Atomic per session**: every file is staged as `<name>.migrating.*.tmp`,
  then published exclusively (hard link, or `wx` open where links are not
  supported). Any fault unwinds the whole batch: no destination file remains
  and the sources stay byte-identical. Path strings inside JSON files are
  rewritten to the control directory.
- **Conflict**: an existing destination with different bytes wins; the legacy
  file stays and one line goes to `<wf>/control-migration.log`.
- **Fail closed**: a file that cannot be migrated raises
  `ControlMigrationError` on read (evidence resolvers answer "no evidence") and
  exit 3 / exit 4 on the CLI and wrappers. It never falls back to the legacy
  path. A reader that degrades this way prints one stderr line per file per
  process, so "no evidence" is never silent.
- **Legacy-argument shims**: `--out`, `--signals-file`, `--output-file`,
  `concern-ledger --plans-dir` and payload path fields are still accepted when
  the value equals the expected legacy basename; the real I/O always uses the
  derived path.
- **Isolation**: never run an in-development worktree's bins or hooks against
  the live `WORKFLOW_STATE_DIR` / `WORKFLOW_PLANS_DIR` — isolate both (and
  `HOME`) to temp dirs; agents invoked from a worktree use
  `$AGENTS_MAIN_ROOT/bin`. A worktree's migration would otherwise move live
  sessions while main's hooks still write the legacy paths.

Dependency: guard (c) must not be weakened while the migration code remains,
because it is what stops a stale prompt from recreating a legacy control file
the migration would then move.

Deletion: every piece is wrapped in
`BEGIN/END temporary: plans-dir control files -> workflow control dir migration`
blocks with the deletion condition "remove after 2026-12-28". The daily
sweep (`sweep.yml` job `stale-migration-issue`) opens a "Stale temporary migration blocks (>90 days)" issue when a block
outlives it (`bin/open-stale-migration-issue.sh`); that job fails loudly
rather than `|| true`.

## State-root migration (temporary)

The default root moved from `~/.claude/projects/workflow/` to
`~/.workflow-state/` (#2511). A session started before the move keeps writing
the legacy root until session close moves it; new sessions never touch it.

- **Routing (M1)**: a session is new once `<new>/<sid>.json` exists — the
  single commit point, cached per process. Otherwise a legacy `<sid>.json` or
  `<sid>.control/` keeps it on the legacy root; anything else is new. A new
  `<sid>.control/` or `<sid>.instructions-loaded/` alone never decides, so a
  half-published move or an early receipt cannot split a session.
- **Re-acquire after lock**: the workflow-state lock (`withStateLock(sid)`)
  and the supervisor-state lock (`withSessionStateLock(sid)`) re-resolve the
  path right after acquiring; on a change they release and retry on the new
  root (at most twice), so a whole read-modify-write runs under one root.
- **Move**: `bin/session-close-complete.js` (`/session-close` SC-9) runs
  `bin/state-dir-relocation move --session <sid>` under both locks. Entries
  are copied to a work dir, embedded legacy paths rewritten, then renamed in
  with `<sid>.json` last. A failure before that rename leaves the legacy root
  authoritative; the next move clears the leftovers. Still under the locks,
  legacy files changed, added or removed since the copy are carried across,
  then the legacy entries go. A session's entries are only the
  `<sid>.<suffix>` / `<sid>-<suffix>` names whose suffix is on the owned-suffix
  whitelist in `state-dir-relocation/legacy.js` (plus their transient tails), so
  neither `<sid>-other` nor a dotted `<sid>.peer` session is ever taken, and a sid
  shaped like another session's entry name is refused. The one-shot OFF-clearance
  token and claim are dropped from legacy, not migrated: an unlocked consumer could
  otherwise spend the legacy token and leave the copy as a second grant (fails
  closed; re-mint if needed). A small lock-free check-then-write race against
  unlocked marker writers remains in the post-commit reconcile (`reconcile.js`).
  Output is one stdout line
  (`RELOCATED` / `RELOCATE_SKIPPED` / `RELOCATE_FAILED`); a failure is
  reported to the supervisor once per session.
- **Deletion**: `bin/state-dir-relocation remaining` exits 0 when no legacy
  `<sid>.json` or `<sid>.control` is left (any sid shape). Then delete the
  `BEGIN/END temporary: ~/.claude/projects/workflow -> ~/.workflow-state migration`
  blocks in `state-root.js`, `state-lock.js` and `supervisor-state-writer/lock.js`,
  `hooks/lib/temporary-migrations/state-dir-relocation/`,
  `bin/state-dir-relocation`, `skills/session-close/scripts/relocate-session-state.sh`
  with its call in `bin/session-close-complete.js`, and this section.

## RC-4 lint

`bin/check-plans-artifacts` runs in CI (`migration-blocks-audit.yml`) and in the
pre-commit gate.

- `--source` scans `skills agents bin hooks rules docs` for a PLANS-dir token
  joined with a sid token and a literal remainder. Control, ambiguous and
  unregistered remainders are errors; only artifacts pass. Exceptions live in
  the data file's `sourceLintExceptions`, each with a mandatory reason; an
  unused exception is an error.
- Kinds and exceptions come from the data file in the tree being judged, so a
  PR can register a name and use it in the same commit. Only a tree without the
  data file falls back to the checker's own table; a data file that is present
  but unreadable or malformed exits 2.
- `--dir <path>` classifies a real directory for investigation: control and
  ambiguous entries are errors, unregistered ones warnings. CI never runs it.

## Schema-version field names

A persisted file's version field is part of its on-disk data contract, so
renaming it needs a migration. Rule:

- A new persisted file names its version field `schema_version`.
- An existing file keeps its current field name; rename it to `schema_version`
  only inside a migration that already rewrites that file.

| File | Field |
|---|---|
| `bin/worker-dispatch/workers/issue-close-finalize/state.js` | `schema_version` |
| `bin/github-issues/migration/state.sh` | `schema_version` |
| `hooks/lib/state-handoff-record/legacy-handoff-md.js` (reads the legacy `handoff.md` only) | `handoff_schema_version` |
| `hooks/lib/mechanism-failure.js` | `version` |
| `hooks/workflow-state/state-io/core.js` | `version` |

## Cleanup

- `zombie-cleanup` removes `<wf>/<sid>.control/` when `<sid>.json` is gone and
  the newest file inside is older than 30 days (migration preserves mtimes, so
  this never shortens the PLANS_DIR retention), and any `*.tmp` inside it
  (including `*.migrating.*.tmp`) after 24 hours. A worker log written after
  the session ended counts as the newest file, so it restarts the 30 days.
- `zombie-cleanup` judges `<wf>/<sid>.json` state files by 30 days since their
  last activity (`STATE_RETENTION_DAYS`, equal to the control-dir retention,
  because the state file holds the state handoff records); markers keep 7 days.
  It deletes only a file whose stem has the session id form and whose raw
  parse has the session state shape (a string `session_id`, plus an `events`
  array or a `steps` object). A `.json` of another shape, such as a completion
  record directly under the state root (`pm-id-migration.json`,
  `tracker-pm-field-kept.json`), cannot be judged, so it is kept and never
  cleaned up automatically. Before #3205 the sweep read such a record as an
  expired state and deleted it, so `/migrate` asked for the migration again. A
  `.json` whose stem is not a session id (a sidecar such as
  `<sid>.presentation-state-<member>.json` of `hooks/lib/presentation-state.js`, #2935) is never read as state: it is kept
  while `<owner>.json` exists (owner = the stem before the first dot), and
  removed after 30 days by mtime otherwise. A record meant to last therefore
  keeps a dot out of its name: with a dot it falls under this mtime rule.
- `zombie-cleanup` removes regular files directly under `<wf>/worker-logs/`
  older than 30 days. It uses `lstat`: a symlinked `worker-logs` or entry is
  never followed, and subdirectories and the directory itself are kept.
- `sweep-plans.sh` handles PLANS_DIR artifacts only, by each kind's registry retention class: `non-plan` is deleted by default, `plan` and `user-requested` only through `/sweep-plans --include-plan-and-user-requested` after approval, and a name matching no kind or several readings (`unknown`) is kept; as a named exception, an empty-prefix name on the #847 allowlist is classified by kind too; `sweep-worktrees` and session-close never delete a control directory.
