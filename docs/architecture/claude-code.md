# Claude Code Configuration

## Contents

1. [workflow State Machine](claude-code/workflow.md) — 10-step workflow, state file schema, merge-base baseline, session ID flow, fail-safe behavior
2. [Session Sync](claude-code/session-sync.md) — cross-machine session history sync via private GitHub repo
3. [settings.json Design](claude-code/settings.md) — allow/deny rules, hook inventory
4. [Marker Bypass Contract](claude-code/marker-bypass-contract.md) — `WORKFLOW_OFF` / `WORKTREE_OFF` session markers, cross-hook honoring contract, exit-code semantics
5. [settings.json Drift Prevention](#6-settingsjson-drift-prevention) — layered defense: git hooks + session-start backstop
6. [Codex Review Reviewer](#7-codex-review-reviewer) — Codex-primary reviewer with Claude Code fallback, shared across four skills
7. [Rules Injection Scope](claude-code/rules-injection.md) — unconditional / conditional / on-demand injection scopes, the reserved never-match notation, the tree-wide invariant checker, and the `InstructionsLoaded` audit hook
   - [Prompt Command Forms](claude-code/prompt-command-forms.md) — why prompt command examples use the standalone absolute form, with three old → current few-shot pairs and their regression guards
8. [Test Runner Parallelism](claude-code/test-runner-parallelism.md) — `tests/run-all.sh` slot scheduler, the `# Serial:` lane, `--lanes` / `TEST_MAX_LANES_PER_HOST` / `--deadline` / `RUN_ALL_*` surfaces, the calibrator and its measured max-lanes-per-host record, the duration ledger, contract-line neutralization
9. [Project-Local Env Overrides](claude-code/local-env-overrides.md) — the global `.env` / project `.env.local` two-layer resolver, its trust model, why the local layer is gated by a blocklist alone, and `bin/show-local-env-overrides`
10. [Test Host Lanes and the Corpus Cache](claude-code/test-host-lanes.md) — host-wide lanes bounded by the max lanes per host and shared by find-tests and run-all (a run gets a run-all per-run lane cap of the run-all lane pool and grows to it by slow start, re-evaluated at each run-all lane allocation sample and entry-script end, with load scale-in above the reserved cores and a memory limit), exit 4 on the wait cap, `bin/test-lanes-status.sh`, the git-keyed corpus parse cache
11. [Test Language Registry](claude-code/test-language-registry.md) — the one table of test file names per language, its readers, per-language parts, the `UNSUPPORTED:` display, and the residue check
12. [Test Result Contract](claude-code/test-result-contract.md) — language-independent exit codes and unit states (PASS / FAIL / SKIP / UNRUNNABLE / TIMEOUT), `cases.tsv` and case-level result lines, `RUN_CONTRACT:` / `Missing runtimes:`, neutralization, `run_outcome=unrunnable`, the UNRUNNABLE acceptance sentinel, test debt ledger pins (`XFAIL:` / `XPASS:`)
   - [partial re-run](claude-code/test-result-contract/partial-rerun.md) — how the runs since the last full run are merged, what closes each open factor, and how an accept carries over to a later run
   - [test abstract node](claude-code/test-abstract-node.md) — the one door every test run goes through: result lines unchanged by a single byte, choosing the test compute node (`TEST_COMPUTE_NODE`), the `local` test compute node, and the run-tests baseline re-run on the same node
   - [test debt audit](claude-code/test-debt-audit.md) — the scheduled whole-suite run that fills the test debt ledger: state per test compute node, the xfail / heavy / long judgments, attribution, and the ledger PR
13. [plan-sync](claude-code/plan-sync.md) — final plan files pushed to a private GitHub or GitLab remote on the project's own host so the model can write a URL readable from mobile apps or a browser; provisioning, interactive setup, send rule, plan link, visibility policy, risks
   - [run-tests-baseline Decide Shadow](claude-code/run-tests-baseline-decide-shadow.md) — the comparison side result parser, the decide table as data, the outside-decide list and recorded discrepancies, and the in-run shadow with its divergence log; the live classification is decide's, switched per layer by `RUN_TESTS_BASELINE_DECIDE_LIVE`
14. [Shell Snapshot Repair](claude-code/shell-snapshot-repair.md) — Windows-form `PATH` in shell snapshots makes every Bash call exit 127; the SessionStart and PostToolUse(Failure) repair, `cygpath` lookup, recovery, and `native_path` for `gh.exe`
15. [Session Spawn](claude-code/session-spawn.md) — starting another session in the background from the command line: launch order, session limit and reservations, the direct-launch block, and the environment a spawned session gets
16. [Worker Loop Length](claude-code/worker-loop.md) — why the loops of `test-writer` and `code-writer` grow long, who counters which cause, and the indicators of `measure-worker-loop`

## 5. EM Supervisor (alert/audit two-mode design)

**Canonical shared contract:** This section is the SSOT for JD skeleton, arming protocol, output field conventions, and agent file names. Both `agents/supervisor.md` (alert mode) and `agents/supervisor-audit.md` (audit mode) reference this section — do not duplicate design rationale in those files.

The EM (Engineering Manager) Supervisor is a single logical supervisor with two physical agent files, differentiated by information scope. Layer 1 (S-1, #228), alert mode (S-2, #719), and audit mode (S-3, #720) are implemented.

**Physical file design:** the two files differ in information scope and role (alert review vs cross-stage audit), not in model. The model is resolved at launch from `ALERT_MODEL` / `REVIEWER_MODEL` (`hooks/lib/role-model.js`) and printed as a `Subagent model:` line under each spawn instruction; that per-call `model` wins. Each file keeps a frontmatter `model:` equal to its `ROLE_TABLE` default only as a fallback for when the parameter is dropped (anthropics/claude-code#83920). The two files express one supervisor contract at different information scopes.

### Alert mode (S-2, #719)

Alert mode (`agents/supervisor.md`, model: `ALERT_MODEL`, default sonnet) handles the three alert triggers. Information scope: current session turn. Three triggers arm `alert_armed_at`, labelled with non-numeric slugs: `sentinel-hang`, `scheduled-review`, and off-proposal (`worktree-off proposal` or `workflow-off proposal`).

### Audit mode (S-3, #720)

Audit mode (`agents/supervisor-audit.md`, model: `REVIEWER_MODEL`, default opus) handles step-completion and severity-threshold triggers. Information scope: all stages + finding history. Triggers are the SSOT in `hooks/lib/audit-triggers.js`: TR1–TR5 are **edge** triggers on a step-completion transition (`clarify_intent` / `outline` / `detail` / `write_code` / `user_verification`), and TR6 is the one **level** trigger — `alert.cumulative_severity` reaching `AUDIT_SEVERITY_THRESHOLD` (`error`). Cause labels are `step-complete:<step>` or `severity-threshold:<level>`. Each arm mints an audit run identity and records the run in the audit ledger; see [claude-code/supervisor-audit-ledger.md](claude-code/supervisor-audit-ledger.md).

Audit produces a single verdict (`CONTINUE` / `WARN` / `BLOCK`) recorded in `state.audit.audit_verdict`, written via `bin/supervisor-write-audit-verdict`. The verdict is combined with any concurrent alert verdict by `hooks/supervisor-guard/arbitrate.js` (rule table: BLOCK wins, WARN aggregates, otherwise allow) before the Stop hook emits a single block-or-allow decision.

**Lifecycle (two-phase):** *arm* — Stop hook detects trigger, writes `audit_phase=pending` + `audit_armed_at` + `audit_cause`, then blocks with a prompt to invoke the audit agent. *surface* — the agent runs, writes `audit_phase=done` + `audit_verdict`; the next Stop event reads the verdict, surfaces it through `arbitrate()`, then clears `audit_phase=null` so the next arm trigger can re-arm. Anti-thrash: `incrementAuditRetryCount` auto-freezes the session after `AUDIT_RETRY_THRESHOLD` (2) consecutive failures. Alert and audit freeze independently.

**Why:** Layer 1 is a passive observation layer. It does not intervene in the workflow or block any action. Three reporting paths feed findings into the state file: (A) hooks auto-report block events; (B) skills self-report fallback/degradation paths; (C) session-close runs a retrospective pass before the Final Report. Alert mode is an active review: the `supervisor-guard.js` Stop hook fires a `decision:block` when findings are present and `alert_phase` is not `done`/`paused`/`closed`, invoking the alert supervisor. At most one alert review runs per session. Audit mode triggers on stage boundaries and severity-threshold, providing cross-stage strategic oversight.

**Supervisor vs codex differentiation:** The supervisor does NOT re-adjudicate technical correctness — codex (a different provider) handles that. The supervisor reads codex verdict as input and assesses intent/trajectory alignment using information codex does not have access to (plan artifacts, session history, rules).

**Block message format (`hooks/lib/supervisor-report-format.js`):**

Formatter module; no side effects — its only I/O is the `.env` read behind each spawn instruction's model line. Exports:
`formatCumSevErrorReason(findings, sessionId, workflowSessionId, supervisorPath)` for the cumSev=error branch.
`formatL2ArmedReason(cause, sessionId, workflowSessionId, supervisorPath, stateFilePath)` for the alertArmedAt/hang branch.
`formatWorktreeOffProposalReason(...)` for the off-proposal block reason.

**Hook auto-report (`hooks/lib/supervisor-emit.js`):**

A fail-open facade over `appendFinding()` with typed emitters:
`reportBlock(hook, command, sessionId)` — severity: `error` (hook blocked an operation).
`reportFallback(skill, fallbackName, sessionId)` — severity: `warning` (degraded path taken).
`reportSentinel(kind, reason, sessionId)` — severity: `warning` (escape-hatch sentinel).
`reportRetrospective(observation, sessionId)` — severity: `notice` (session-close audit trail).

**Arming threshold:** `ensureAlertScheduled(state, sessionId, finding)` — when `finding.severity === "notice"`, alert is NOT armed. Only `severity >= warning` triggers arming. This ensures `reportBlock` (error) and `reportFallback` (warning) arm the supervisor, while `reportRetrospective` (notice) does not.

**Reporting interface (`bin/supervisor-report`):**

Skills and agents submit findings via CLI (`--session-id` auto-resolves when omitted):

```
node "$AGENTS_MAIN_ROOT/bin/supervisor-report" \
  --categories <cat1,cat2> --severity <error|warning|notice> \
  --detail "<description>" --reporter "<skill-name>"
```

See `rules/supervisor-reporting.md` for when to report, and `skills/supervisor-report/SKILL.md` for the category reference and the call procedure.

**Finding schema (per finding in `layer1.findings[]`):**

| Field | Type | Values |
|---|---|---|
| `categories` | string[] | `intent`/`outline`/`detail`/`workflow`/`code`/`test`/`security`/`performance`/`env`/`other` |
| `severity` | string | `error` / `warning` / `notice` |
| `detail` | string | free text |
| `reporter` | string | skill or agent name |
| `timestamp` | string | ISO 8601 |

**State file:** `<WORKFLOW_STATE_DIR>/<session-id>.control/supervisor-state.json` (per-session, never global; path via `bin/workflow-control-dir`).
Defines the full structure: `layer1.findings[]`, `alert: { … }`, `audit: {}`.
The file is directly inspectable for debugging.

**`alert` fields:**

| Field | Type | Description |
|---|---|---|
| `alert_phase` | `null`/`"pending"`/`"done"`/`"paused"`/`"closed"` | Lifecycle SSOT: null=never scheduled, pending=armed, done=ran this session, paused=resumable suspended (new findings are recorded but never re-arm alert mode; only an explicit `--set-alert-phase pending` resumes, and that `paused→pending` transition resets `alert_retry_count`; session close may also move it to closed), closed=permanent session-close terminal (re-arm forbidden) |
| `alert_armed_at` | ISO string or null | Timestamp when alert was armed; null when phase is done/paused/closed |
| `alert_cause` | string or null | Trigger label (non-numeric slug): `"sentinel-hang"`, `"scheduled-review"`, `"worktree-off proposal"`, or `"workflow-off proposal"`; co-cleared when `alert_armed_at` is nulled |
| `last_run_at` | ISO string or null | Timestamp of last alert execution |
| `cumulative_severity` | string or null | Highest severity across alert findings |
| `alert_retry_count` | integer | Consecutive failure count; paused after `ALERT_RETRY_THRESHOLD` (2) |
| `findings_surfaced_at` | ISO string or null | When findings were shown to the user (`/session-close` SC-6b); first value kept |
| `findings_sent_to_model_at` | ISO string or null | When the Stop hook handed findings to the model; stops repeat Stop firing only and never suppresses the SC-6a render; first value kept |
| `alert_eligible_phase` | string or null | `"post_final_report_window"` when late-phase eligibility set (#997) |
| `findings[]` | Finding[] | Alert findings; each finding carries an optional `status` field (`"draft"` / `"confirmed"`); `idx` is a stable integer key |

**`audit` fields:**

| Field | Type | Description |
|---|---|---|
| `audit_phase` | `null`/`"pending"`/`"in_progress"`/`"done"`/`"frozen"` | Lifecycle SSOT; an unshown pending run (`audit_dispatched_at` null) never blocks a later arm — see [supervisor-audit-ledger.md](claude-code/supervisor-audit-ledger.md) |
| `audit_verdict` | string or null | `"CONTINUE"` / `"WARN"` / `"BLOCK"` |
| `audit_armed_at` | ISO string or null | Timestamp when audit was armed |
| `audit_cause` | string or null | Trigger: `step-complete:<step>` or `severity-threshold:<level>` (coalesced causes are joined) |
| `audit_verdict_summary` | string or null | Human-readable summary of the audit verdict; surfaced in `supervisor-guard.js` Phase B block reason in preference over `audit_cause` (#2256 C36) |
| `audit_last_run_at` | ISO string or null | Timestamp of last audit execution |
| `audit_retry_count` | integer | Consecutive failure count; frozen after `AUDIT_RETRY_THRESHOLD` (2) |
| `findings[]` | Finding[] | Audit findings |

The audit ledger, run identity, freshness key, TR5 two-stage hold, and the pre-merge freshness backstop extend this `audit` block; their schema and rationale are the SSOT in [claude-code/supervisor-audit-ledger.md](claude-code/supervisor-audit-ledger.md).

**Alert lifecycle and gate-yield:** `writeAlertState()` refuses to set `alert_armed_at` when `alert_phase` is `done`, `paused`, or `closed` (at-most-1 guarantee). `ensureAlertScheduled()` short-circuits when `alert_phase` is `done` or `closed` — `paused` is a resumable suspended state and re-arms on the next finding with severity >= warning (resetting `alert_phase=pending` and `alert_retry_count=0`), while `closed` is a permanent session-close terminal that never re-arms; session close moves any phase, `paused` included, to `closed`. When an alert is `pending`, or an audit is `pending` or `in_progress`, the `session-close-gate` worker answers `yield` before the Final Report: session close launches the review, waits for it and asks the gate again. No step mark is written until the report was shown (`bin/session-close-complete.js`).

**Alert output protocol (#929, Codex-primary single pass):**

Alert mode generates findings through the shared engine `bin/supervisor-findings-codex --mode alert`, which emits a STATUS channel (line 1 = `STATUS: SUCCESS|SKIPPED|FAILED`; `OUTFILE: <path>` printed only on SUCCESS) and branches:

1. **SKIPPED / FAILED** (Codex unavailable or errored) — fallback: apply the JD checklist manually and record each finding via `bin/supervisor-write-alert --finding-*`.
2. **SUCCESS** — read the `OUTFILE` line and ingest the validated JSONL via `bin/supervisor-write-alert --ingest-generated-jsonl <OUTFILE>`; Claude adds no findings independently.
3. **Finalize** — single call: `bin/supervisor-write-alert --last-run-at <iso> --cumulative-severity <verdict> --clear-alert-armed-at --set-alert-phase done`. `--set-alert-phase done` is mandatory (#961).

Helper modules (shared by alert and audit): `hooks/lib/supervisor-codex-input.js` assembles the Codex input (utterances, actions since the per-mode transcript cursor, state handoff records, session-progress.md, plan artifacts, state — see [claude-code/supervisor-codex-input.md](claude-code/supervisor-codex-input.md)); `hooks/lib/supervisor-codex-parse.js` parses the STATUS channel. The prior three-phase draft/adversarial/adjudicate protocol and its `bin/supervisor-review-codex` critic are retired.

**Trigger collector:** `hooks/supervisor-guard/collect-audit-triggers.js` — scans workflow-state step-completion transitions (not the transcript) and returns the armed triggers, reading the table in `hooks/lib/audit-triggers.js`. Uses `AUDIT_SEVERITY_THRESHOLD` constant for TR6.

**"escalation" terminology abolished:** The three concepts previously unified as "escalation" are now distinct: (1) **severity-threshold** — `AUDIT_SEVERITY_THRESHOLD` level check (`cumulative_severity === "error"`); (2) **recurrence patterns** — same failure mode across multiple alert reviews (detected by audit mode); (3) **arming** — `ensureAlertScheduled` / `audit_armed_at` set.

**Schema validation failures:** logged to `console.error` only — when the state file cannot be written, no finding is recorded for that case (known observation hole).

## 4. Test Iteration Workflow

TDD test writing uses a subagent (`mode: "auto"`) to run the write → run → fix loop
autonomously. This reduces user confirmations from O(N) (per-edit approval) to exactly 2:
(a) test case plan approval, (b) final test file review. The subagent is instructed to edit
only test files, never source code. See `write-tests` skill for the procedure.


## 6. settings.json Drift Prevention

`~/.claude/settings.json` is a copy-deployed file assembled by `install/assemble-settings.js`
from `agents/settings.json` (base) + `agents/settings-extension.json` (extension) + the allow
rules generated from `install/settings-allow-commands.txt`, which are injected at deploy time
and never tracked in the repository (see `claude-code/settings.md`).
It cannot be a symlink because the extension contains host-private absolute paths.

**Problem:** When `settings.json` gains new hook registrations or permission entries after
the assembled file was last generated, the assembled copy becomes stale. Stale permission
entries cause workflow sessions to stall on blocked tool calls or absent sentinels.

**Defense layers** (all delivered via `core.hooksPath = agents/hooks/`; no installer change needed):

| Layer | Hook | Trigger | Action |
|---|---|---|---|
| Proactive | `hooks/post-merge` | git merge / pull changes anything that defines the deployed permission surface | Auto-reassemble `~/.claude/settings.json` |
| Proactive | `hooks/post-checkout` | Branch switch changes any of the same inputs | Auto-reassemble |
| Backstop | `hooks/session-start-followup.js` + `hooks/lib/settings-drift.js` | Every session start | Detect missing entries; inject `WARNING` into `additionalContext` |

**Reassembly trigger** (both git hooks, single stage): the fixed file set —
`settings.json`, `settings-extension.json`, `install/settings-allow-commands.txt`,
`install/path-exposed-commands.txt`, `install/assemble-settings.js`, `install/lib/*.js`.
Any change to these files triggers a full reassembly of `~/.claude/settings.json`.
The SSOT lists (`settings-allow-commands.txt`, `path-exposed-commands.txt`) are read by
`hooks/lib/allow-command-list.js` at hook runtime; there are no generated rule strings to
keep in sync.

**Repo guard:** Both git hooks compare `git rev-parse --show-toplevel` against the agents
root to fire only inside the agents repo (not in every repo on the machine that uses
`core.hooksPath`). All hooks are fail-open — any assembler error exits 0.

**Drift detection algorithm** (`hooks/lib/settings-drift.js`):
- The expectation is built by `install/lib/settings-assembly.js` — the same builder the deploy
  writes from — so a drift report can never disagree with what a redeploy would actually
  produce, and the generated allow rules are part of what is checked.
- When that builder cannot expand the allow rules, `session-start-followup.js` emits a second, separate
  `WARNING` naming the reason: the drift check silently covered less than usual, and a narrowed
  check must not read as a clean bill of health.
- Permissions (`allow`, `deny`, `ask`, `additionalDirectories`): subset check — every expected
  entry must exist in the assembled file.
- Hooks: multiset count — the same `matcher` string can appear multiple times (e.g., one
  per PreToolUse command), so a Map-based count is used instead of a Set.

**Source of truth:** The assembler always reads from the agents **main worktree**'s
`settings.json` (`__dirname`-relative from `hooks/lib/`). Linked worktrees are not used
as assembler input.

Whether a merged PR asks the user to re-run the installer: [installer-rerun.md](claude-code/installer-rerun.md).


## 7. Codex Review Reviewer

Four skills use **Codex as the review reviewer**: `make-outline-plan`, `make-detail-plan`
(plan-quality review), and `review-plan-security`, `review-tests` (security / test-coverage
review). Each drives a generator (planner) against Codex as an independent critic.

**Provider selection:** When Codex is authenticated and reachable, Codex is the reviewer.
When it is unavailable (not installed, not authenticated, or unreachable), or could not read
what the review needs, the loop signals exit 3 and the skill falls back to a Claude Code
reviewer subagent for the same review. The result format is identical either way, so the
calling skill is agnostic to which provider ran. How Codex reads the repository, and when a
review is void: [claude-code/codex-reviewer-reading.md](claude-code/codex-reviewer-reading.md). How a
large code or test change is split over several Codex runs:
[claude-code/review-groups.md](claude-code/review-groups.md).

**Shared invocation path:** All four skills share the same call chain. Only the thin
per-skill wrapper differs (it selects the `--format` and the draft file to review); the loop
control, verdict parsing, and Codex CLI invocation are common code:

```
per-skill wrapper (skills/*/scripts/run-codex-review-loop.sh)
   └→ bin/run-codex-review-loop   ← shared: loop control, verdict parsing, exit codes
        └→ bin/review-plan-codex   ← shared: prompt assembly and result handling
             └→ bin/lib/codex-reviewer.sh   ← shared: the actual Codex CLI invocation
```

Adding a new review format is therefore an allowlist + prompt-body change in the two shared
binaries, not a new Codex integration. `security-plan` / `test-review` are single-round
terminal formats (CAP=1, no extensions); `outline-plan` / `detail-plan` allow revision rounds.

**Settled decisions reach the reviewer as an explicit input.** Every format passes the
session's own decision record as `--accepted-tradeoffs`, and a concern that directly
contradicts a decision recorded there is out of bounds for the review. That record is not a
single fixed file: a stage is entitled to the nearest decision document that actually exists,
so `bin/resolve-accepted-tradeoffs-file` walks a per-stage suffix chain (`security-plan`:
outline → intent; `test-review`: detail → outline → intent), merges every stage's own
`## Accepted Tradeoffs (<stage>)` section (a legacy unstaged heading counts as intent) into one
file in the control dir, and prints its path; when that file cannot be written it prints the
first readable candidate instead. Each stage writes only the tradeoffs it newly accepts, so the
merge, not a copy, carries upstream decisions forward. A speculative skip that leaves `outline.md`
unwritten therefore still yields `intent.md`'s decisions instead of reviewing against nothing — the condition that had reviewers
re-raising decisions the user had already settled, one round of back-and-forth per stage. The
resolver is fail-closed on a candidate that escapes `PLANS_DIR`: it refuses to forward one,
and that refusal surfaces as loop exit 4 (HALT), never as a fallback to a Claude reviewer.
`bin/issue-snapshot` caches the session's issues (sanitized, secret-redacted, blockquoted inside an
untrusted-data frame, 64KB cap) as reference data in the control dir, so reviewers can spot a plan
that copies the issue instead of referencing it.

**Suppression is asserted twice, by different parties.** The reviewer is told to drop a
contradicting concern itself, and the calling skill independently re-verifies every verdict it
receives (`review-plan-security` RPS-3). Either layer alone fails in an opposite direction:
trusting only the reviewer's self-suppression buys silence that was never examined, while
triaging only at the skill pays for concerns that should not have been raised at all.
Rejection obliges naming the specific decision the concern contradicts — an uncited rejection
is a procedure violation, and raising a topic the plan merely does not address is never
grounds to reject.
Test review and code security review have a second ground: a concern that meets none of the
adoption conditions of `skills/_shared/review-criteria.md`, so that reviewer-added work cannot
grow the change on its own.


## 8. CodeGraph Integration

CodeGraph is an opt-in MCP server (`.env` flag `CODEGRAPH`, default `off`) that gives agents
a pre-built symbol graph of a checkout. Four design decisions are worth recording.

**Bootstrap and steady-state are separate responsibilities.** Installing the npm package and
registering the MCP server are global, one-time, machine-level acts, so they live where every
other global act lives — the installers (`install/win/codegraph.ps1`, `install/linux/codegraph.sh`,
both dispatching to `install/codegraph-mcp.js`). Per-checkout index work is a repeated,
local act, so it lives in one Node wrapper, `bin/codegraph-lifecycle.js` (`init` / `sync` /
`stop`), which every caller — `/worktree-start`, `/worktree-end`, `/sweep-worktrees`, and the
git hooks — invokes identically. Consequence: `.env` flipping to `off` silences steady-state
immediately, but unregistering the MCP server requires re-running the installer. Steady-state
paths never write global config. `stop` is the one verb exempt from the flag: a daemon started
while CODEGRAPH was `on` must still be stoppable the moment it turns `off`, which is also the
state the uninstall path runs in.

**MCP registration uses `claude mcp add --scope user`, not `codegraph install`.** The upstream
installer unconditionally rewrites `~/.claude/CLAUDE.md`, which in this framework is a symlink
to the repo's own `CLAUDE.md` — an atomic rename replaces the link with a plain file and
severs the single source of truth. It also writes a `UserPromptSubmit` prompt-hook, and its
CLI exposes no flag to decline that. #2215 keeps refusing the upstream hook while adopting its
*output*: `hooks/codegraph-context-inject.js` is this repo's own `UserPromptSubmit` hook, which
runs the same CLI subcommand and forwards what it prints — a deliberate reversal of #2150's
"do not take the prompt-hook at all", narrowed to the one part that carries no config writes.
Delegating registration to Claude Code's own CLI gets
exactly the one effect wanted (an `mcpServers.codegraph` entry in `~/.claude.json`) and none
of the rest. Permissions are granted from this repo's `settings.json` instead of by the
external installer, and at tool granularity (`mcp__codegraph__codegraph_explore`) rather than
the server wildcard upstream would add. Ownership is asserted by comparing shape, not by an
injected marker: `hasOurShape()` (`install/codegraph-mcp.js`) checks whether the existing
`mcpServers.codegraph` entry's `command`/`args` equal exactly what `addServer()` would write
(`codegraph serve --mcp`). A same-named entry that matches is `present`; one that doesn't is
`foreign` and both verbs leave it untouched — a `codegraph` server the user registered by hand,
or one an unrelated tool wrote, is never overwritten or destroyed by an installer run. Only a
`present` entry is ever removed or refreshed (remove-then-add, so the shipped telemetry env
reaches an older entry).
Because `codegraph_explore` returns verbatim source, it is also matched by
`hooks/block-dotenv.js` and `hooks/block-credentials.js`, which read its `query` as a bag of
candidate paths.

**`alwaysLoad: true` is required to prevent deferral.** Claude Code defers the schema of any MCP
tool that is not in the server's `tools` list at startup — such tools require a `ToolSearch` call
to unlock, which defeats the goal of making `codegraph_explore` always available without a
`ToolSearch` preamble. `install/codegraph-mcp.js` patches `mcpServers.codegraph.alwaysLoad = true`
in `~/.claude.json` after every successful `claude mcp add`, using an atomic rename so a partial
write cannot corrupt the file. The patch is idempotent and leaves all other fields untouched.

**`hooks/post-checkout` and `hooks/post-merge` hold two guards with opposite scope, and the
order is load-bearing.** The settings-assembly guard exits for every repo except the agents
main worktree. A CodeGraph index must be refreshed wherever it exists — above all in linked
worktrees, which that guard excludes. So the CodeGraph block sits *before* it, self-contained
and never calling `exit`; `BEGIN`/`END` markers mark the boundary and a static test pins the
line order, because silently swapping them would disable the feature without failing anything.

**Index health is judged by reading the database, not by asking `codegraph status`.** The
wrapper opens `.codegraph/codegraph.db` read-only and checks the schema and
`project_metadata.index_state` (`bin/codegraph-lifecycle/index-health.js`). `status` is
secondary information derived from that same file, and obtaining it means starting a
`codegraph` process on every checkout — the cost the check exists to avoid. Reading directly
also catches what a file-existence test cannot: a 0-byte, truncated, or foreign database.
When the schema cannot be read at all the verdict is `unverifiable` and `sync` fails closed.
Repair is `index -q`, never `init -y`, because upstream treats any existing `codegraph.db` as
initialized. When a rebuild fails the old database is moved to `.codegraph/broken/` — a
last-resort holding slot with a fixed name, so quarantines replace rather than accumulate —
and never deleted outright.
