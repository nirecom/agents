# Glossary — internal terms
<!-- lang-check: ignore -->

Terms the user never sees but many components reference as design concepts.
Entry criteria and form: [rules/docs/glossary.md](../../rules/docs/glossary.md).

### auto user-input risk level
- **Definition**: The risk of Jev answering a user input (clarifications or tool approvals, one shared scale) on the user's behalf: `high` when the input asks for approval, consent, a destructive or publishing act, a gate, or a recovery choice, else `low`; an unknown level counts as `high`.
  Which answerer each level gets is set separately; today `low` may go to Jev and `high` always goes to the user.
- **Related**: [architecture/jev.md](../architecture/jev.md)

### boundary baseline
- **Definition**: boundary version vN を測るときに比較の基準とする vN-1 の統計。版を上げた時点で新しい boundary baseline に移る。run-tests-baseline と衝突するため、単独の baseline という語は使わない。
- **Related**: [architecture/claude-code/review-threat-metrics.md](../architecture/claude-code/review-threat-metrics.md)

### boundary version
- **Definition**: threat boundary の版。`## Threat boundary` 節に `Version: vN` として明示的に宣言する。v0 は threat boundary が存在しなかった期間を指す。threat boundary の意味を変える編集のたびに上げる。
- **Related**: [skills/_shared/review-criteria.md](../../skills/_shared/review-criteria.md)

### comparison side
- **Definition**: `bin/run-tests-baseline` は、失敗した test file を branch と merge base でそれぞれ単独に再実行し、2 つの結果を比べる。comparison side は、この比較の片方（branch side か merge base side）を指す。
- **Related**: [architecture/claude-code/run-tests-baseline-decide-shadow.md](../architecture/claude-code/run-tests-baseline-decide-shadow.md)

### comparison side result
- **Definition**: 1 つの comparison side で test file 1 本を単独に再実行した結果の事実。verdict、termination、終了コード、hit の種別を持つ。comparison side ごとの読み方（中断、ambiguous など）は持たない。
- **Related**: [architecture/claude-code/run-tests-baseline-decide-shadow.md](../architecture/claude-code/run-tests-baseline-decide-shadow.md)

### concern journal
- **Definition**: reviewer が出した全指摘を、収束した分も threat boundary の外とした分も含めて消さずに残す append-only の記録 (`<fmt>-concern-journal.tsv`)。各行に boundary version を持つ。
- **Related**: [skills/_shared/concern-ledger.md](../../skills/_shared/concern-ledger.md)

### delivery operation

- **Definition**: The hard-to-undo act of landing the change on the default branch — a PR merge or a direct commit and push — performed by `/merge-to-main` right after the USER_VERIFIED confirmation.
- **Related**: [skills/merge-to-main/SKILL.md](../../skills/merge-to-main/SKILL.md)

### dialog ID
- **Definition**: A language-independent identifier of a dialog, written on its SKILL.md procedure line and passed as the AskUserQuestion `metadata.source`; the hook-side classification table assigns each dialog ID one auto user-input risk level.
- **Related**: [architecture/jev.md](../architecture/jev.md)

### first_session_id

- **Definition**: The session id of the first generation of a session chain; it names session-progress.md and the plans.
- **Related**: [architecture/claude-code/progress-file.md](../architecture/claude-code/progress-file.md)

### GATE_ACTION

- **Definition**: The closed-vocabulary confirm gate verdict `next-step --gate` prints: `proceed`, `ask`, `present-and-stop`, `audit-wait`, `audit-block`, or `none`.
  Plan steps meet `audit-wait` and `audit-block` while the pre-confirm audit runs or blocks; skills follow it verbatim and never branch on the display-only `GATE_CONFIRM_<X>` line.
- **Related**: [architecture/claude-code/workflow-runtime.md](../architecture/claude-code/workflow-runtime.md)

### identifier context
- **Definition**: A context the glossary drift check treats as an identifier — a code span, a word next to `_ = $ { }`, a run of uppercase words, or a fixed-form line or fixed-schema heading such as a Tags line; it is matched against identifier spellings only.
- **Related**: [architecture/claude-code/glossary-check/matching-rules.md](../architecture/claude-code/glossary-check/matching-rules.md)

### in-skill step

- **Definition**: An ID-labelled line of a skill's Procedure (`CI-3`, `WI-10`, …); it is not a workflow step, and its heading carries the ID alone.
- **Related**: [rules/prompt.md](../../rules/prompt.md)

### IR

- **Definition**: The intermediate representation that `hooks/lib/command-ir/` builds by parsing a Bash command string.
  Hooks judge a command through this structure instead of matching the raw text with regular expressions.
- **Related**: [architecture/claude-code/shell-command-parsing.md](../architecture/claude-code/shell-command-parsing.md)

### Jev input

- **Definition**: The text sent to Jev as its state for one judgment: a stage's sections, packed within a budget, and the names of the source copies.
  The two-stage judge's query builds it, and the backup subagent reads it first.
- **Related**: [architecture/jev/two-stage-broker.md](../architecture/jev/two-stage-broker.md)

### ListAgents ref

- **Definition**: The 6-character bracket ListAgents appends after a name when it shows a session; unlike the session-name suffix it is not part of the session id, and it must never be copied into a title.
- **Related**: [architecture/cross-session-messaging.md](../architecture/cross-session-messaging.md)

### nightly install marker
- **Definition**: The file the nightly jobs installer writes when it registers the task successfully. The QCD-KPI injection reads it to tell "not installed" from "installed".
- **Related**: [qcd-kpi.md](../architecture/claude-code/qcd-kpi.md#nightly-runner)

### peer address record

- **Definition**: The pairing of a session id with that session's own messaging receive address, written by a SessionStart hook; only the latest record per session id is valid.
- **Related**: [architecture/cross-session-messaging/destination-resolution.md](../architecture/cross-session-messaging/destination-resolution.md)

### peer ref ledger

- **Definition**: The table of session id to ListAgents ref, written by the PostToolUse hook of ListAgents; a row counts only when it was written after that session's latest SessionStart.
- **Related**: [architecture/cross-session-messaging/destination-resolution.md](../architecture/cross-session-messaging/destination-resolution.md)

### plan presentation turn
- **Definition**: The turn in which the model presents a plan (intent, outline, or detail) for approval, after its review loop and pre-confirm audit have finished and `next-step --gate` returned ask or proceed; its text block ends with the plan-link line (on a gate-OFF proceed, the summary carries it once).
  A turn that only writes or revises a plan, or waits for a review or audit, is not one; on ask, the echo of the step's CONFIRM_* flag follows that text block in the same turn when the Stop hook prompts for it, or else after the user replies, and reaches the dialog only when a link-closed presentation was recorded.
- **Related**: [architecture/claude-code/workflow.md](../architecture/claude-code/workflow.md)

### plan step
- **Definition**: One of the three workflow steps intent, outline, and detail; an earlier plan step takes priority over a later one.
- **Related**: [skills/_shared/priority-hierarchy.md](../../skills/_shared/priority-hierarchy.md)

### post boundary
- **Definition**: #2020 の title にある threat model の境界 (threat boundary) のもとで出たレビュー結果。boundary version v1 以降のいずれかの版に属する。
- **Related**: [architecture/claude-code/review-threat-metrics.md](../architecture/claude-code/review-threat-metrics.md)

### pre boundary
- **Definition**: #2020 の title にある threat model の境界 (threat boundary) が導入される前、つまり boundary version v0 の期間のレビュー結果。
- **Related**: [architecture/claude-code/review-threat-metrics.md](../architecture/claude-code/review-threat-metrics.md)

### pre-commit section marker

- **Definition**: A fixed-form output line by which pre-commit marks entering a section of its checks.
- **Related**: [architecture/claude-code/worker-dispatch/commit-push.md](../architecture/claude-code/worker-dispatch/commit-push.md)

### presentation receipt

- **Definition**: The record the Stop hook writes when a turn closes on the link line of a plan or a pull request: the link shown and the identity of what was shown, a plan content hash or a head commit.
  The approval checkpoint lets the echo reach the dialog only while that identity still matches and spends it; it proves the user was shown the artifact, and is not an approval.
- **Related**: [architecture/claude-code/settings/hooks.md](../architecture/claude-code/settings/hooks.md)

### prior-step decision
- **Definition**: A decision made in an earlier plan step; a later plan step may not add to, relax, remove, or reinterpret it.
- **Related**: [skills/_shared/priority-hierarchy.md](../../skills/_shared/priority-hierarchy.md)

### prose context
- **Definition**: Any context the glossary drift check does not treat as an identifier context; it is matched against prose terms, accepting only plurals and heading-line capitalization as the same term.
- **Related**: [architecture/claude-code/glossary-check/matching-rules.md](../architecture/claude-code/glossary-check/matching-rules.md)

### rejected concern record
- **Definition**: `*-concern-carrier.md` に残る REJECTED 行。reviewer が出し、収束時に却下された concern の本文と却下理由を残す。ファイル名は変えない。
- **Related**: [skills/_shared/concern-ledger.md](../../skills/_shared/concern-ledger.md)

### review criteria
- **Definition**: The review rules shared by the four plan review formats, code review, and the CC fallback reviewers: scope, coverage, the reporting minimum, severity definitions, and NFR (non-functional requirement) compliance, kept in one place.
- **Related**: [skills/_shared/review-criteria.md](../../skills/_shared/review-criteria.md)

### review round

- **Definition**: One reviewer run of the shared codex review loop, numbered from the review record; CAP=2 is the total ceiling on rounds, with no extension round.
- **Related**: [skills/_shared/codex-review-loop.md](../../skills/_shared/codex-review-loop.md)

### SCRIPT_CHECKOUT_ROOT

- **Definition**: The checkout (main or linked worktree) holding the script currently running; each file assigns it once from its own path to find sibling code, never as an environment variable.
- **Related**: [architecture/claude-code/root-names.md](../architecture/claude-code/root-names.md)

### section heading
- **Definition**: A markdown heading of a plan or context file, such as `## Issues`, that tells the reader what the section is.
- **Related**: [architecture/claude-code/state-dirs.md](../architecture/claude-code/state-dirs.md)

### session chain

- **Definition**: The sequence of sessions formed when work outgrows one session and each next session resumes the previous one with `--from`; its head is the first generation.
- **Related**: [architecture/claude-code/progress-file.md](../architecture/claude-code/progress-file.md)

### session-downstream

- **Definition**: The session that takes over: the generation that resumed another with `--from`.
- **Related**: [architecture/claude-code/session-id-resolution.md](../architecture/claude-code/session-id-resolution.md#session-inheritance-identifiers)

### session-upstream

- **Definition**: The session handed over from: the generation that `--from` resumes.
- **Related**: [architecture/claude-code/session-id-resolution.md](../architecture/claude-code/session-id-resolution.md#session-inheritance-identifiers)

### state handoff reader

- **Definition**: The code that reads a given session's state handoff records and returns them in time order: the session-downstream reads the session-upstream's records for `/resume-session --from` and `--list`, and the supervisor codex input reads its own session's.
  During the migration it also reads that session's legacy handoff.md, inside Migration Code Blocks.
- **Related**: [architecture/claude-code/state-handoff-record.md](../architecture/claude-code/state-handoff-record.md)

### step table

- **Definition**: The single source of the step order, which workflow steps each deliverable type requires, which delivery path drops a step, and each step's commit-gate attribute.
- **Related**: [architecture/claude-code/workflow.md](../architecture/claude-code/workflow.md#the-step-table-deliverable-type-x-pm-type)

### TARGET_CHECKOUT_ROOT

- **Definition**: The checkout (main or linked worktree) of the repository a tool operates on, named by the caller; an ordinary variable, never an environment variable.
- **Related**: [architecture/claude-code/root-names.md](../architecture/claude-code/root-names.md)

### TARGET_MAIN_ROOT

- **Definition**: The main worktree of the repository a tool operates on, which need not be the agents repository; an ordinary variable, never an environment variable.
- **Related**: [architecture/claude-code/root-names.md](../architecture/claude-code/root-names.md)

### test case reader
- **Definition**: The per-language part that reads one test file and returns one record per case (name, target, line range, malformed reason); the sweep, the checks, and the retire judgment get these records through the common window, which adds each case's deps.
- **Related**: [architecture/claude-code/test-language-registry.md](../architecture/claude-code/test-language-registry.md)

### threat boundary
- **Definition**: review criteria に置く既定の threat model 境界。どの脅威の起点をスコープ内・スコープ外とするか、指摘に求める経路、対策の向きを定め、codex と CC fallback reviewer の両方に同じ内容で届く。
- **Related**: [skills/_shared/review-criteria.md](../../skills/_shared/review-criteria.md)

### user course correction
- **Definition**: A user statement of a fact missing from, or contradicting, an approved earlier plan that redirects the work; a CLI copies it from the transcript into a record kept outside the plan body, so the approval hash does not change.
- **Related**: [skills/_shared/priority-hierarchy/core.md](../../skills/_shared/priority-hierarchy/core.md)

### 採用条件
- **Definition**: The conditions that decide whether an LLM-added review concern, test demand or work item may be adopted. Used when reporting concerns, filing issues, starting work and rejecting.
- **Related**: [review-criteria.md](../../skills/_shared/review-criteria.md)
