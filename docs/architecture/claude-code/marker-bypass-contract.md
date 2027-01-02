# Marker Bypass Contract

Session-scoped markers grant bypass only to the enforcement hooks explicitly listed in
the Honoring-hooks table below. This document defines the cross-hook honoring contract,
the session-ID resolution chain used in the git hook context, and the return-code
semantics of the pre-commit marker probe.

## Markers

Two marker files live under `getSessionStateDir(sid)` (resolved as `$WORKFLOW_STATE_DIR` if set,
otherwise `~/.workflow-state/`):

| Marker file | Created by | Scope |
|---|---|---|
| `<sid>.workflow-off` | `<<WORKFLOW_ENFORCE_WORKFLOW_OFF: reason>>` sentinel | See Honoring hooks — bypasses only the hooks marked Yes there |
| `<sid>.worktree-off` | `<<WORKFLOW_ENFORCE_WORKTREE_OFF: reason>>` sentinel | See Honoring hooks — bypasses only the hooks marked Yes there |

`WORKFLOW_OFF` subsumes `WORKTREE_OFF`: when `.workflow-off` is present, all hooks that
check `.worktree-off` treat it as also active.

## Honoring hooks

Inclusion criterion: every PreToolUse hook registered in `settings.json`, and every hook whose own
files (the entry, `hooks/<name>/`, `hooks/lib/<name>/`) call `isWorkflowOff` / `isWorktreeOff` from
`hooks/lib/session-markers.js`, plus `hooks/pre-commit` (whose Node body in `hooks/pre-commit.d/` calls them
for the git context — see Session-ID resolution below). This is a
grep-derivable criterion (`grep -rl "isWorkflowOff\|isWorktreeOff" hooks/`), not an
enumerated guess: a hook absent from this table does not call either function and is
never bypassed. This table is the SSOT (CPR-SSOT); no other document enumerates
exceptions independently.
Since #2037 removed the curated excerpt that `rules/workflow-off.md` used to carry, this
table is not merely canonical but the **only** enumeration that exists — a rule file
answering "which hooks does my marker bypass?" links here rather than restating a subset.

| Hook | Layer | Honors `.workflow-off` | Honors `.worktree-off` |
|---|---|---|---|
| `hooks/enforce-worktree.js` | PreToolUse | Yes | Yes |
| `hooks/block-dotenv.js` | PreToolUse | Yes | No |
| `hooks/block-history-direct.js` | PreToolUse | Yes | No |
| `hooks/block-memory-direct.js` | PreToolUse | Yes | No |
| `hooks/scan-outbound.js` | PreToolUse | **No** | **No** |
| `hooks/block-credentials.js` | PreToolUse | **No** | **No** |
| `hooks/bash-guard.js` | PreToolUse | **No** | **No** |
| `hooks/lib/early-write-gate.js` (shared predicate, consumed by `hooks/bash-guard/judge.js` and `hooks/workflow-gate/early-gate.js`) | lib | Indirect (see note below) | No |
| `hooks/block-shell-config.js` | PreToolUse | **No** | **No** |
| `hooks/block-clearance-token-write.js` (per check: the placement guard honors WORKFLOW_OFF only; the token and marker write blocks honor neither) | PreToolUse | Partial (placement guard only) | **No** |
| `hooks/block-subagent-sentinels.js` | PreToolUse | **No** | **No** |
| `hooks/gate-plan-skip-sentinel.js` | PreToolUse | **No** | **No** |
| `hooks/check-cross-platform.js` | PreToolUse | **No** | **No** |
| `hooks/block-capture-echo.js` | PreToolUse | **No** | **No** |
| `hooks/check-japanese-in-docs.js` | PreToolUse | **No** | **No** |
| `hooks/confirm-checkpoint.js` (per check: the pre-confirm audit, presentation-state, `USER_VERIFIED` PR-head and `USER_VERIFIED` reproduction-result checks honor WORKFLOW_OFF only; the size and standalone-echo checks honor neither) | PreToolUse | Partial (all but size and standalone echo) | **No** |
| `hooks/gate-plan-skill-advance.js` | PreToolUse | **No** | **No** |
| `hooks/deny-llm-pm-command.js` | PreToolUse | **No** | **No** |
| `hooks/block-direct-session-spawn.js` | PreToolUse | **No** | **No** |
| `hooks/user-prompt-submit-pm-spawn.js` | UserPromptSubmit | **No** | **No** |
| `hooks/block-send-user-file.js` | PreToolUse | **No** | **No** |
| `hooks/block-tests-direct.js` | PreToolUse | **No** | **No** |
| `hooks/supervisor-off-proposal-shim.js` | PreToolUse | Yes | Yes (only when the OFF proposal's target is `worktree`) |
| `hooks/workflow-gate.js` | PreToolUse | Yes (the plan-impact check of `hooks/workflow-gate/plan-impact-checker.js` included) | Yes (skips the unstaged-tracked Gate 1 check AND makes the Tier 3 worktree-entry early gate return `verdict: "dormant"`) |
| `hooks/enforce-issue-close.js` | PreToolUse | Yes | No |
| `hooks/enforce-issue-create.js` | PreToolUse | Yes | No |
| `hooks/confirm-forge-target-ownership.js` | PreToolUse | No | No |
| `hooks/protect-user-block.js` | PreToolUse | No | No |
| `hooks/stop-confirm-plan-guard.js` (per check: the approval continue and notice honor WORKFLOW_OFF, through `hooks/lib/presentation-pending.js`; the reproduction-result continue honors it too, its notice does not; Layer 2 honors neither) | Stop | Partial (continue and notice only) | No |
| `hooks/stop-premature-stop-guard.js` | Stop | Yes | No |
| `hooks/stop-ranked-blockers.js` (runs `hooks/supervisor-guard.js`, which has its own row, then `hooks/stop-verbatim-display-guard.js`) | Stop | The display check, through `hooks/lib/workflow-exits.js` | No |
| `hooks/stop-l2-findings-display.js` | Stop | Yes | No |
| `hooks/supervisor-guard.js` | Stop | Yes | No |
| `hooks/supervisor-trigger.js` | PostToolUse | Yes | No |
| `hooks/record-finding-approval-prompt.js` | UserPromptSubmit | **No** | **No** |
| `hooks/record-finding-approval-answer.js` | PostToolUse | **No** | **No** |
| `hooks/pre-commit` (worktree-isolation gate + prompt-extraction backstop) | git pre-commit | Yes | Yes |
| `hooks/enforce-system-ops.js` | PreToolUse | **No** | **No** |
| `hooks/block-post-edit-size.js` (per check: `file-size` honors WORKFLOW_OFF only; `comment-block` honors neither) | PreToolUse | Partial (`file-size` only) | **No** |
| `hooks/pre-commit.d/checks/size-gate.js` (size gate run by `hooks/pre-commit`) | git pre-commit | Yes (also skipped in sessions that never started a workflow) | **No** |
| `hooks/block-case-markers.js` (per check: the prose-read CLI honors WORKFLOW_OFF only; the other CLIs honor neither) | PreToolUse | Partial (prose-read CLI only) | **No** |
| `hooks/postuse-step-in-flight-mark.js` | PostToolUse | **No** | **No** |
| `hooks/user-prompt-submit-mechanism-check.js` | UserPromptSubmit | **No** | **No** |
| `hooks/postuse-shell-snapshot-repair.js` | PostToolUse, PostToolUseFailure | **No** | **No** |
| `hooks/jev-shadow-pre.js` | PreToolUse | **No** | **No** |
| `hooks/jev-shadow-post.js` | PostToolUse | **No** | **No** |
| `hooks/subagent-dispatch-prompt.js` | PreToolUse | **No** | **No** |
| `hooks/block-pm-state-write.js` | PreToolUse | Yes | No |
| `hooks/block-sweep-issues-auditor-write.js` | PreToolUse | Yes | No |
| `hooks/block-session-wait-write.js` | PreToolUse | **No** | **No** |
| `hooks/merged-allow-deny.js` (runs `block-dotenv`, `block-credentials`, `bash-guard`, `block-capture-echo` and `preuse-auto-approve` in one process) | PreToolUse | Per member (see the member rows) | **No** |
| `hooks/pre-tool-use-askuser-jev.js` | PreToolUse | **No** | **No** |
| `hooks/block-main-audit-verdict.js` | PreToolUse | **No** | **No** |
| `hooks/rtk-rewrite.js` | PreToolUse | **No** | **No** |
| `hooks/pre-bash-repo-ignore.js` | PreToolUse | **No** | **No** |
| `hooks/gate-reset-from-sentinel.js` | PreToolUse | **No** | **No** |
| `hooks/gate-plan-lang.js` | PreToolUse | **No** | **No** |
| `hooks/gate-worktree-notes-lang.js` | PreToolUse | **No** | **No** |
| `hooks/early-precommit-gate.js` | PreToolUse, PostToolUse | Yes | No |
| `hooks/gate-session-handover.js` | PreToolUse | **No** | **No** |
| `hooks/workflow-mark.js` (per check: the pre-confirm audit cap-acceptance record honors WORKFLOW_OFF only; every other mark honors neither) | PostToolUse | Partial (cap-acceptance record only) | **No** |

`bin/check-md-contracts.sh` (the `marker-table` check) keeps this table in step with `settings.json` and the marker calls; see [md-contracts-check.md](md-contracts-check.md).
`hooks/pre-tool-use-askuser-jev.js` and `hooks/gate-reset-from-sentinel.js` read the session profile, whose PM type is `off` under `.workflow-off`; that is a profile value, not a bypass, so both stay **No/No**.
`hooks/gate-session-handover.js` has its own exit, the user-approved `WORKFLOW_SESSION_HANDOVER_SKIPPED` sentinel ([session-handover.md](../../session-handover.md)), so no marker lifts it.
`hooks/user-prompt-submit-pm-spawn.js` calls neither function. It is listed because it shares the user-only rule of PM sessions with the two hooks above it: no marker lets a session start skip the checks of [session-spawn.md](session-spawn.md).

`hooks/workflow-gate.js` has one check no marker lifts: the `AUTO_MERGE_PR=off` release refusal
(`hooks/workflow-gate/release-channel-judge.js`, #2527). It runs before the `.workflow-off`
approve, so on a pull_request delivery with `AUTO_MERGE_PR=off` Claude's own merge to a protected
branch is denied whatever markers exist — the human's merge on the web is the release approval.
It is a guard against the recognised merge commands (`hooks/lib/merge-detect.js`), not a
substitute for branch protection: a merge issued in a form the detector does not recognise is
not refused.

`hooks/pre-commit` honors both markers for **two separate checks**: the worktree-isolation
gate (the `enforce-worktree` check: "commits from main worktree are blocked" / "commits to
protected branch" guard) and the prompt-extraction backstop (the `prompt-extraction` check,
issue #1642). Both checks read the same markers via the shared `sessionMarkerOff()` of
`hooks/pre-commit.d/lib/support.js`. The permanent escape hatch for the prompt-extraction backstop is the committed
`.prompt-extraction-allowlist` file; the session markers are for emergency bypass only.

Note that prompt-extraction violations are a reversible quality concern, not secret leakage,
which is why markers bypass the backstop here (unlike the `outbound-scan` check, which is
unconditional — secret leakage is irreversible). Users needing permanent per-file exemptions
should use `.prompt-extraction-allowlist` instead of session markers.

The private-info scanner (the `outbound-scan` check) that runs later in the same hook is **not**
bypassed by markers — secret leakage protection is unconditional on the git side.
The case-marker gate in the same hook (the case-marker gate of the `tests-frontmatter` check, #2388) is not bypassed by markers either.
The prose-read gate of the same `tests-frontmatter` check (#1452) is the exception: the session WORKFLOW_OFF marker lifts it (WORKTREE_OFF does not), and a marker-read failure keeps the block. See [prose-read-gate.md](prose-read-gate.md).
Users who need WORKFLOW_OFF semantics for staged secrets must add the entry to
`.private-info-allowlist`.

`hooks/postuse-step-in-flight-mark.js` and `hooks/user-prompt-submit-mechanism-check.js`
(#2013 / #1979) read no marker at all. Neither one enforces anything: the first records the
current step `in_progress` when a dispatch tool runs, the second reports a stalled step at
the next user turn. There is nothing for a session override to suspend, so they are listed
**No/No** rather than left out of the table (CPR-ORTH — absence would be indistinguishable
from an oversight). The `.stall-reported` ledger they write is protected state, not a
bypass: see `hooks/lib/protected-basenames.js`.

`hooks/jev-shadow-pre.js` and `hooks/jev-shadow-post.js` (#2460) are **No/No** for the same
reason: they record a shadow comparison and never block, so a session override has nothing
to suspend. Their only switch is `JEV` — see [jev.md](../jev.md).

`hooks/record-finding-approval-prompt.js` and `hooks/record-finding-approval-answer.js` (#2019, #3329) are **No/No**:
they only record what the user typed or chose, which G0 of `/issue-create` consumes, and never block.
Those records are protected state, not bypass markers (`hooks/lib/protected-basenames.js`); a session override
neither creates them nor lets CC write them. Format and lifetime: [filing-approval.md](filing-approval.md).

`hooks/subagent-dispatch-prompt.js` (#2263) is **No/No** as well: it only rewrites a dispatch
prompt through `updatedInput` and never blocks, so there is no marker for it to read.

`hooks/gate-plan-skill-advance.js` (#2513 / #2277) reads no marker, and `hooks/confirm-checkpoint.js`
reads `.workflow-off` for two checks. The pre-confirm audit check (#2853) is skipped as the user exit
when the audit can neither settle nor be accepted (ARP-EXBG); `next-step --gate` skips the same judgment
on the same marker and keeps its CONFIRM action. The presentation state and the PR head (#2935) are not
checked because the Stop hook asks for no approval then, so the state an echo needs would never form; the
user still decides in the dialog. An aborted workflow is treated the same way. With no marker, the
presentation check is waived only by `CONFIRM_{INTENT|OUTLINE|DETAIL}=off`, read through the shared plan
gate (`hooks/lib/confirm-gate/plan-gate.js`), which never covers intent. The size check is never lifted. The Skill gate denies only on an `unapproved` stage; a session with no
state file reads as `not-applicable` and passes, so work outside the workflow is never stopped.

For the reproduction result of a bug fix (#3229), `.workflow-off` lifts only the denial in
`hooks/confirm-checkpoint/user-verified.js` and the continue in
`hooks/stop-confirm-plan-guard/web-merge-result.js`. A result that can be read is still shown, in the
dialog context or in a notice, because the user approves the release under the marker too.

`hooks/scan-outbound.js` does not reference the marker at all — its PreToolUse private-info
scan is unconditional, symmetric with the git-side `outbound-scan` check above (CPR-ORTH). Users
who need to bypass a specific match must use `.private-info-allowlist` instead.

`hooks/bash-guard.js` does not read either marker directly either (CPR-SC): the only
leverage a marker has over it is indirect, through the C6 interlock. `earlyWriteGateStatus`
(`hooks/lib/early-write-gate.js`) checks `isWorkflowOff(sid)` FIRST and, when the marker is
present, returns `active:false` immediately — so an active `.workflow-off` marker never
silences bash-guard via the interlock; if anything, it removes the interlock's own silencing
effect for that call, letting bash-guard's normal deny logic run. The interlock is keyed on
the early-write gate's EFFECTIVE state (the `workflow_init`/`clarify_intent` step-status
pair), the same computation `hooks/workflow-gate/early-gate.js` reads, not on either marker.
`.worktree-off` plays no role in this hook at all.

`hooks/block-history-direct.js`'s marker check runs only after a protected-path hit is
detected, so non-protected paths never pay the session-ID resolution cost.

`hooks/lib/session-markers.js` is the SSOT for marker **reads** and notice strings only
(`isWorkflowOff(sid)` / `isWorktreeOff(sid)` / `workflowOffNoticeText` /
`worktreeOffNoticeText`). Marker file **creation and deletion** are owned by the
workflow sentinel handlers (`hooks/lib/workflow-sentinels.js` and `hooks/workflow-stop.js`),
not by this module.

## Session-ID resolution

All hooks resolve the session ID via `hooks/workflow-state.js#resolveSessionId()`.
See that module for the full priority chain. The git hook context is notable:

- The git hook runs as a descendant of the Bash tool, so it inherits
  `CLAUDE_CODE_SESSION_ID` from Claude Code and `resolveSessionId()` returns it.
- When that variable is absent, `resolveSessionId()` returns null — it never infers an id
  from filesystem traces (see [session-id-resolution.md](session-id-resolution.md)).

## Return-code contract (pre-commit `sessionMarkerOff()`)

| rc | Meaning | Check action |
|---|---|---|
| 0 | Bypass granted (marker present, sid valid) | The check passes |
| 2 | No bypass (sid unresolved or no marker) | Enforcement continues |
| 3 | `require()` or thrown error inside try | Warning to stderr; enforcement continues |

All error paths fail closed: bypass is granted only when the session ID resolves AND a
marker file exists on disk.
