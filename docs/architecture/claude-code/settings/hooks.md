# settings.json Hooks

Per-hook behavior contracts for the hooks registered in `settings.json`. This is the detail companion of [settings.md](../settings.md), which keeps the allow/deny model, permission glob matching, generated allow rules, and known limitations.

PreToolUse hook classification (allow-deny hook or not), the hook `timeout` and the decision time limit: [hook-timeout.md](hook-timeout.md).

**Output guard (#3262)**: a PreToolUse `approve` or `allow` skips the `permissions.ask` prompt, so every hook builds them through `hooks/lib/permission-decision-output.js`, which passes the call to `hooks/lib/ask-protected-guard.js` first. A call whose command text carries an ask-protected sentinel (the list, accepted forms and declared releases live in `hooks/lib/sentinel-patterns/ask-protected.js`, the SSOT) gets no decision unless the caller names a declared release that applies; a missing call context also gets no decision, so the user still sees the ask dialog. An `updatedInput` is dropped together with the refused decision, so a hook never hands on a rewritten command without an approval. `deny` and `ask` are never filtered, so `workflow-gate.js` denies an accept sentinel whose exit does not apply to the step before the dialog (`hooks/workflow-gate/reentry-exit-guard.js`, #3267). The accept sentinels it protects: [../accept-sentinel-gate.md](../accept-sentinel-gate.md).

**Hooks**:
- `merged-allow-deny.js` (PreToolUse, registered twice: `--matcher-group primary` and `--matcher-group monitor`) — runs `block-dotenv`, `block-credentials`, `bash-guard`, `block-capture-echo` and `preuse-auto-approve` in one process; each member judges only its own tools (`hooks/merged-allow-deny/members.js`). Contract (routing, merge order, no-decision vs approve, fail-open / fail-closed): [hook-timeout.md](hook-timeout.md) "Merged allow-deny hook".
- `scan-outbound.js` (PreToolUse, matcher: `Bash`) — scans commands for private info patterns
- `block-dotenv.js` (merged allow-deny hook member, `primary` group tools) — blocks `.env` file access (read and write).
  Sanitizes git commit messages (`git commit` and `git -C <path> commit`) to avoid false positives
- `block-credentials.js` (merged allow-deny hook member, `primary` group tools) — blocks Read/Edit/Write/Grep/Glob/Bash access to 22 credential-path families (24 protected roots; Terraform spans 3 roots): SSH keys, GnuPG, AWS, Azure, gh CLI config, git credentials, Docker config, kube, npm, PyPI, gem, netrc, pgpass, MySQL, curl, Maven, Gradle, Terraform, gcloud SDK, HashiCorp Vault, Cargo, password-manager CLI. Supersedes `block-ssh-private-key.js` (issue #254). WORKFLOW_OFF does NOT bypass. Path table: `CREDENTIALS_TABLE` in `hooks/block-credentials.js`. Recognizes `~`, `$HOME`, `${HOME}`, `$USERPROFILE`, `${USERPROFILE}`, and dot-segment forms; additionally recognizes the corresponding `/root/<tail>` sibling of every `~/`-rooted family (same path with `~/` stripped; see `CREDENTIALS_TABLE` in `hooks/block-credentials.js`). `..` traversal resolved by `path.posix.normalize`.
- `confirm-forge-target-ownership.js` (PreToolUse, matcher: `Bash|runInTerminal|runCommands`) — asks
  before a `gh issue create` / `gh api` issue write whose target repository is not proven to belong to
  the authenticated account. Silence requires positive proof (login match or repo admin); an
  unreadable command shape is unresolved, not safe. Never blocks, never bypassed by WORKFLOW_OFF or
  WORKTREE_OFF. Reason codes: `hooks/confirm-forge-target-ownership/reasons.js` (issue #2053).
- `protect-user-block.js` (PreToolUse, matcher: `Bash|runInTerminal|runCommands`) — hands every
  `gh issue create|edit|comment|delete` and `gh api` issue write (REST and the six GraphQL issue
  mutations) to `bin/user-block-guard`: a title change on an issue holding a `<user>` block denies,
  a body change that alters the block asks. An unreadable target denies a title change and asks
  otherwise. Never bypassed by WORKFLOW_OFF or WORKTREE_OFF (issue #2940).
- `block-main-audit-verdict.js` (PreToolUse, matcher: `Bash|runInTerminal|runCommands|PowerShell`) —
  the reverse of `block-subagent-sentinels.js`: blocks the main conversation (no `agent_id`) from
  writing a pre-confirm audit verdict through `bin/supervisor-write-audit-verdict` or
  `bin/supervisor-write-audit --set-audit-verdict`, so the CONFIRM gate cannot be opened without
  the supervisor-audit subagent or the ask-gated `WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED`. Unreadable
  input blocks (issue #2853).
- `block-subagent-sentinels.js` (PreToolUse, matcher: `Bash|runInTerminal|runCommands`) — blocks a
  subagent from driving the workflow state machine through either door: a `WORKFLOW_*` sentinel
  echo, or an advance-class CLI invoked with a mutating flag (`--advance`/`--mark`/`--reset`) — the
  CLI-invocation door #2102 added once `research`/`write_tests` moved their completion door off the
  sentinel echo. Sentinels are reserved for the orchestrator (main conversation) either way.
  Sentinel detection uses `isStrictSentinel`, `CHAIN_BOUNDARY_SENTINEL_DQ_RE`, and
  `CHAIN_BOUNDARY_SENTINEL_SQ_MARKER_RE` (`hooks/lib/sentinel-patterns.js`); CLI-door detection is
  `isWorkflowStateDriverCommand` (`hooks/lib/workflow-driver-commands.js`), which tokenizes each
  `runCommands`-array element on its own (never a joined string) and recognizes any CLI named in
  `ADVANCE_ORIGINS`, including one reached via `bash`/`pwsh`/`cmd -c` recursion. Subagent
  identification via `agent_id` presence (see `hooks/lib/subagent-detect.js`). Fail-open: malformed JSON
  approves (stdin contract: [hook-stdin-input.md](../hook-stdin-input.md)), as do an absent `agent_id` or an empty `ADVANCE_ORIGINS` roster. Defense-in-depth with
  the `workflow-mark.js` PostToolUse backstop (C2).
- `block-sweep-issues-auditor-write.js` (PreToolUse, matcher: every shell and file-write tool) — keeps
  the `sweep-issues-auditor` subagent read-only, because it reads issue text anyone can write. It may
  run one plain read-only command (`hooks/bash-guard/readonly-class.js`) or one of the two evidence
  scripts of `bin/sweep-issues/`, and Write only its own session's result file. A permitted call prints
  nothing, so `permissions.ask` still applies. Unreadable input blocks; WORKFLOW_OFF lifts it. Not
  covered: what a test run by the evidence script does, and a Claude Code that sends no `agent_type` (issue #2708).
- `block-history-direct.js` — blocks direct writes to the **append-only document family**:
  the canonical documents (`docs/history.md`, `CHANGELOG.md`) *and* their rotated archives
  (`docs/history/*.md`, `changelog/*.md`, `docs/changelog/*.md`). Rotation moves entries out of
  the canonical file, so protecting only the canonical name leaves every rotated entry
  unguarded — the sanctioned path is `doc-append` / `doc-rotate.py` for both. The rule-of-the-rule
  documents (`rules/docs/history.md`, `rules/docs/changelog.md`) are ordinary editable prose and
  are excluded by name. **Registered as two matcher groups**: `Edit|Write|MultiEdit|NotebookEdit`
  for tool writes, and `Bash|runInTerminal|runCommands` for shell redirects / `tee` / `cp` / `mv`
  into a protected path. Both groups are required — either alone leaves the other lane open.
  `WORKFLOW_ENFORCE_WORKFLOW_OFF` / `WORKFLOW_ENFORCE_WORKFLOW_OFF_EMERGENCY` bypass: a protected
  hit approves instead of blocking when the calling session has an active `isWorkflowOff(sid)`
  marker. See `marker-bypass-contract.md` for the full cross-hook
  honoring contract.
- `workflow-gate.js` (PreToolUse, matcher: `Bash`) — enforces all 10 workflow steps before
  `git commit`. Reads state from `~/.workflow-state/<session-id>.json`. Fail-safe:
  blocks on missing session_id, missing state file, or corrupted JSON. Evidence-based override
  for `write_tests` (staged `tests/` files) and `docs` (staged `*.md` files).
  **Docs-only short-circuit**: when every staged file matches the human-facing docs allowlist
  (regex `^(docs\/.+\.md|(README|CHANGELOG|CONTRIBUTING|LICENSE)\.md)$/i`),
  only `user_verification` is required — research/plan/write_tests/run_tests/review_security
  are automatically bypassed. Behavior/prompt `.md` files (`CLAUDE.md`, `SKILL.md`, any
  subdirectory `README.md`) are NOT eligible — they are treated as code.
  Use case: follow-up commits that tick a checkbox in `docs/todo.md`, append to
  `docs/history.md`, or refresh the user-visible description in root `README.md`.
  Replaces `check-docs-updated.js` and `check-tests-updated.js`
- `bash-guard.js` (merged allow-deny hook member, tool `Bash`) — Bash command classifier with four verdicts
  (deny → notify → allow → passThrough); full contract: [bash-guard.md](bash-guard.md).
- `rtk-rewrite.js` (PreToolUse, matcher: `Bash`) — when `RTK=on` in `.env`, rewrites
  eligible Bash commands to pipe their output through the RTK binary before it reaches
  the model, compressing repeated tokens to reduce LLM input size. Default OFF
  (`RTK=off`). Four passthrough guards (all returning `{}` — no modification): G-a
  (`isAgentsEmit`) passes framework scripts under `AGENTS_MAIN_ROOT` unchanged; G-b
  (`isMachineReadable`) passes commands producing porcelain/structured output (e.g.
  `git status --porcelain`, `git log --format=…`) unchanged; G-c (`isComposite`)
  passes compound commands (pipes, redirects, newlines, command substitution)
  unchanged; G-d (`isShellBuiltin`) passes shell builtins (`cd`, `echo`, `export`,
  etc.) unchanged. Only a single, non-machine-readable, non-framework, non-builtin
  command is wrapped. RTK config is managed by the RTK binary itself (installers
  run `rtk config` / `rtk config --create`, no hardcoded schema); guard logic
  lives in `hooks/rtk-rewrite.js`.
- `jev-shadow-pre.js` (PreToolUse) and `jev-shadow-post.js` (PostToolUse), matcher `Agent|Task` — when
  `JEV=on`, record Jev's answer beside a shadow-mode point's subagent dispatch; the subagent's result is
  adopted and both always exit 0. Default OFF (`JEV=off`). Contract and module map: [jev.md](../../jev.md).
- `pre-tool-use-askuser-jev.js` (PreToolUse, matcher: `AskUserQuestion`) — with `JEV` and `JEV_AUTO_CLARIFICATIONS` on, answers a dialog whose `metadata.source` dialog ID the classification table rates `low`, raised in a step the row names, through `updatedInput` when Jev is confident of every answer; otherwise prints nothing. Every identified dialog appends one route record; routes and levels: [jev.md](../../jev.md).
  `stop-premature-stop-guard.js` likewise asks Jev (continue-on-stop, question-on-stop) only where it would let the stop pass; a background task not yet reported back is never judged as a question. Contract: [jev.md](../../jev.md).
- `subagent-dispatch-prompt.js` (PreToolUse, matcher: `Agent|Task`, own group) — backstop for the
  `rules/shell-commands.md` Subagent Dispatch Prompts canonical lines: appends one (absolute rule path)
  unless one trimmed prompt line fully matches a form the agent type accepts; a JSON-object prompt gets it
  under `dispatch_directive`. A type in `RULES_INJECTED_AGENT_TYPES` gets the Follow form and accepts both;
  any other type gets the Read form and accepts only that ([dispatch-shape.md](../rules-injection/dispatch-shape.md)).
  Named agents whose `tools:` line has none of Bash/Write/Edit are skipped. Returns only `updatedInput`
  (all original fields carried forward), never a permission verdict; fail-open. Whether the host replaces
  or merges `updatedInput` is unverified (the TL3 spike is pending). Do not add another hook that returns `updatedInput`
  on the same matcher: the result of combining two such outputs is undefined.
- `workflow-mark.js` (PostToolUse) — intercepts `echo "<<WORKFLOW_MARK_STEP_step_status>>"` and
  `echo "<<WORKFLOW_RESET_FROM_{step}: {reason}>>"` via strict regex on `tool_input.command`. Supports `&&`-chained
  sentinel commands (all-or-nothing: any non-sentinel part rejects the whole command). Step sequencing
  is next-step-driven: the model queries `bin/workflow/next-step` after each completion rather than
  receiving a static prose hint. A sentinel it refuses is never silent (#2824): every handler reports through
  `hooks/workflow-mark/emit.js`, which writes the reason and next action to `additionalContext` and `systemMessage`
  and, for a refusal, also to stderr with exit 2 and a `[NOT APPLIED] ` prefix (`STRONG_CHANNEL`), because
  `additionalContext` alone reached neither the user's screen nor reliably the model. The strong channel is chosen
  without a live probe (the TL3 check in `tests/hooks/TL3-hook-posttooluse-output-channels.sh` is off by default).
  `hooks/lib/sentinel-receipt.js` records each sentinel's receipt and outcome. The handler context keeps `signalFatal`
  as an alias of `pushUnapplied`; the other handlers were not renamed
- `early-precommit-gate.js` (PreToolUse on command tools and `Skill`; PostToolUse on `Skill`, #3085) — runs the
  pre-commit checks where write_tests, write_code or docs ends, and denies while the commit would be blocked;
  PostToolUse only records that the `Skill` started ([../pre-commit-runner.md](../pre-commit-runner.md#early-run)).
- `gate-reset-from-sentinel.js` (PreToolUse, matcher `Bash|runInTerminal|runCommands`, #2852) — lets a canonical
  Bash `RESET_FROM` sentinel run without a prompt while no step it re-enters reaches the step reentry limit
  (#3143); `settings.json` has no static allow row for it. When the reset would take a step to the limit, it asks with
  `reentry-limit: <steps>` plus, per step, the facts of its last review (concerns left, open HIGH, files changed
  after it, the reentry note; `hooks/workflow-state/reentry/reason-block.js`, #3267), counting reentries from the
  step's reentry anchor ([../accept-sentinel-gate.md](../accept-sentinel-gate.md)), and records a `reentry_ask` bound to the call's `tool_use_id`; the reset handler applies
  the reset only when its own call carries that id, and otherwise writes nothing. A failed record or a missing
  `tool_use_id` denies. It also asks for a non-Bash tool, an unsafe sentinel body (`hasUnsafeSentinelBody`, shared
  with `scan-outbound.js`), a reset to a later step, a CONFIRM_* flag not off, or any error. The ask reason lists the
  past resets (`hooks/workflow-state/reentry/`). A valid B record of the user's upstream-inconsistency answer stands in
  for the CONFIRM_* ask, and a reset that re-enters no step is not counted (#3170, #3038): [../reset-gate-b-record.md](../reset-gate-b-record.md).
  `decideReset` (`hooks/gate-reset-from-sentinel/decide.js`, #3038) sorts every ask into three classes and judges
  the limit between them: (c) an unreadable state, stream or reset rows asks before the limit is judged, and says so;
  (b) an unknown step asks with the valid step names; (a) the structural asks above (later step, CONFIRM_* flag not
  off, profile or checkpoint) are judged after the limit. When an (a) ask, or an error after the limit check, meets
  a reached limit, the gate asks once with `<structural why>; reentry-limit: <steps>` and still records the
  `reentry_ask`, so approving it approves both and the reset applies.
- `record-upstream-b-answer.js` (PostToolUse, matcher: `AskUserQuestion`, #3170) — writes the `upstream_b_choice` events
  of a human B answer to the upstream-inconsistency dialog; fail-open. Contract: [../reset-gate-b-record.md](../reset-gate-b-record.md).
- `stop-sentinel-unapplied-notice.js` (Stop) — backstop for #2877 / #2902: scans the transcript (`stop-sentinel-unapplied-notice/scan.js`)
  for sentinels emitted by the main conversation that have a receipt but no applied outcome, and tells the user once
  through `systemMessage` only; it never blocks the stop. Sentinels a fork or subagent could not emit are
  handed back as a `RUN-IN-MAIN` line for the main conversation to emit
- `show-plan-link.js` — PostToolUse on the edit-write tool class and `assemble-mandatory.sh` commands. Runs when a final plan artifact (`*-(intent|outline|detail).md` directly under `~/.workflow-plans/`) is written, regardless of `CONFIRM_<STEP>`. It records the project host (from the hook input's `cwd`), publishes the file through plan-sync, then always emits `hookSpecificOutput.additionalContext` (`[plan-link]`): the blob URL plus the local path, or the local path plus a reason, for the model to write in its response text. The `systemMessage` breadcrumb (`[plan-file] <local path>` plus a `[plan-sync]` status line) is added only when there is no URL for a reason other than the project-host verdict (`host-mismatch`, `no-project-host`). Fail-open: a sync failure never aborts the hook or the workflow. Design and setup: [../plan-sync.md](../plan-sync.md).
- `confirm-checkpoint.js` (PreToolUse, CONFIRM sentinel) — reaches the dialog only when the Stop hook asked for the sentinel on the plan's present version (#2935, `hooks/confirm-checkpoint/dialog-gate.js`; the table is under `stop-confirm-plan-guard.js` below). Passing moves the state to `dialog-reached`, so of two concurrent echoes one passes. Anything else denies with the present line and the next step (`not-presented`, `dialog-reached`, `unpublished`, …), with no deny cap. A suspended session (`WORKFLOW_OFF`, abort) needs no state and writes none. The one fail-open is a hook input it cannot read, where not even the sentinel is known. Otherwise it emits the user-facing `systemMessage` plus `additionalContext` (`[plan-link]`); it never emits allow. The off waiver comes from `hooks/lib/confirm-gate/plan-gate.js` (`planGateState`), the same predicate `next-step --gate` uses; `ERROR` shows the dialog, and intent has no waiver.
  The same hook checks `USER_VERIFIED` (`hooks/confirm-checkpoint/user-verified.js`): the forge's PR head must be the local HEAD, and the state must ask for the sentinel on it. While `workflow-gate.js` would refuse the audit or the PM review, this hook stays silent and the state does not move. A pass emits the dialog context (`[user-verified] staged=…`, `staged-file=…`, `pr=<url> (#N sha7)`). A direct push or a bootstrap push has no PR and gets the staged context after the standalone-echo check alone.
  A bug fix adds its reproduction result on every path (#3229, `hooks/lib/reproduction-result.js`): the dialog context carries `[user-verified] reproduction: …`, so the user never approves a fix without seeing how its reproduction ended. A result that cannot be read denies with `reproduction-unreadable`, before the state moves.
  Before the approval only `bin/pr-link` shows the PR URL: it prints the `pr: <url> (#<N> <sha7>)` line once the PM review and the release audit let the release through, and otherwise what to do next. It and the `USER_VERIFIED` check above share one judgment (`hooks/workflow-gate/release-readiness.js`).
- `gate-plan-skill-advance.js` (PreToolUse, matcher: `Skill`) — denies `make-outline-plan` / `make-detail-plan` / `write-tests` while the preceding plan stage's approval is `unapproved` (#2277); every other state, including unreadable ones, passes silently. A deterrent only — the side-effect owners (`run-completion.sh`, the completion sentinels) fail closed.
- `deny-llm-pm-command.js` (PreToolUse, matcher: `Skill`) — denies a `Skill` call naming a state-changing PM skill (`PM_STATE_SKILLS` in `hooks/pm-session/names.js`) or a skill only the user may start a session with (`USER_ONLY_SPAWN_SKILLS`: `pm-spawn`, #3380) (a prefixed name is matched on its part after the last `:`), so the model never starts one (#3056); its deny text lets the model follow that `SKILL.md` only when the writer's `[pm-session] op=<op>` context shows the user's command is already recorded (see `docs/architecture/cross-session-messaging/pm-level.md#guard`); unreadable input is denied (fail-closed) and `WORKFLOW_OFF` does not bypass it.
- `block-direct-session-spawn.js` (PreToolUse, matcher: `Bash|runInTerminal|runCommands|PowerShell|Monitor`) — denies `claude --bg` (use `wf-spawn`), `pm-spawn`, and a `/pm-spawn` prompt handed to another `claude` (only the user starts a PM session, #3380). Fail-open on a mention or a line it cannot parse; no OFF marker bypasses it. Why: [../session-spawn.md](../session-spawn.md#entry-points).
- `block-send-user-file.js` (PreToolUse, matcher: `SendUserFile`) — denies the tool so a plan is shown by its plan-link line in the response text, never sent as a file. Any other tool or unreadable stdin passes with no output.
- `gate-plan-lang.js` (PreToolUse, matcher: `Write|Edit|MultiEdit|editFiles`) — rejects a write to a final plan artifact under the plans directory whose submitted text violates a strict `PLAN_LANG` (`english` / `japanese`) BEFORE the file changes (#2278). The unit of analysis is the per-edit fragment: each `edits[]` element carries its own path (inheriting the top-level one when absent) and is linted on its own, so an unclosed code fence in one fragment cannot hide prose in the next. The gate never reads the target file and never writes; the block reason is prefixed `[gate-plan-lang] PLAN_LANG=<policy>` and echoes only the violating lines, numbered relative to the fragment. Hint-tier policies and every error path approve silently. Why a PreToolUse gate when `check-plan-lang.js` already exists: a PostToolUse block lands after the bytes are on disk, so a non-compliant model could still confirm the stage. A `Write` to an intent artifact carries the whole document, so it also gets the intent `## Glossary` structure check (#2529), reported under `[gate-plan-lang] intent structure`; Edit fragments skip it because a headingless fragment is normal.
- `gate-worktree-notes-lang.js` (PreToolUse, matcher: `Write|Edit|MultiEdit|editFiles`) — the
  same pre-write treatment for `WORKTREE_NOTES.md` `## History Notes` / `## Changelog Notes`
  bullets against `DOCS_LANG_PUBLIC` / `DOCS_LANG_PRIVATE`, routed by the hook's own
  private-repo detection of the cwd (#2278). A fragment that carries one of the two headings is
  self-contained and linted alone; a headingless fragment (a bullet-only Edit) is judged on the
  reconstructed post-edit document, because only the file on disk says which section the bullet
  lands in. Unreadable file or an `old_string` absent from disk approve (fail-open); the
  PostToolUse checker below remains the backstop. Block prefix:
  `[gate-worktree-notes-lang] WORKTREE_NOTES.md language check failed`.
- `block-post-edit-size.js` (PreToolUse, matcher: `Write|Edit|MultiEdit`; renamed from `block-comment-block-size.js`, #2631) —
  dispatcher over two checks in `hooks/block-post-edit-size/`: `comment-block.js` (long comment block, #1894) and
  `file-size.js` (post-edit line or char count: over WARN adds advice, over HARD denies unless the edit shrinks the
  count). Results merge into one block or one advice. Each check fails open on its own. Marker honoring is per
  check: `file-size` is skipped only in `WORKFLOW_OFF` sessions and in sessions that never started a workflow
  (`WORKTREE_OFF` does not exempt); `comment-block` never honors `WORKFLOW_OFF`, and `COMMENT_BLOCK_ENFORCE=off`
  applies to it alone. Limits: `hooks/lib/size-limits.js` (SSOT; the table in `rules/coding/file-split.md` is
  generated) — not restated here. Session gating: `hooks/lib/size-session-gate.js`.
- Plan-size gates (#2631): `confirm-checkpoint.js` (PreToolUse) denies the CONFIRM of a plan artifact over HARD
  whatever `CONFIRM_{INTENT|OUTLINE|DETAIL}` says (the planner must compress it) and adds advice over WARN; the Stop-side
  counterpart is `stop-confirm-plan-guard.js` Layer 2 below. Both use the same session gate as `file-size`.
- Pre-commit size gate (`hooks/pre-commit.d/checks/size-gate.js`, run after the agents-repo gates, #2631) — one
  `bin/size-check --staged-auto --session-gate` call judges every staged file against the same SSOT. HARD blocks the
  commit; `size-check` rc 2 or rc 3 (infrastructure) and newline paths fail closed. A commit whose session id cannot
  be resolved is still checked.
- `block-case-markers.js` (PreToolUse, matcher: `Write|Edit|MultiEdit|editFiles`) — rejects a
  write leaving a NEW `.sh` test entrypoint (absent from HEAD, repo carrying `tests/lib/harness.sh`)
  with missing or malformed `case_begin`/`case_end` markers (#2388). Each MultiEdit element is
  judged against its own path; the post-edit content is rebuilt in memory (`hooks/lib/post-edit-content.js`)
  and checked by `bin/check-case-markers.sh` on a temp copy. editFiles and every error path approve;
  `hooks/pre-commit` is the backstop. Block prefix: `[block-case-markers]`. See
  [case-marker-gate.md](../case-marker-gate.md). It also blocks a test file that reads a prompt or
  docs `.md` as text (`PROSE_TEXT_READ` / `PROSE_LINE_COUNT`, #1452); see
  [prose-read-gate.md](../prose-read-gate.md).
- `check-plan-lang.js` (PostToolUse, matcher: `Write|Edit|MultiEdit|editFiles`) — post-write backstop for the plan-artifact language policy: strict tier blocks with the `[check-plan-lang] PLAN_LANG=<policy>` header, hint tier emits `additionalContext` only. Shares plan-artifact path resolution and violation formatting with the PreToolUse gate through `hooks/lib/plan-artifact-lang.js`, so the two surfaces cannot drift (#2278). It also runs the intent `## Glossary` structure check on the whole written document (#2529) and lists any such violation under `[check-plan-lang] intent structure` in the same block message.
- `check-worktree-notes-lang.js` (PostToolUse, matcher: `Write|Edit|MultiEdit|editFiles`) —
  post-write backstop for `WORKTREE_NOTES.md`; reads the file as written and lints the two
  target sections with the same routing (`safeIsPrivateRepo` from `hooks/lib/is-private-repo.js`)
  as the PreToolUse gate.
- `stop-confirm-plan-guard.js` (Stop) — Layer 2 and the plan-link check, with distinct reason
  prefixes. The former Layer 1, which blocked any plans-directory path in the last message, is
  removed: the local path is now part of the plan-link line. Layer 2 runs on EVERY Stop (#2278 removed the marker precondition): when a
  `CONFIRM_{INTENT|OUTLINE|DETAIL}` sentinel appears in the last assistant turn, it first re-lints the confirmed
  artifact against a strict `PLAN_LANG` (`[confirm-plan] Layer 2/plan-lang:`), blocks a plan over the
  HARD size limit (`[confirm-plan] Layer 2/plan-size:`, #2631), and then requires a
  stage-valid follow-up tool_use after the Allowed echo's result in the same turn (`[confirm-plan] Layer 2/follow-up:`);
  a denied echo needs none, and on a re-approval the resumed workflow operation counts too (#3314). The re-lint resolves `<sid>-<stage>.md` only for UUID or timestamp
  session ids; any other id, an absent or unreadable artifact, or a non-strict policy skips it.
  Presentation (#2935): one comparison decides everything — is the version shown, asked for or
  approved the same as the version now? A plan's version is its git blob id, a PR's is the commit
  its branch has on origin (`hooks/lib/presentation-version.js`). `pendingPresentation`
  (`hooks/lib/presentation-pending.js`) answers which approval the session waits for: the first step
  that is unsettled, or the first plan step approved on another version. A plan waits when its gate is
  not `OFF` and its review is settled (`stageReadiness`, shared with `next-step --gate`); a PR waits
  from the push until the release is approved. Neither waits while an audit's findings must be fixed
  first (release `hold`, plan `settled-block` or a `cap-reached` that cannot be accepted). `ready` says
  the audit is settled too, so the version may be approved once shown. How far the
  presentation has come is one file per session and member (`hooks/lib/presentation-state.js`:
  `present-asked`, `sentinel-asked`, `dialog-reached`). Within one version and one turn it only moves
  forward, so each continue comes at most once; only `dialog-reached` can go back, after the user
  rejected the dialog. The first matching row decides how the turn
  ends (`hooks/stop-confirm-plan-guard/ending.js`); the
  line counts wherever it stands in `last_assistant_message`:

  | Situation | Stop |
  |---|---|
  | No approval is awaited, or the step is paused and the reply has no line of it | Quiet |
  | It cannot be judged, the state cannot be written, or the time budget ran out | Notice |
  | Not `ready` or no line of this version, and a background task of any turn is still open | Quiet (its completion resumes the flow) |
  | The dialog was reached for this version in this turn, and the user did not reject it | Notice |
  | `ready`, and the reply shows this version | Continue: run only the sentinel echo with the Bash tool (text in the reply opens no dialog) |
  | Any other wait | Continue: the next step of the procedure — show the present line, publish the plan again, or go on with the audit |
  | That continue was already given in this turn | Notice |

  After a rejection the last rows apply again, so the dialog reopens in the same turn once the model
  has answered the user's comment (`hooks/lib/presentation-turn/echo-rejection.js`).

  A broken state file is discarded and the turn is judged as if none existed. When the turn id
  cannot be read, a first Stop records a placeholder id and a `stop_hook_active` Stop reuses the
  stored one; with none stored, that Stop is a notice.
  A notice is a `systemMessage` with the present line plus a supervisor finding; it never blocks.
  Time budget (#2936): one deadline from the process start (`hooks/stop-confirm-plan-guard/deadline.js`).
  A merge on the web opens no dialog, so a quiet Stop also asks about the reproduction result (#3229,
  `hooks/stop-confirm-plan-guard/web-merge-result.js`): while the web-merge poller waits and the reply
  lacks the result line, one continue asks for it, and the next Stop shows it in a notice instead.
  Each result is settled once; a new run or waiver is a new result.
  Stop block priority: while an approval is pending, the premature-stop guard (with Jev under it)
  takes the `pending-presentation` exemption, and supervisor-guard stays silent and leaves its state
  as it is (`hooks/lib/stop-block-priority.js`).
- `hooks/lib/transcript-reader.js` — the one transcript reader of the Stop and PreToolUse hooks (#2610); `readTurnTail` (#2936, window logic in `transcript-reader/tail-window.js`) reads from the end in a growing window until the caller's turn boundary and keeps the old full-read contract only for callers that need it. At Stop it waits until the transcript's last text block agrees with `last_assistant_message`, which only confirms the flush and is never judged as the body; a flush that never agrees reads as `undecidable` and the caller fails open. `splitTurns` and `isRealUserPrompt` give the turn boundaries that `lib/user-dialog-turn.js` and `lib/jev/conversation-point.js` read.
- `hooks/lib/background-wait.js` — `backgroundWaitOf(entries)` (#3172): `waiting` when a background task the turn launched has no `<task-notification>` with its tool-use id yet, `none`, or `undecidable`; never reads assistant text. `openBackgroundTasks(entries)` (#2935) lists the tasks of every turn read that have neither a completion notice nor a successful `TaskStop`; `openAgentLaunches(entries)` (#3382) lists the agents among them with their type and launch time.
- `workflow-run-tests.js` (PostToolUse, matcher: `Bash`) — marks `run_tests` from the machine-readable
  `RUN_CONTRACT` line emitted by `tests/run-all.sh`, never from a raw exit code (#1242, contract-trust).
  Detects test runner commands over the shared command IR (`hooks/lib/command-ir.js` `parse()` +
  `resolveEffectiveSegment()`), which resolves each segment's effective command through control-structure
  keywords and env-prefix assignments before matching path pattern (`tests/`) and known runner names — so a
  read-only command that merely names a test path inside a loop/condition header (e.g.
  `for f in tests/*.sh; do head "$f"; done`) is no longer mis-detected (#1330). Exec-position classification
  (which command-IR segments count as candidate emitters at all) and emitter-identity/provenance resolution
  are split into `hooks/workflow-run-tests/exec-model.js` and `hooks/workflow-run-tests/provenance-identity.js`
  respectively (#1273) — the former decides *where in the command* a test runner could legitimately execute,
  the latter decides *which segment's* output is attributable to a verified runner, flagging 2+ distinct
  verified emitters as `ambiguous` (same emitter appearing twice is not ambiguous by itself). Independently,
  `stdoutAttributed()` enforces byte-position invariants over the whole stdout string so a forged
  `RUN_CONTRACT`/`log_tail` line prepended or appended around the real payload cannot be parsed as
  authoritative: worker-dispatch payloads require `RUN_CONTRACT:` as the first line with exactly one
  unindented `log_tail: |` marker; run-all payloads require `RUN_CONTRACT:` as the last non-empty line.
  `complete` requires all of: run-all.sh provenance, unambiguous emitter attribution, stdout byte-attribution,
  exactly one well-formed `RUN_CONTRACT` line, `executed>0` and `fail==0` (and `write_tests` already
  satisfied). exit ≠ 0, any test command lacking a valid contract (ad-hoc runner, piped/compound run-all.sh,
  no-match), ambiguous emitter attribution, or an unattributed stdout region, demotes `run_tests` to
  `pending`. A run without provenance (no verified emitter) leaves a recorded `complete` `run_tests` unchanged;
  on failure it still stamps the test-failure risk and names the exits (`/run-tests` rerun, `<<WORKFLOW_MARK_STEP_run_tests_pending>>`);
  dispatch-unsettled routes are out of scope (#2011, `hooks/workflow-run-tests/provenance-gate.js`). Sentinel echoes, read-only
  commands, and git non-exec subcommands (resolved past leading global options) excluded. Any unrelated Bash call observed
  between an explicit completion sentinel and the next workflow-state read can retrigger this demotion (continuous
  re-verification, not a bug) — re-emit the completion sentinel immediately before checking workflow state if this happens.
  **Two recording routes (#2544).** Besides the stdout route above, a test-runner dispatch leaves
  `<stem>.outcome.json` in the session control dir (written only by the dispatcher, exclusive create).
  Every Bash call, whatever its command, first settles every unconsumed test-runner dispatch in
  dispatch order (#3063, `hooks/workflow-run-tests/dispatch-outcome.js`): a trusted outcome is recorded through the same
  judgement as stdout (`record-run.js`, the hook's only run_tests writer) and then marked
  `<stem>.ingested`; a replay of the same outcome bytes records nothing. Trust requires a regular file,
  a valid shape, matching worker/stem/session, the payload's SHA-256 and `cwd`, and a `.dispatched`
  marker; `failing_tests` is kept only when every name exists under that `cwd`. Only a grantable outcome (not late,
  not settled, dispatched after every settlement) may complete; a non-grantable green one is only marked
  ingested, any other only adds failures, and a full run settles no other dispatch (#3119). An unsettled
  dispatch has two exits, both writing `<stem>.abandoned` and neither completing `run_tests`: its owner
  is seen dead (owner probes run before the lock), or the user approves
  `WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED` (`hooks/workflow-mark/dispatch-abandon-handler.js`).
  Settlement holds the workflow-state lock (`withStateLock`), so
  concurrent hooks ingest one at a time. While any dispatch is unsettled, or the control dir cannot be
  scanned or the lock times out (`dispatch-unsettled`), a non-test call demotes a stale complete record, or a stdout-route record, to `pending`; a pending failure record
  that came from an outcome file (`outcome_source` set, a failing `run_outcome` or a non-empty `failing_tests`) is kept unless
  the control dir cannot be scanned, as it can only block, never complete. A test
  call's stdout may demote but never complete; the demotion message names every unsettled stem and both exits. `outcome_source` records which outcome bytes a state
  write came from; `bin/run-tests-baseline-evidence` refuses (exit 3) when any dispatch is unsettled
  or those bytes changed.
- `detect-worktree-conflict.js` (PostToolUse, matcher: `Bash|runInTerminal|runCommands`) — when a
  failed terminal command's stderr matches `fatal: '<branch>' is already used by worktree`, emits a
  single `additionalContext` guidance message (locate via `git worktree list`, finish with
  `/worktree-end` or reclaim with `/sweep-worktrees`). Non-blocking, fail-open on malformed input;
  success detection uses the shared 3-field contract (`exit_code ?? exitCode ?? success`).
  Deliberately limited to exactly one pattern + one message (#1443) — generalizing git-error
  guidance into a table is #1447's scope
- `postuse-shell-snapshot-repair.js` (PostToolUse + PostToolUseFailure, matcher: `Bash`) — rewrites a
  Windows-form `PATH` line in shell snapshots to POSIX form so Bash stops exiting 127; fail-open, never
  re-runs the failed command (#2221). See [../shell-snapshot-repair.md](../shell-snapshot-repair.md)
- `session-start.js` (SessionStart) — creates the workflow state, or inherits it from a proven ancestor on resume / compact ([Session ID flow](../workflow-runtime.md#session-id-flow)); outputs `hookSpecificOutput.additionalContext` (a top-level `additionalContext` never reaches the model) with the session_id, the recorded step statuses and CONV_LANG. It keeps to what must not be lost: its only child process is the ancestor read, cut off at 2 s; past that it writes a fresh state and says that nothing was inherited (#3380).
- `session-start-followup.js` (SessionStart, runs in parallel with the one above) — everything that may be slow: waits up to 1 s (3 s on resume / compact) for that state and never creates it, then adds the derived statuses, the `NEXT ACTION:` line from `bin/workflow/next-step`, the resume hint and the assigned PM; with or without a state it repairs the repo ignore and Windows-form shell snapshots, shows the PM inbox and warns on settings drift. Also runs zombie cleanup (#3380).
- `session-start-peer-address.js` (SessionStart, every source) — writes the peer address record from
  `CLAUDE_CODE_MESSAGING_SOCKET` and the session epoch that bounds the peer ref ledger (#3056 p3); prints
  nothing, fail-open. Staged resolution: [destination-resolution.md §2a](../../cross-session-messaging/destination-resolution.md)
- `post-tool-use-peer-ref.js` (PostToolUse, matcher `ListAgents`) — records this session's ListAgents ref
  from the own-session line of the result into the peer ref ledger (#3056 p3); prints nothing, fail-open
- `post-compact.js` (PostCompact) — re-injects session_id into conversation context after
  compaction so the transcript retains the marker for future inheritance lookups
- `gate-session-handover.js` (PreToolUse), `stop-session-handover.js` (Stop), `session-handover-prompt.js`
  (UserPromptSubmit) — hand a session over to a fresh one; see [session-handover.md](../../../session-handover.md)
- `instructions-loaded-audit.js` (InstructionsLoaded) — classifies ONE loaded instruction
  file per firing (the host dispatches per file, asynchronously, in separate processes)
  and publishes a receipt under `<workflowDir>/<sid>.instructions-loaded/`. Verdicts:
  `ok` / `S-MISSING` / `S-MALFORMED` / `S-LEAK` / `unreadable`; `S-MISSING`+ emit one
  supervisor finding per verdict change. Always exits 0 with empty stdout (fail-open) —
  blocking is the static checker's job (`bin/check-on-demand-rules.sh`). See
  [rules-injection.md](../rules-injection.md)
- `stop-ranked-blockers.js` (Stop, #3382) — runs `supervisor-guard.js` and then
  `stop-verbatim-display-guard.js` in one process, so one Stop gives at most one of their blocks. The
  supervisor's block is passed through as it is; otherwise its other output (`systemMessage`,
  `additionalContext` at the top level or in `hookSpecificOutput`) is merged into the display guard's
  answer. A guard that crashes or times out never hides the other one.
- `stop-verbatim-display-guard.js` (Stop, run by the entry above, #3382) — keeps a body a CLI registered
  for display (`hooks/lib/verbatim-display/`: the Final Report, the session-close findings, the PM
  dashboard) from staying in the tool result only:
  - **Unshown body** — blocks once per turn and registration; the reason carries the body itself to print.
  - **Shown body** — records that the findings were surfaced, and asks once per registration to resume
    `/session-close` while its closing marks are open.
  - **Undecidable body** — never blocks; writes the kind and the reason on one stderr line (#2944).
  - **Exits** — silent under `WORKFLOW_OFF`, for an aborted workflow (`hooks/lib/workflow-exits.js`, which
    also holds the exit text of every reason), and while a plan presentation awaits approval. When it
    already asked in this turn it lets the Stop pass with a `systemMessage` and a warning finding.
  - **Priority** — `stop-premature-stop-guard.js` and the Jev consult under it take the
    `pending-verbatim-display` exemption while this guard is about to ask. The row comes before
    `step-in-flight`, which alone would let Jev consult.
  - **Close not run** — `stop-premature-stop-guard.js` owns this case. At `pre_final_report_gate` it asks
    for `/session-close`, or first for a supervisor review that is `pending` or `in_progress` with no agent
    running, and lets the Stop pass while every such review runs (`stop-premature-stop-guard/close-lane.js`).
  - **Transcript lookup (#2843)** — `ExitWorktree` can move the transcript, so when the given
    path yields no usable lines the shared reader (`hooks/lib/transcript-reader.js`) looks the
    file up once more by session id: the cwd's project dir first, then a bounded one-level scan
    (`transcript-reader/locate.js`).
- `check-cross-platform.js` (PreToolUse, matcher: `Bash`) — blocks `git commit` when
  platform-specific files (`install/win/` ↔ `install/linux/`) are staged without counterpart
  changes. Skip mechanisms: `.cross-platform-skiplist` (permanent, base tool names) and
  `.git/.cross-platform-reviewed` (one-time, HEAD hash)
- `enforce-worktree.js` (PreToolUse, matcher: `Bash|Edit|Write|MultiEdit`) — when
  `ENFORCE_WORKTREE=on` (default), blocks writes from the main worktree regardless
  of branch, and blocks default-branch edits. Main-worktree detection: `--git-common-dir
  == --git-dir` (linked worktrees have differing values). Default-branch detection:
  `refs/remotes/origin/HEAD` → local `main`/`master` → `init.defaultBranch` → fallback
  `main`. Override via `DEFAULT_BRANCHES=develop,trunk,...` (comma-separated).
  Allows: HEAD unborn, detached HEAD, files outside any git repo, `git worktree
  add/remove/prune` lifecycle commands, PowerShell `New-Item -ItemType Directory`
  (target resolves outside the repo, or under the session scratchpad / `WORKFLOW_PLANS_DIR`),
  and Bash writes whose targets ALL resolve under the session scratchpad
  (`<os-tmpdir>/claude/`, scoped to `$SCRATCHPAD` when set) or `WORKFLOW_PLANS_DIR`
  (heredoc/redirect forms included). The workflow-gate early gate allows the same two
  destinations through the same predicate (#2108, `hooks/workflow-gate/early-gate-allowlist.js`),
  so an agent blocked by one hook is not handed a different answer by the other. Non-directory `New-Item`, in-repo targets, quoted
  paths that expand into the repo, and mixed/unresolvable target sets stay fail-closed.
  Defense-in-depth at commit time via the `enforce-worktree` check of `pre-commit`
  (`hooks/pre-commit.d/checks/enforce-worktree.js`). Falsy values
  (`off|0|false|no|disabled`, case-insensitive) opt out.
  Path coverage (`ENFORCE_WORKTREE_EXCLUDE`), gh command classification, dispatch provenance
  (#2064), additional repos, quote-span analysis, the trust anchor for the running script's own checkout, the
  worker-dispatch sanction (#1643, #1673) and the heredoc gate widening (#2120/#2121) are
  detailed in [enforce-worktree.md](enforce-worktree.md).
- `post-push-workflow-reset.js` (UserPromptSubmit) — detects push milestone:
  if `last_pushed_sha` (recorded by `workflow-mark.js` on a successful `git push`)
  equals current HEAD, resets workflow step `branching_complete` to pending and
  clears `last_pushed_sha`. Forces fresh branch/worktree creation for the next task.
- `lang-inject.js` (UserPromptSubmit) — per-turn re-injection of the `CONV_LANG`
  directive to counter language drift in long sessions (lost-in-the-middle); additionally
  injects the `PLAN_LANG` directive when `isPlanning()` is true (any of
  `clarify_intent`/`outline`/`detail` not complete/skipped) so plan artifacts are steered
  before they are written. Directive text is the shared SSOT from `getConvLangInjection`
  / `getPlanLangInjection` (`hooks/lib/conv-lang.js`, `hooks/lib/lang-config.js`), the same
  source consumed by `subagent-start.js` (which injects `PLAN_LANG` for every subagent type
  whenever the policy is not noop, so a mis-dispatched `general-purpose` planner still receives
  it). Fail-open: any error yields `{}`.
  Wording SSOT, every injection point and the autonomous-run re-injection (`conv-lang-reinject.js`,
  which carries `CONV_LANG` and, in a PM session, the PM instructions + QCD-KPI block through the shared
  `hooks/lib/periodic-reinject.js`; SessionStart and PostCompact reset its count):
  [lang-directives.md](../lang-directives.md). QCD-KPI block: [qcd-kpi.md](../qcd-kpi.md#injection).
- `codegraph-context-inject.js` (UserPromptSubmit) — forwards the upstream CodeGraph prompt-hook's
  OUTPUT as `additionalContext`, without ever running `codegraph install` (which would rewrite
  `~/.claude/CLAUDE.md` and register the hook itself). Gated three ways before it spawns anything:
  `CODEGRAPH=on`, a `.codegraph/codegraph.db` found within six levels above the payload cwd, and a
  scope gate that refuses the home directory and any filesystem root — upstream's own exclusion,
  ported. Fail-open at every step: a missing flag, a failed spawn, a non-zero exit, empty output, or
  any throw all yield `{}` and exit 0, so a prompt is never blocked or delayed past the 5s timeout.
- `progress-nudge.js` (UserPromptSubmit, PostToolUse matcher `""`, Stop) — in the active period and
  main conversation only, injects a `[progress check]` request to update `session-progress.md`; PostToolUse
  leaves after a stat-only pre-check unless something could fire. Kinds, cap, Stop handling, state:
  [progress-file.md — Progress request](../progress-file.md#progress-request).
  Fail-open: any error yields `{}`.
- `user-prompt-submit-wf-init-mark.js` (UserPromptSubmit) — when the user's prompt invokes `/workflow-init`
  (detected via `promptInvokesWfInit` in `hooks/lib/step-in-flight-policy.js`), records `workflow_init`
  as `in_progress` via `hooks/lib/wf-init-begun-mark.js` (#1633). A slash command expands to prompt text
  rather than a Skill tool call, so `postuse-step-in-flight-mark.js` cannot see it; this hook closes that
  gap. Fail-open throughout: a missed mark only delays the "begun" read in the workflow gate.
- `user-prompt-submit-turn-id.js` (UserPromptSubmit) — gives each user prompt a fresh random id in
  `<sid>.control/prompt-turn.json`, which plan-sync uses to fold one prompt's plan writes into one
  commit (#2768, [plan-sync/turn-commit.md](../plan-sync/turn-commit.md)). It removes the previous
  file before writing, so a failed write leaves no id rather than the previous prompt's. No network.
  Fail-open throughout: a missing id only makes plan-sync append a commit instead of replacing one.
- `user-prompt-submit-issue-title.js` (UserPromptSubmit) — names the session through `sessionTitle`
  (#299, #2668) built by `composeSessionName` from a typed `/workflow-init` whose arguments are issue tokens (`#N`, or a bare `N` when every word is one) or the intent's `## Issues`; format and
  ` sid-xxxxxxxx` suffix, 200-unit length and `#N` display: [cross-session-messaging.md §2](../../cross-session-messaging.md#2-session-name-format).
  Titles come from the forge tracker (`issueTitle`), cached in `<first_session_id>.control/issue-title.json` (a session
  without workflow state uses its own control dir) with the home repo (kept while the git config's path, mtime and size match) and the title and rename tool calls of the transcript (re-read past a hashed anchor, #3026).
  A user's name stays; the session's own record, `<sid>.control/issue-title-own.json`, helps tell it from the hook's ([§2](../../cross-session-messaging.md#2-session-name-format)).
  Where the session's app has a means (#3326, #3396), a new name also adds context that has the model carry it over: a summary of the request for a `none` name (once per session), the same name otherwise ([session-title.md](../../cross-session-messaging/session-title.md)).
  There, the `none` name waits a prompt when `/resume-session` is typed. Fail-open: errors never stop the prompt.
- `user-prompt-submit-pm-spawn.js` (UserPromptSubmit, 10 s) — starts a background PM session when the user typed `/pm-spawn`, and passes the result to the model as `[pm-spawn]` context; prints nothing for any other prompt and never blocks one (#3380). See [../session-spawn.md](../session-spawn.md).
- `pm-duties-slot.js <k>` (SessionStart, UserPromptSubmit; k = 1..3, one registration each) — prints part k of the
  PM duties in the same event as part 0 (#3056 p3), gated only on facts that event's writes do not change; prints
  nothing otherwise. Split delivery, gate and backstop: [pm-level.md](../../cross-session-messaging/pm-level.md).
- `record-off-skill-invocation.js` (UserPromptSubmit) — records PROVENANCE for the EMERGENCY OFF
  escape hatch (#1780). `UserPromptSubmit` is an event the model cannot trigger, so a marker written
  from it is evidence the human acted: a prompt invoking `/enforce-workflow-off` writes
  `<workflowDir>/<sid>.off-emergency-invoked`, any other prompt clears a stale one.
  `workflow-mark/enforce-override-handlers/off-clearance.js` consumes and unlinks it when the
  emergency sentinel fires, stamping the `escape_hatch_event` audit record and the override marker
  with `provenance=user_skill_invocation` or `provenance=unattributed`. Evidence only, never a gate —
  absence never blocks the override, and `unattributed` means "not provably user-invoked" (a user who
  asks in prose rather than typing the slash command is under-attributed by design).
  What `user_skill_invocation` asserts is bounded, and the marker payload is what bounds it
  (`hooks/lib/off-emergency-provenance.js` is the shared writer/reader contract): the human typed a
  slash command resolving to the `enforce-workflow-off` skill, within the freshness window, and that
  skill covers the target being activated. It asserts nothing about the reason text, and nothing about
  a target outside the set the marker names — the typed plugin namespace is deliberately not recorded,
  since it is attacker-choosable prompt content, so the marker carries the resolved skill name instead.
  Attribution is contingent on the marker being successfully CONSUMED: if the unlink fails, provenance
  downgrades to `unattributed` and the audit record carries a `provenance_notes=` explanation, because
  a marker that survives could otherwise vouch for several activations from one invocation. Every other
  unverifiable case (stale, future-dated, corrupt, missing binding fields) downgrades the same way. The marker
  basename is in the `hooks/lib/protected-basenames.js` protected set, so `block-clearance-token-write.js`
  refuses `Edit`/`Write`/`MultiEdit`/`editFiles`/`NotebookEdit` calls naming it and refuses Bash write
  targets that spell it — literally, via backslash escapes or intra-word quoting, via a glob, or via a
  `$VAR` the same command line assigns. That is a best-effort deterrent, not proof of unforgeability:
  the hook's TRUST MODEL comment enumerates what remains out of reach (dynamic path construction,
  base64, alternate interpreters, edits to the hook itself). Nothing depends on it being airtight —
  provenance is an audit signal, never a gate, so a forged marker grants no clearance; it only
  mislabels the audit record. Fail-open: any error yields `{}`.
- **Protected-basename boundary: suffix, then stem (#2108)** — a basename used to be protected on its
  SUFFIX alone (`*.workflow-off`, `*.gh-env`, …), which caught every unrelated file that happened to
  end that way, since a scratchpad note named `issue-2108-survey.md` shares no clearance with the
  marker files. The decision now needs both halves: the suffix, AND a stem that could actually be
  opened by a clearance reader — every reader opens exactly `path.join(dir, sid + ".<kind>")`, so only
  a stem that IS an effective session id can confer clearance. `isClearanceBearingStem()` in
  `hooks/lib/protected-basenames.js` owns that predicate; `hooks/lib/active-session-ids.js` observes
  the candidate sids (the hook payload's session id, the resolved session id, and the stems present in
  the workflow dir) and reports whether that observation was COMPLETE.
  Two named exceptions keep the narrowing from cutting into real coverage. **Per-route spelling**: the
  `Edit`/`Write` route matches a stem exactly (`spelling:"clean"`), but the Bash route
  (`spelling:"bash"`) can only match a non-alphanumeric-bounded tail, because bash-word unquoting
  collapses `C:\wf\<uuid>` to `C:wf<uuid>` — so on that route a stem carrying any character outside
  `[A-Za-z0-9._-]` is unprovable normalization residue and stays protected. **Fail-closed on
  unobservable**: if the sid observation is incomplete (unreadable workflow dir, any throw), no
  narrowing is applied at all and behaviour is identical to the pre-#2108 suffix-only rule. A glob
  candidate keeps matching on suffix alone for the same reason — its post-expansion stem is unprovable.
  Residual risk (R2b): a file whose stem genuinely IS an active session id but which is not a clearance
  artifact remains protected, and, in the other direction, an attacker who can already learn the
  session id gains nothing here that the pre-change rule denied them — the narrowing only removes
  false positives, it never widens what a caller may write.
- **Outbound content and the verdict review** — the verdict review runs on **every**
  `/issue-create` candidate; there is no on/off toggle, and the only condition that skips it
  is `codex` being absent from `PATH`. It sends the proposed issue text AND the bodies of the
  surveyed candidate issues to codex. Server-side web search (`-c tools.web_search=true`) is
  opt-in via `ISSUE_VERDICT_WEB_SEARCH` (default off); when enabled, model-composed queries
  derived from that text also reach an external search engine. That second hop is bounded by
  prompt constraint only — the prompt forbids repository names, URLs, issue numbers,
  organization names and other identifying tokens in queries, and requires symptoms to be
  paraphrased generically — which is not mechanically enforceable. The reverse direction
  (codex output reaching GitHub) is scanned by `gh_outbound_guard` before any comment is
  posted, and a web-search hit alone may never justify suppressing a filing.
- **Model-conditional prompt injection** — `hooks/lib/verbose-prompt.js` is the language-injection
  provider's sibling: a pure provider holding the single definition of a one-line procedure-hardening
  directive, injected only for models whose identifier matches `VERBOSE_PROMPT_MODELS`. Keeping the
  text in `hooks/lib/` rather than `rules/*.md` is what makes it cost zero context while the flag is
  off. Which model is driving the session is resolved once at SessionStart from the hook payload's
  `model` field, and frozen in the session state file (`session_model` + `verbose_prompt`), so later
  reads never re-decide. Three consumers: `session-start.js` (resolves, freezes, then injects) and
  `post-compact.js` (read-only re-injection after compaction), plus `subagent-start.js` (parent
  session's flag; see [lang-directives.md](../lang-directives.md)). Fail-open throughout: an unresolvable
  model, an unusable session id, or an unwritable state directory all yield no injection.
  The directive names the five observed failure modes of less compliant models — skipping skill
  steps, summarizing over a prescribed command's output, editing append-only documents directly,
  dispatching a subagent under a type other than the one the skill names, and drafting plan
  artifacts outside `PLAN_LANG` (#2278) — and its exact wording lives only in that module.

