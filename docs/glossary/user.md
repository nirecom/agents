# Glossary — user terms
<!-- lang-check: ignore -->

Terms the user sees directly: skill names, `.env` settings, sentinels, workflow steps, and confirmation dialogs.
Entry criteria and form: [rules/docs/glossary.md](../../rules/docs/glossary.md).

### AGENTS_MAIN_ROOT

- **Definition**: The environment variable naming the main worktree of the agents repository, where the user's configuration (`.env`, private-info lists) is read from.
  It is exported by the shell profile and never used to locate code.
- **Related**: [architecture/claude-code/root-names.md](../architecture/claude-code/root-names.md)

### confirm gate

- **Definition**: A per-step user-confirmation point switched by a `CONFIRM_*` flag (intent, outline, detail, tests, code, docs, worktree).
- **Related**: [skills/_shared/confirm-plan.md](../../skills/_shared/confirm-plan.md)

### cron jobs

- **Definition**: The jobs an OS timer starts at set times, such as the QCD-KPI measurement and the test debt audit.
  The name covers every kind of timer: Task Scheduler, launchd, systemd and crontab.
- **Related**: [cron-jobs.md](../architecture/claude-code/cron-jobs.md)

### deliverable type

- **Definition**: What a session builds, `wf-code` or `wf-meta`, recorded in the state field `deliverable_type`.
  It picks the column of the step table that says which workflow steps are required or skipped.
- **Related**: [architecture/claude-code/workflow.md](../architecture/claude-code/workflow.md#the-step-table-deliverable-type-x-pm-type)

### delivery path

- **Definition**: Where a session ships, set by `ENFORCE_WORKTREE` rather than chosen: `pull_request` (merged through a PR) or `direct` (commit and push to the default branch).
  It only drops workflow steps; it never reorders them.
- **Related**: [architecture/claude-code/workflow.md](../architecture/claude-code/workflow.md)

### detail plan
- **Definition**: The file-level implementation plan made from the approved approach; produced by `/make-detail-plan` after outline. The workflow step that produces it goes by the same name.
- **Short forms**: `detail`
- **Related**: [skills/make-detail-plan/SKILL.md](../../skills/make-detail-plan/SKILL.md)

### fixed assignment

- **Definition**: An issue the user assigns to a PM session as a fixed part of its charge.
- **Related**: [architecture/cross-session-messaging.md](../architecture/cross-session-messaging.md)

### implementation step
- **Definition**: A workflow step after detail, where the approved plan is implemented, tested, and released.
- **Related**: [workflow.md](../architecture/claude-code/workflow.md)

### intent plan
- **Definition**: The scope, motivation, and non-goals that `/clarify-intent` settles with the user; the agreed baseline every later plan starts from.
- **Short forms**: `intent`
- **Related**: [skills/clarify-intent/SKILL.md](../../skills/clarify-intent/SKILL.md)

### issue sequence table

- **Definition**: The table a PM session keeps of the order in which to start the issues in its scope: one table per group of issues whose start order constrains each other, each table a row of waves, each wave the issues that can start together.
  The PM updates it on its own judgment through `bin/pm-state set-sequence`.
- **Related**: [skills/pm-init/SKILL.md](../../skills/pm-init/SKILL.md)

### Jev

- **Definition**: The third-party typed classifier from TypeSafe AI that returns one probability per yes/no question; with `JEV=on` it makes several automatic judgments in this repository.
- **Related**: [architecture/jev.md](../architecture/jev.md)

### JEV_AUTO_CLARIFICATIONS
- **Definition**: The `.env` switch that lets Jev answer clarifications, the AskUserQuestion dialogs, on the user's behalf; Jev answers only a dialog whose auto user-input risk level is `low`, so approval dialogs (`high`) always reach the user.
  With `off`, every AskUserQuestion reaches the user while other Jev judgments keep running; tool approvals are covered by `JEV_AUTO_TOOL_APPROVALS` instead.
- **Related**: [architecture/jev.md](../architecture/jev.md)

### JEV_AUTO_CONTINUE
- **Definition**: Stop 時に Jev が判断して turn を続けさせる仕組みの `.env` switch。`off` にすると、停止のたびの Jev への問い合わせ (作業を残した停止の判定と、文章の質問で終わる停止の検出) を送らず、ほかの Jev 判定は動き続ける。
- **Related**: [architecture/jev.md](../architecture/jev.md)

### JEV_AUTO_TOOL_APPROVALS
- **Definition**: The `.env` switch that lets Jev answer tool approvals, the permission prompts for tool calls no permission rule or mode allows, on the user's behalf; Jev answers only a call whose auto user-input risk level is `low`.
  With `off`, every tool approval reaches the user; the switch is not implemented yet.
- **Related**: [architecture/jev.md](../architecture/jev.md)

### light detail
- **Definition**: approach が 1 通りで未決の判断が残るときに、通常の detail の代わりに走る detail step の形。未決の判断と、その決定と理由だけを書き、review と `CONFIRM_DETAIL` を通る。
- **Related**: [skills/make-detail-plan/SKILL.md](../../skills/make-detail-plan/SKILL.md)

### meta issue
- **Definition**: A planning or architecture GitHub issue with no implementation, marked by a `Group:` title prefix and the `meta` label; its sub-issues carry the work.
- **Short forms**: `meta`
- **Related**: [rules/github-issues.md](../../rules/github-issues.md)

### outline plan
- **Definition**: The plan that selects one high-level approach, listing rejected alternatives only when a viable one exists; produced by `/make-outline-plan` between intent and detail. The workflow step that produces it goes by the same name.
- **Short forms**: `outline`
- **Related**: [skills/make-outline-plan/SKILL.md](../../skills/make-outline-plan/SKILL.md)

### plan artifact name

- **Definition**: The name of a plan step's file, `intent`, `outline`, or `detail`; the user meets it in plan file names and plan-link lines, while CLIs and gates take the step name.
- **Related**: [architecture/claude-code/plan-sync.md](../architecture/claude-code/plan-sync.md)

### plan-sync

- **Definition**: The mechanism that pushes each final plan file to a private GitHub or GitLab remote, so a response can carry a plan link readable from a phone or browser.
  `bin/plan-link` prints a session's plan-link line.
- **Related**: [architecture/claude-code/plan-sync.md](../architecture/claude-code/plan-sync.md)

### PM dashboard
- **Definition**: The display in which a PM session shows the user its issue sequence table: one table per wave, with each issue's status worked out at display time and never saved.
- **Short forms**: `dashboard`
- **Related**: [architecture/claude-code/pm-progress.md](../architecture/claude-code/pm-progress.md)

### PM id

- **Definition**: The internal id `/pm-init` assigns to a PM session automatically; it never changes and is never reused.
  The PM state, the mailbox and the owner lookup identify a PM by its PM id.
- **Related**: [skills/pm-init/SKILL.md](../../skills/pm-init/SKILL.md)

### PM name

- **Definition**: The changeable display name the user gives a PM session, written with letters, digits and `-`; it is unique case-insensitively among the unfinished PMs on one PC, and free for another PM once its PM ends.
  It appears as `<name>:` right after the session name's head, `[PML2]` while the PM is a PML2 and `[PM]` otherwise.
- **Related**: [skills/pm-init/SKILL.md](../../skills/pm-init/SKILL.md)

### PM session

- **Definition**: A session started with `/pm-init` under a PM name that holds an assigned issue list and an issue sequence table and implements nothing itself; it runs no workflow and has no session-close.
  A different concept from the PM type.
- **Related**: [skills/pm-init/SKILL.md](../../skills/pm-init/SKILL.md)

### PM supervisor

- **Definition**: The whole mechanism that oversees several workflow sessions issue by issue; a PM session plays that role.
- **Related**: [architecture/cross-session-messaging.md](../architecture/cross-session-messaging.md)

### PM type

- **Definition**: How a session proceeds (project management type): `waterfall` (step order enforced), `off` (the `WORKFLOW_OFF` marker), or `agile` (planned, not implemented).
  Chosen in intent and never switched mid-session; orthogonal to the deliverable type, and unrelated to a PM session.
- **Related**: [architecture/claude-code/workflow.md](../architecture/claude-code/workflow.md#the-step-table-deliverable-type-x-pm-type)

### pm-spawn

- **Definition**: The skill and terminal command that start a PM session under a given PM name as a separate, independent session. Only the user can run it, and the role of the session that ran it does not change.
- **Related**: [session-spawn.md](../session-spawn.md)

### PML1

- **Definition**: PM level 1, the default level of a PM session.
- **Related**: [architecture/cross-session-messaging.md](../architecture/cross-session-messaging.md)

### PML2

- **Definition**: PM level 2, at most one PM session per repo, ranking above every PML1 on that repo's issues; the user sets it with `/pm-promote`.
- **Related**: [architecture/cross-session-messaging/pm-level.md](../architecture/cross-session-messaging/pm-level.md)

### pre-implementation step
- **Definition**: A workflow step from `workflow_init` through detail, where what to build and how is decided.
- **Related**: [workflow.md](../architecture/claude-code/workflow.md)

### QCD fixer session
- **Definition**: A workflow session that PML2 assigns to fix a QCD-KPI that crossed its QCD-KPI threshold.
- **Related**: [architecture/claude-code/qcd-kpi.md](../architecture/claude-code/qcd-kpi.md#fixer-reservations)

### QCD max fixer sessions
- **Definition**: The upper bound on the number of QCD fixer sessions that may be newly assigned now: `MAX_SESSIONS_PER_HOST` minus the live workflow sessions, the weighted number of PM sessions, and the QCD fixer sessions already assigned but not yet live.
- **Related**: [architecture/claude-code/qcd-kpi.md](../architecture/claude-code/qcd-kpi.md#injection)

### QCD-KPI

- **Definition**: An indicator of the quality, cost or delivery of the agents workflow, defined in a QCD-KPI set and measured by the cron jobs; more are added over time, and aggregates such as `bin/step-durations` output count as QCD-KPI too.
  A PM session sees the ones that crossed their QCD-KPI threshold in its injected QCD-KPI block.
- **Related**: [architecture/claude-code/qcd-kpi.md](../architecture/claude-code/qcd-kpi.md)

### QCD-KPI backfill
- **Definition**: Restoring the daily values of QCD-KPI as many days back as asked, filling missed days and keeping them in a log.
- **Related**: [architecture/claude-code/qcd-kpi/daily-series.md](../architecture/claude-code/qcd-kpi/daily-series.md#backfill)

### QCD-KPI baseline

- **Definition**: The reference value a ratio term of a QCD-KPI threshold is measured against; per QCD-KPI the QCD-KPI set fixes it or lets it follow the value in the good direction only, and the QCD-KPI ledger keeps it.
- **Related**: [architecture/claude-code/qcd-kpi.md](../architecture/claude-code/qcd-kpi.md#qcd-kpi-baseline)

### QCD-KPI ledger

- **Definition**: The append-only record where `bin/qcd-kpi` writes one row per QCD-KPI per measurement, carrying the id, the QCD-KPI set version and the definition hash.
  Readers follow an id across set versions; a change of the hash only marks where the definition changed.
- **Related**: [architecture/claude-code/qcd-kpi.md](../architecture/claude-code/qcd-kpi.md#qcd-kpi-ledger)

### QCD-KPI set

- **Definition**: A versioned collection of QCD-KPI definitions holding, per QCD-KPI, its definition, unit, judgment method, QCD-KPI threshold and owning PM; `bin/qcd-kpi` and the PM injection read it.
- **Related**: [architecture/claude-code/qcd-kpi.md](../architecture/claude-code/qcd-kpi.md#qcd-kpi-set)

### QCD-KPI spike
- **Definition**: A sudden rise or fall in which a daily value goes beyond the control limits of an XmR control chart, separate from crossing WARN or HARD.
- **Related**: [architecture/claude-code/qcd-kpi/daily-series.md](../architecture/claude-code/qcd-kpi/daily-series.md#spike-detection)

### QCD-KPI threshold

- **Definition**: The two lines of one QCD-KPI: WARN asks for action (Actions to take) and HARD makes the countermeasure the top priority. A line is crossed when any one of its terms is crossed, and `.env` can override it.
- **Related**: [architecture/claude-code/qcd-kpi.md](../architecture/claude-code/qcd-kpi.md#judgment)

### real-Claude test
- **Definition**: A test that starts a real Claude session and checks its answer or behavior; the test selection, the launch helpers and QCD-KPI C-RCT use the term.
- **Related**: [architecture/claude-code/e2e-testing.md](../architecture/claude-code/e2e-testing.md)

### repo primary host

- **Definition**: The one PC that takes on work a repo needs done on a single machine, such as cron jobs.
  It is the PC named in the repo's single shared record, chosen from the PCs that have a PM of that repo.
- **Related**: [cron-jobs.md](../architecture/claude-code/cron-jobs.md#which-pc-is-the-repo-primary-host)

### reset allowance
- **Definition**: The number of `RESET_FROM` sentinels a session may still run without a permission prompt; it starts at 2, drops by 1 for each reset the hook allows, and returns to 2 when the user approves a reset to a pre-implementation step.
- **Related**: [hooks.md](../architecture/claude-code/settings/hooks.md)

### retired postfix

- **Definition**: The `-retired` added inside the level head of a session name once that session is no longer a PM, as in `[PM-retired]` or `[PML2-retired]`; it keeps the last level, never equals an active head, drops when the session becomes a PM again, and is display only, never used to judge a role.
- **Related**: [architecture/cross-session-messaging.md](../architecture/cross-session-messaging.md)

### RTK

- **Definition**: Rust Token Killer, a third-party CLI that compresses Bash command output to cut LLM input tokens; enabled with `RTK=on`.
- **Related**: [architecture/rtk.md](../architecture/rtk.md)

### session wait state

- **Definition**: The state that a workflow session is stopped waiting for a preceding issue to complete; the user meets it in the session title and the PM injection.
- **Related**: [architecture/claude-code/session-wait.md](../architecture/claude-code/session-wait.md)

### session-name suffix

- **Definition**: The `sid-` mark and the first 8 characters of the session id at the end of a session name; part of the title, kept even through `/rename`.
- **Related**: [architecture/cross-session-messaging.md](../architecture/cross-session-messaging.md)

### short form

- **Definition**: A shortened spelling of a glossary term, declared in the entry's `Short forms` line and made of some of the term's words; it is read as the term only where the context means the term's concept.
- **Related**: [rules/docs/glossary.md](../../rules/docs/glossary.md)

### stale test review

- **Definition**: After write_code, the review_tests verdict goes stale and review_tests returns to pending on its own, formerly called reopen; it happens only when a test file or the detail plan changed.
- **Related**: [rules/test.md](../../rules/test.md)

### state handoff record

- **Definition**: An event that hooks and skill procedures append to the workflow state for session hand-over — a compaction, a gate block, a supervisor verdict, or a procedure result; `/resume-session` and the supervisor codex engine read it.
  The main conversation's own facts go to session-progress.md instead.
- **Related**: [architecture/claude-code/state-handoff-record.md](../architecture/claude-code/state-handoff-record.md)

### step reentry

- **Definition**: A step runs once more: a complete step returns to pending, or a plan step redoes itself after an audit BLOCK.
  When one step's reentries reach the limit, the next run asks the user first.
- **Related**: [architecture/claude-code/workflow.md](../architecture/claude-code/workflow.md)

### temporary assignment

- **Definition**: An issue a PM session takes into its own charge provisionally.
- **Related**: [architecture/cross-session-messaging.md](../architecture/cross-session-messaging.md)

### test-lang-exception
- **Definition**: A value in a test file's `# Tags:` line (`text-only`, `symmetry`, or `e2e`) that lets the whole file be written in a language other than the code it tests.
- **Related**: [rules/test.md](../../rules/test.md)

### WF-CODE

- **Definition**: The `WF-CODE-N` step prefix of the standard implementation flow, which works in a linked worktree.
- **Related**: [CLAUDE.md](../../CLAUDE.md)

### WF-META

- **Definition**: The `WF-META-N` step prefix of the planning-only flow for meta issues; no worktree, no implementation, ends at filing the sub-issues.
- **Related**: [CLAUDE.md](../../CLAUDE.md)

### wf-spawn

- **Definition**: The skill and terminal command that start a workflow session for the given issues as a separate, independent session. The role of the session that ran it does not change.
- **Related**: [session-spawn.md](../session-spawn.md)

### workflow

- **Definition**: The end-to-end sequence from clarify through outline, detail, implementation, and verification to close, numbered with `WF-<TYPE>-N` and driven by hooks and sentinels. Shortened to `wf-` in skill names and `WF-` in step numbers, never in prose. Other workflows, such as GitHub Actions or the `Workflow` tool of Claude Code, are not meant.
- **Related**: [CLAUDE.md](../../CLAUDE.md)

### workflow sentinel
- **Definition**: A marker string of the form `<<WORKFLOW_...>>` that hooks detect to drive workflow state — step-complete marks, skip declarations, OFF switches, and the like.
- **Short forms**: `sentinel`
- **Related**: [skills/enforce-workflow-off/SKILL.md](../../skills/enforce-workflow-off/SKILL.md)

### workflow session

- **Definition**: A session started with `/wf-init` that makes one PR; it is overseen by a PM session.
- **Related**: [skills/workflow-init/SKILL.md](../../skills/workflow-init/SKILL.md)

### workflow step

- **Definition**: One unit of `next-step --list`, from `workflow_init` to `final_report`.
- **Short forms**: `step`
- **Related**: [architecture/claude-code/workflow.md](../architecture/claude-code/workflow.md)
