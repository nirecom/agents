# Per-Hook TL3 Test Coverage — Claude Code Hooks

Current TL3 coverage status for hooks that require a live `claude -p` session
(single-component seam tests; see `rules/test.md` for the TL1–TL5 taxonomy — "E2E"
is only for TL4-or-above tests that drive multiple steps). TL2 tests cannot exercise real
Stop-event, SubagentStop, or PostCompact paths.

## Hook Coverage Map

| Hook | Coverage | Priority | Rationale |
|---|---|---|---|
| `hooks/workflow-mark.js` | **TL3 covered** (`tests/hooks/TL3-hook-workflow-mark.sh` — RUN_TL3-gated) | done (#943) | Live `claude -p` emits a MARK_STEP sentinel via Bash → state file `steps.research.status=complete`. |
| `hooks/stop-confirm-plan-guard.js` | **TL3 covered** (`tests/hooks/TL3-hook-stop-confirm-plan-guard.sh` — RUN_TL3-gated; TL2: `tests/hooks/fix-524-confirm-plan-guard.sh` T13–T35 pin Layer 2 marker-independence and the PLAN_LANG re-lint, #2278) | done (#943) | Turn marker fixture consumed (deleted) by the live Stop hook via readAndDeleteTurnMarkers(). Since #2278 Layer 2 (CONFIRM follow-up + artifact re-lint) fires on every Stop without a marker. Since #2513 the seam also pins that a reply carrying the plan's local path ends normally (no URL configured). Since #2650 `TL3-hook-stop-confirm-plan-guard/continuation.sh` pins the continuation block and its one-shot mark; whether the app shows the URL and the dialog is checked on real devices, not here. |
| `hooks/stop-confirm-plan-guard.js` plan-link check (plan link in turn text) | TL2 (`tests/hooks/feature-2935-approval-stop*.js`, `tests/hooks/feature-2935-approval-change*.js`; resolver `tests/hooks/feature-plan-link.sh`; CLI `tests/bin/feature-plan-link-cli.sh`) | **TL3 gap** | The block paths need a model turn that reliably omits the URL or local path, so they are non-deterministic in a live session (#2513). |
| `hooks/block-send-user-file.js` | TL2 (`tests/hooks/feature-block-send-user-file.sh`) | **TL3 gap** | hook-registration gap: real PreToolUse firing and `permissionDecision: "deny"` honor for `SendUserFile` by the CC runtime is unverifiable at TL2 (#2513). |
| `bin/plan-sync-init` interactive setup | TL2 (`tests/hooks/feature-2513-plan-sync-e2e/plan-sync-init-interactive.sh`, `plan-sync-init-glab.sh` — stubbed `gh` / `glab` / git) | **TL3 gap** | A real TTY session against a live GitHub or GitLab account is unobservable without credentials (#2513). |
| `hooks/gate-plan-lang.js` | TL2 (`tests/hooks/feature-2278-pretool-lang-gates.sh` — PLG-T1..T32: per-fragment lint, per-element paths, `..` resolution, fail-open matrix, read-only/idempotent, ~200KB stdin) | **TL3 gap** | hook-registration gap: real PreToolUse firing and the CC runtime actually rejecting a Write/Edit/MultiEdit/editFiles call before the bytes land is unverifiable at TL2 (#2278). |
| `hooks/gate-worktree-notes-lang.js` | TL2 (`tests/hooks/feature-2278-pretool-lang-gates.sh` — WNG-T1..T25: public/private routing via fixture repos, heading-bearing vs reconstructed fragments, fail-open, no cross-path aggregation) | **TL3 gap** | Same hook-registration gap as `gate-plan-lang.js`; private-repo routing additionally depends on the cwd the runtime hands the hook, which only a live session pins (#2278). |
| `hooks/stop-verbatim-display-guard.js` (run by `hooks/stop-ranked-blockers.js`) | **TL3 covered** (`tests/hooks/TL3-hook-stop-verbatim-display-guard.sh` — RUN_TL3-gated; TL2: `tests/hooks/feature-3382-display-guard.js`, `feature-3382-display-resume.js`, `feature-3382-ranked-blockers.js`) | done (#943, #3382) | Live Stop with a registered body the reply does not contain → the Stop is blocked with the body in the reason. |
| `hooks/session-start.js` | **TL3 covered** (`tests/hooks/TL3-hook-session-start.sh`; TL2: `tests/hooks/feature-772-session-start-cleanup-inherit.sh`, `tests/hooks/feature-3380-session-start-split.js`) | done (#943) | Fresh live session → createInitialState writes all-pending state; additionalContext surfaces the sid. |
| `hooks/session-start-followup.js` | TL2 (`tests/hooks/feature-3380-session-start-followup-state.js`, `feature-3380-session-start-followup-repairs.js`) | **TL3 gap** | TL2 pins the wait for the state and each output; that the CC runtime runs both SessionStart hooks in parallel and delivers both contexts is only observable live (#3380). |
| `hooks/block-direct-session-spawn.js` | TL2 (`tests/hooks/feature-3380-direct-spawn-block.js`) | **TL3 gap** | hook-registration gap: real PreToolUse firing and the CC runtime honoring the deny are unverifiable at TL2 (#3380). |
| `hooks/user-prompt-submit-pm-spawn.js` | TL2 (`tests/hooks/feature-3380-pm-spawn-hook.js`) | **TL3 gap** | TL2 uses a stubbed `claude`; the prompt shape the interactive client hands over and the real `claude --bg` output are only observable live (#3380). |
| `hooks/subagent-start.js` | **TL3 gap** (partial TL2: `tests/hooks/feature-1303-lang-hooks/group2-subagent-start.sh`; gap documented in `tests/hooks/TL3-hook-subagent-start.sh`) | **TL3 gap** (#943) | No observable side-effect file; sub-agent output-language signal is non-deterministic — no automated TL3. |
| `hooks/lang-inject.js` | TL2 (`tests/hooks/feature-1303-lang-hooks/group1-lang-inject.sh` — real spawn: CONV_LANG per-turn, PLAN_LANG when planning, fail-open) | **P3 — add TL3** | hook-registration gap: real UserPromptSubmit firing and `additionalContext` surfacing into a live session are unverifiable at TL2. |
| `hooks/post-compact.js` | **TL3 gap** (documented in `tests/hooks/TL3-hook-post-compact.sh`) | **TL3 gap** (#943) | PostCompact fires only on real compaction, which `/compact` over stream-json input can trigger; no automated TL3 yet (#3305). |
| `hooks/stop-enforce-worktree-on-warn.js` | none (advisory) | **P3 — add TL3** | Advisory context-injection is only confirmable in a live session. |
| `hooks/stop-exit-worktree-warn.js` | TL2 (`tests/hooks/feature-1610-stop-exit-worktree-warn.sh`) | **P3 — add TL3** | Advisory ExitWorktree reminder; union of state + transcript evidence is only confirmable end-to-end in a live session (#1610). |
| `hooks/postuse-native-worktree-record.js` | TL2 (`tests/hooks/feature-1610-stop-exit-worktree-warn.sh` Section R) | **P3 — add TL3** | State stamping is TL2-testable by payload injection, but the real EnterWorktree/ExitWorktree → PostToolUse → state-write path needs a live session (#1610). |
| `hooks/supervisor-guard.js` | TL2-only (`tests/hooks/feature-719-supervisor-guard-hook.sh`, `tests/hooks/feature-883-supervisor-guard-wsid.sh`) | **OUT — defer** | No observable signal under `claude -p --output-format json`; re-evaluate after #937 phase 2. |
| `hooks/preuse-auto-approve.js` | TL2 (`tests/hooks/feature-preuse-auto-approve.sh` — 14 cases: Monitor allow, EnterWorktree pass-through on every path since #1610, AUTO_APPROVE_TOOLS toggle) | **TL3 gap** | hook-registration gap: real PreToolUse firing and `permissionDecision` honor by the CC runtime unverifiable at TL2 (#1849). |
| `hooks/instructions-loaded-audit.js` | TL2 (`tests/hooks/cc-instructions-loaded-audit.sh`, `tests/hooks/cc-instructions-loaded-quiescence.sh`, `tests/install/cc-instructions-loaded-registration.sh`) + TL3 gate (`tests/hooks/TL3-rules-injection-off-switch.sh` — RUN_TL3-gated) | **TL3 gated** | TL2 pins verdicts and the receipt/quiescence protocol by payload injection; only a real session proves the host fires `InstructionsLoaded` at all and that the reserved never-match glob really suppresses injection (#1652). |
| `hooks/block-post-edit-size.js` | TL2 (`tests/hooks/feature-1894-hook-comment-block.sh` — registration, matcher, decision-boundary, and no-bypass cases) | **TL3 gap** | hook-registration gap: real PreToolUse firing and `permissionDecision: "deny"` honor by the CC runtime — actually rejecting an Edit that grows a comment block past the threshold — is unverifiable at TL2 (#1894). |
| `hooks/block-case-markers.js` | TL2 (`tests/hooks/feature-2388-block-case-markers.sh` — decision, per-edit-path MultiEdit, scope, fail-open, `.env`-only config, registration, JS/bash entrypoint parity) | **TL3 gap** | hook-registration gap: real PreToolUse firing and the CC runtime actually rejecting a Write/Edit/MultiEdit that leaves a new test without valid case markers is unverifiable at TL2; `hooks/pre-commit` is the backstop (#2388). |
| `hooks/record-off-skill-invocation.js` | **TL3 covered for the `claude -p` shape** (`tests/hooks/TL3-hook-record-off-skill-invocation.sh` — RUN_TL3-gated, also exercises the same-turn consumer seam `enforce-override-handlers/off-clearance.js`; TL2: `tests/hooks/enforce-off-emergency-provenance.sh`) | **TL3 gap** (#2157) | TL2 feeds synthetic stdin, so the premise of the whole provenance claim — that the runtime fires UserPromptSubmit for a typed `/enforce-workflow-off` and hands the hook that text, and that the same-turn consumer stamps `provenance: user_skill_invocation` off the resulting marker — is only observable live, through a stdin-capturing wrapper in front of the real hook (#1780 M-2 regex defect, fixed in `7c40bf48`). `claude -p` delivers the prompt unexpanded, so this row's TL3 coverage never exercises the interactive client's `<command-name>` wrapper — that expansion shape is pinned at TL2 (P1) only, same open gap as the other `TL3 gap` rows above. |
| `hooks/confirm-forge-target-ownership.js` | TL2 (`tests/hooks/feature-2053-forge-target-ownership.sh`) + TL3 (`tests/hooks/TL3-hook-forge-target-ownership.sh` — RUN_TL3-gated) | **TL3 gated** | TL2 pins the detection, resolution and proof matrix by payload injection with a stubbed `gh`; only a live session proves the CC runtime honors `permissionDecision: "ask"` for a real `gh issue create` (#2053). |
| `hooks/protect-user-block.js` | TL1 (`tests/hooks/feature-2940-protect-user-block.js` — descriptors and rc mapping with the CLI stubbed) + TL2 (`tests/hooks/feature-2940-protect-user-block-e2e.js` — real hook, real `bin/user-block-guard`, stubbed `gh`) | **TL3 gap** | hook-registration gap: real PreToolUse firing and the CC runtime honoring the deny / ask for a live `gh issue edit` are unverifiable below TL3 (#2940). |
| `/resume-session --from` transcript-tail dispatch | TL2 (`tests/bin/feat-2218-resume-from-degradation.sh` — deterministic jsonl location, tail cap, `transcript_tail` carries a path only) | **TL3 gap** | TL2 pins the CLI half: it writes a capped scratch file and returns its path, never raw text. The other half — the skill launching a summarizer subagent per `skills/resume-session/scripts/summarize-transcript-tail.md` and merging its report back into the resuming conversation — is a model-driven dispatch with no deterministic side-effect file; no automated TL3 yet (#2218). |
| `hooks/postuse-step-in-flight-mark.js` | TL2 (`tests/hooks/feature-2013-step-in-flight-automark.sh` + `d-skill-dispatch.sh` / `e-lookahead-guard.sh` — payload injection: allow-list, lookahead-window, `META_OP_SKILLS` exclusion) + TL3 (`tests/hooks/TL3-hook-skill-dispatch-payload.sh` — RUN_TL3-gated) | **TL3 gated** | TL2 pins the matching/exclusion logic by synthetic `PostToolUse` payloads; only a live session proves the real `tool_input.skill` field name and its dotted/slashed segment shape match what `skillNameOf` expects — a mismatch there would silently defeat the `META_OP_SKILLS` fence (#2279). |
| `hooks/user-prompt-submit-wf-init-mark.js` | TL2 (`tests/hooks/feature-2013-step-in-flight-automark/g-wf-init-begun-mark.sh` — prompt detection, `wf-init-begun-mark` write) | **TL3 gap** | hook-registration gap: real UserPromptSubmit firing for a `/workflow-init` typed prompt and the `wf-init-begun-mark` write into a live session state file is unverifiable at TL2 (#1633). |
| PreToolUse decision time limit and `timeout` relation (`hooks/lib/decision-time-limit.js`) | TL2 (`tests/hooks/feature-2676-hook-timeout-relation.js`, `feature-2676-limited-child-process.js`, `feature-2676-hook-classification.js`, `feature-2676-hook-cancel-notice.js`) + TL3 (`tests/hooks/TL3-hook-timeout-window.sh`, `TL3-hook-registered-deny.sh` — RUN_TL3-gated) | **TL3 gated** | TL2 pins the limit, the ask-on-limit output and the classification by payload injection; only a live session proves how the CC runtime treats a hook that outlives its `timeout`, and that each registered allow-deny hook's deny is honored ([settings/hook-timeout.md](settings/hook-timeout.md), #2676). |
| `hooks/merged-allow-deny.js` | TL2 (`tests/hooks/feature-2676-merged-allow-deny.js`, `feature-2676-permission-decision-output.js`) + TL3 (`tests/hooks/TL3-hook-merged-allow-deny-registration.sh`, `TL3-hook-bash-guard-envelope.sh` case (b), four envelopes — RUN_TL3-gated) | **TL3 gated** | TL2 pins member order and result merging; only a live session proves both registrations fire and that each output envelope (deny, ask, allow, legacy approve) gets the prompt behavior recorded in [settings.md](settings.md) "Known limitations" (#2676). |

## Implementation Order (#943)

1. `workflow-mark.js` — extract existing embedded seam test to a dedicated TL3 file.
2. `stop-confirm-plan-guard.js` — write fresh TL3 seam test.
3. `stop-verbatim-display-guard.js` — TL3 seam test in place (#3382; it replaced the Final Report guard's).
4. `session-start.js` — write fresh TL3 seam test (paired with `feature-772-session-start-cleanup-inherit.sh`).
5. `subagent-start.js` — TL3 gap documented; no automated TL3 yet.
6. `post-compact.js` — TL3 gap documented; no automated TL3 yet (#3305).
7. `stop-enforce-worktree-on-warn.js` — future TL3 seam test.
8. `stop-exit-worktree-warn.js` — future TL3 seam test (paired with the advisory sibling above; #1610).

## TL3 model pinning (#3243)

A TL3 test's `claude -p` must start on a known model, so its result does not depend on whoever launched the run.

### Measured inheritance (CLI 2.1.337, model read from the stream-json init record)

| Run | Factor | Init model |
|---|---|---|
| Nothing set | parent session on opus | the CC default (sonnet); the parent's model is not inherited |
| `ANTHROPIC_MODEL=haiku` | env | haiku |
| project settings `"model": "haiku"` | settings | haiku |
| `--model haiku` with `ANTHROPIC_MODEL=opus` | flag vs env | haiku |
| settings haiku, `ANTHROPIC_MODEL=opus`, `--model sonnet` | flag vs both | sonnet |
| `CLAUDE_CODE_SUBAGENT_MODEL=haiku` + `_FORCE=1`, top level | subagent env | sonnet (no effect at top level) |
| `--agent complexity-judge` (frontmatter opus) | agent frontmatter | opus |
| `--agent complexity-judge`, subagent env haiku + FORCE | env vs frontmatter | opus (env does not override) |
| `--agent complexity-judge`, `--model haiku` | flag vs frontmatter | haiku |

- A child's model comes from `ANTHROPIC_MODEL`, the settings `model` (where `/model` persists), or the CC default; the parent session's model never reaches it.
- `--model` beats every observed path: env, settings, subagent env, and agent frontmatter.
- Subagent env took branch B: `CLAUDE_CODE_SUBAGENT_MODEL(_FORCE)` overrides neither the top level nor an `--agent` main thread's frontmatter. The helper still strips it, so the launcher's env cannot make a difference.
- Not measured: a subagent inside the Agent tool, and two sessions differing only in `/model`.
- CLI 2.1.337 has no `--subagent` option; a launch that names an agent passes `--agent <name>`, and launchers and argv tests use `--agent` too.

### The launch door

- Bash: `tl3_claude` in `tests/lib/tl3-claude.sh`; JS: `spawnTl3` / `spawnSyncTl3` in `tests/lib/tl3-claude.js`.
- Both share `tests/lib/tl3-launch-policy.js`: the default arguments, the stripped environment (`CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_SUBAGENT_MODEL(_FORCE)`, `ANTHROPIC_MODEL`), the refused launches, the launch ledger and the transcript copy. Both stop `claude` after 180 s by default.
- The default model is `TL3_MODEL` (role `tl3` in `hooks/lib/role-model.js`, default haiku). `tests/run-all.sh` carries it past the decoy root as a carried key; a test run directly needs it exported.
- A test that exercises judgment raises the model on its own launch: `--model <alias>`, or `--agent-model <name>` to read an agent's frontmatter model.
- A test that needs a repo skill in its fixture passes `--project-skill <name>` (bash, repeatable) or `projectSkills: [name]` (JS); the helper installs it under the launch cwd and refuses to launch when it cannot.
- `tests/lib/tl3-tool-attempts.js` answers whether a recorded tool attempt matches a query; it reads both record shapes, so a test asserts on one record that meets every flag.

### The minimum launch (#3333)

Tool definitions, skill descriptions and CLAUDE.md files are input tokens a TL3 pays for even when it uses none of them. A launch therefore starts without them, and the test adds back what it needs:

| Left out by default | How | Added back by (bash / JS) |
|---|---|---|
| Built-in tools | `--tools ""` | `--tools <list>` / `tools` |
| MCP servers | `--strict-mcp-config` | `--mcp-config <file>` / `mcpConfig` |
| Skills | `--disable-slash-commands` | `--project-skill <name>` / `projectSkills`, or `--skills` / `skills` (no copy) |
| CLAUDE.md files and rules | `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1` | `--claude-md` / `claudeMd` (the project's only) |
| User and local settings | `--setting-sources project` | the caller's own `--setting-sources` |

- The project settings stay, because the fixture registers its hooks there.
- With CLAUDE.md files left out, `InstructionsLoaded` does not fire either; a test of that hook needs `--claude-md`.
- `--claude-md` also excludes the real home's `.claude` through `claudeMdExcludes` in `--settings`: `claude` walks up from the working directory, so a fixture below the real home (the Windows temp directory) would load the user's CLAUDE.md as a project file unless `CLAUDE_CONFIG_DIR` is set (measured; moving `HOME` does not prevent it). A caller's own `--settings` together with `--claude-md` is therefore refused.
- A flag the caller passes to `claude` itself replaces the default; passing it both ways is refused.

### The launch ledger and the transcript copy (#3333)

- Before a launch the helper appends its session id and the calling test to the launch ledger (`hooks/lib/tl3-launch-ledger.js`, moved by the process environment variable `TL3_LAUNCH_LEDGER`, not a `.env` setting). When the row cannot be written, `claude` is not started.
- A launch whose id cannot be known beforehand (`--continue`, `--fork-session`, …) is refused; `tl3-launch-policy.js` holds the list.
- When the launch environment moves the transcript store, the helper copies the transcript to the standard store after the end, so that it can be counted by its id.
- QCD-KPI C-RCT reads both: [qcd-kpi.md](qcd-kpi.md).
- `tl3_claude` returns 2 when nothing was launched and 120 when the copy failed; `tl3_launch_failed <rc>` tells both, and a `claude` that could not be executed, from a failure of `claude` itself. The JS functions throw.

### The guard

`tests/lib/tl3-launch-scan.js` finds every direct `claude -p` launch in the tests, whatever the file name (`tests/lib` and `tests/_archive` excepted); `tests/tests/tl3-launch-model-guard.js` fails the ordinary suite on each one, with no exemption marker. A command built in a variable, `eval` and `node -e` are not seen. A live TL3 run (`tests/tests/TL3-harness-claude-model-pin.sh`) is the backstop.

## TL3 selection by diff (#3333)

With `RUN_TL3=on`, `bin/select-tests.sh` asks `bin/lib/tl3-relevance.js` which TL3 tests the diff can break. The scheduled runs of the cron jobs cover the others, each about once in 7 days. A TL3 is selected when any of these holds:

- The diff changes the test itself or a file in the directory of the same name.
- The diff changes a target of its `Tests:` header, a file in the target's directory of the same name, or a file the target loads directly (one step; a markdown target "loads" the repo paths it names).
- The diff changes a launch helper and the test uses the helper.
- Its header says `# TL3-select: always — <reason>`.
- The question cannot be decided: a target is missing or unreadable, is of a kind that is not examined, or loads a file through an expression that cannot be resolved.

The errors are not symmetric: an extra run costs tokens, a missed one ships a defect. That is why the undecided case selects, and why no header can declare an undecidable load harmless — nothing could check that such a declaration is still true.

The pre-commit gate `hooks/lib/test-gates/tl3-declared-settings.js` keeps the header usable: a TL3 test that reads the repo's `settings.json` must declare it, and `TL3-select: always` must give a reason.
