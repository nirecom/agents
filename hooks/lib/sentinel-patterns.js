#!/usr/bin/env node
// SSOT for workflow sentinel echo recognition (regex constants + isSentinel/
// isStrictSentinel). Consumers: workflow-mark.js (PostToolUse, per-sentinel
// dispatch, naive `&&` split) and workflow-gate.js (PreToolUse, form-aware
// chain detection via CHAIN_BOUNDARY_SENTINEL_*). Exports recognition
// primitives only; chain detection is per-consumer and intentionally
// asymmetric — safe because workflow-gate runs first, so any command it blocks
// never reaches workflow-mark. Both agree on the sentinel set via isSentinel().
// Adding a sentinel: define the strict DQ regex + LOOKSLIKE fallback, then
// register both in isSentinel() (+ DQ in isStrictSentinel). Detail: workflow.md.

"use strict";

// Strict anchored regex: each sub-command must be exactly this echo.
// Rejects pipes, ;, redirects, prefixed cd, printf, etc. by construction.
// Chained `&&` is handled at the splitter layer — each part is matched individually.
const MARKER_RE_DQ =
  /^echo\s+"<<WORKFLOW_MARK_STEP_([a-z_]+)_(complete|skipped|pending|in_progress)>>"$/;
const MARKER_RE_SQ =
  /^echo\s+'<<WORKFLOW_MARK_STEP_([a-z_]+)_(complete|skipped|pending|in_progress)>>'$/;
const RESET_FROM_RE_DQ = /^echo\s+"<<WORKFLOW_RESET_FROM_([a-z_]+): ([^>]+)>>"$/;
// LOOKSLIKE fallback: catches bare/malformed RESET_FROM forms for isSentinel() only.
const RESET_FROM_LOOKSLIKE_RE = /^echo\s+"<<WORKFLOW_RESET_FROM_[a-z_]+([: ].*)?>>"$/;
// USER_VERIFIED/ENFORCE_WORKTREE_OFF/ON: reason mandatory; bare form falls through to LOOKSLIKE rejection. Aligns with `_NOT_NEEDED_*` family.
const USER_VERIFIED_RE_DQ = /^echo "<<WORKFLOW_USER_VERIFIED: ([^>]+)>>"$/;
const USER_VERIFIED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_USER_VERIFIED([: ].*)?>>"$/;
const RESEARCH_NOT_NEEDED_RE_DQ = /^echo "<<WORKFLOW_RESEARCH_NOT_NEEDED: ([^>]+)>>"$/;
const RESEARCH_NOT_NEEDED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_RESEARCH_NOT_NEEDED([: ].*)?>>"$/;
const OUTLINE_NOT_NEEDED_RE_DQ = /^echo "<<WORKFLOW_OUTLINE_NOT_NEEDED: ([^>]+)>>"$/;
const OUTLINE_NOT_NEEDED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_OUTLINE_NOT_NEEDED([: ].*)?>>"$/;
const DETAIL_NOT_NEEDED_RE_DQ = /^echo "<<WORKFLOW_DETAIL_NOT_NEEDED: ([^>]+)>>"$/;
const DETAIL_NOT_NEEDED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_DETAIL_NOT_NEEDED([: ].*)?>>"$/;
const WRITE_TESTS_NOT_NEEDED_RE_DQ = /^echo "<<WORKFLOW_WRITE_TESTS_NOT_NEEDED: ([^>]+)>>"$/;
const WRITE_TESTS_NOT_NEEDED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_WRITE_TESTS_NOT_NEEDED([: ].*)?>>"$/;
// run_tests docs-only skip (#1644): admissible only when the staged set is
// human-facing docs, which both write-side doors verify fail-closed.
const RUN_TESTS_NOT_NEEDED_RE_DQ = /^echo "<<WORKFLOW_RUN_TESTS_NOT_NEEDED: ([^>]+)>>"$/;
const RUN_TESTS_NOT_NEEDED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_RUN_TESTS_NOT_NEEDED([: ].*)?>>"$/;
const REVIEW_SECURITY_NOT_NEEDED_RE_DQ = /^echo "<<WORKFLOW_REVIEW_SECURITY_NOT_NEEDED: ([^>]+)>>"$/;
const REVIEW_SECURITY_NOT_NEEDED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_REVIEW_SECURITY_NOT_NEEDED([: ].*)?>>"$/;
// review_docs step (#2340): objective doc gates (line limits, README section
// order). Skip carries a mandatory reason like every other _NOT_NEEDED sentinel.
const REVIEW_DOCS_NOT_NEEDED_RE_DQ = /^echo "<<WORKFLOW_REVIEW_DOCS_NOT_NEEDED: ([^>]+)>>"$/;
const REVIEW_DOCS_NOT_NEEDED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_REVIEW_DOCS_NOT_NEEDED([: ].*)?>>"$/;
// Looks-like fallback for removed DOCS_NOT_NEEDED — catches attempts and emits deprecation message.
const DOCS_NOT_NEEDED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_DOCS_NOT_NEEDED([: ].*)?>>"$/;
const CLARIFY_INTENT_NOT_NEEDED_RE_DQ = /^echo "<<WORKFLOW_CLARIFY_INTENT_NOT_NEEDED: ([^>]+)>>"$/;
const CLARIFY_INTENT_NOT_NEEDED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_CLARIFY_INTENT_NOT_NEEDED([: ].*)?>>"$/;
const CLARIFY_INTENT_COMPLETE_RE_DQ = /^echo "<<WORKFLOW_CLARIFY_INTENT_COMPLETE>>"$/;
// New sentinel (preferred); old BRANCHING_DECIDED accepted for backward compat.
const BRANCHING_COMPLETE_RE_DQ = /^echo "<<WORKFLOW_BRANCHING_COMPLETE: ([^>]+)>>"$/;
const BRANCHING_COMPLETE_LOOKSLIKE_RE = /^echo "<<WORKFLOW_BRANCHING_COMPLETE([: ].*)?>>"$/;
const BRANCHING_DECIDED_RE_DQ = /^echo "<<WORKFLOW_BRANCHING_DECIDED: ([^>]+)>>"$/;
const BRANCHING_DECIDED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_BRANCHING_DECIDED([: ].*)?>>"$/;
const ENFORCE_WORKTREE_OFF_RE_DQ =
  /^echo "<<WORKFLOW_ENFORCE_WORKTREE_OFF: ([^>]+)>>"$/;
const ENFORCE_WORKTREE_OFF_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_ENFORCE_WORKTREE_OFF([: ].*)?>>"$/;
const ENFORCE_WORKTREE_ON_RE_DQ =
  /^echo "<<WORKFLOW_ENFORCE_WORKTREE_ON: ([^>]+)>>"$/;
const ENFORCE_WORKTREE_ON_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_ENFORCE_WORKTREE_ON([: ].*)?>>"$/;
const ENFORCE_WORKFLOW_OFF_RE_DQ =
  /^echo "<<WORKFLOW_ENFORCE_WORKFLOW_OFF: ([^>]+)>>"$/;
const ENFORCE_WORKFLOW_OFF_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_ENFORCE_WORKFLOW_OFF([: ].*)?>>"$/;
// EMERGENCY OFF sentinel family (#1608): bypass the Phase1 clearance examination.
// Human-only (settings.json `ask`) and audited. Distinct strings, so the normal
// OFF DQ regexes above never match them — that is the bypass mechanism itself.
// Note: neither the normal *_RE_DQ nor the normal *_LOOKSLIKE_RE forms match the
// `_EMERGENCY` strings — only the dedicated *_EMERGENCY_* regexes below do. Any
// consumer that must see an emergency OFF has to test them explicitly.
const ENFORCE_WORKFLOW_OFF_EMERGENCY_RE_DQ =
  /^echo "<<WORKFLOW_ENFORCE_WORKFLOW_OFF_EMERGENCY: ([^>]+)>>"$/;
const ENFORCE_WORKFLOW_OFF_EMERGENCY_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_ENFORCE_WORKFLOW_OFF_EMERGENCY([: ].*)?>>"$/;
const ENFORCE_WORKTREE_OFF_EMERGENCY_RE_DQ =
  /^echo "<<WORKFLOW_ENFORCE_WORKTREE_OFF_EMERGENCY: ([^>]+)>>"$/;
const ENFORCE_WORKTREE_OFF_EMERGENCY_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_ENFORCE_WORKTREE_OFF_EMERGENCY([: ].*)?>>"$/;
const ENFORCE_WORKFLOW_ON_RE_DQ =
  /^echo "<<WORKFLOW_ENFORCE_WORKFLOW_ON: ([^>]+)>>"$/;
const ENFORCE_WORKFLOW_ON_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_ENFORCE_WORKFLOW_ON([: ].*)?>>"$/;
// NEXT_STEP_PAUSE/RESUME (#1607): standalone quiet layer for next-step and the
// supervisor hooks. Does NOT suspend enforcement — it only silences re-announcement
// while the user deliberately works outside the workflow. Reason mandatory.
const NEXT_STEP_PAUSE_RE_DQ =
  /^echo "<<WORKFLOW_NEXT_STEP_PAUSE: ([^>]+)>>"$/;
const NEXT_STEP_PAUSE_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_NEXT_STEP_PAUSE([: ].*)?>>"$/;
const NEXT_STEP_RESUME_RE_DQ =
  /^echo "<<WORKFLOW_NEXT_STEP_RESUME: ([^>]+)>>"$/;
const NEXT_STEP_RESUME_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_NEXT_STEP_RESUME([: ].*)?>>"$/;
// CONFIRM_<STAGE> sentinel family emitted by clarify-intent / make-outline-plan /
// make-detail-plan after the artifact is written. PreToolUse `confirm-checkpoint.js`
// surfaces the dialog. Stop hook `stop-confirm-plan-guard.js` (Layer 2) returns
// `decision:block` + reason when no stage-valid follow-up Skill appears after the
// CONFIRM sentinel in the same assistant turn.
const CONFIRM_INTENT_RE_DQ = /^echo "<<WORKFLOW_CONFIRM_INTENT: ([^>]+)>>"$/;
const CONFIRM_INTENT_LOOKSLIKE_RE = /^echo "<<WORKFLOW_CONFIRM_INTENT([: ].*)?>>"$/;
const CONFIRM_OUTLINE_RE_DQ = /^echo "<<WORKFLOW_CONFIRM_OUTLINE: ([^>]+)>>"$/;
const CONFIRM_OUTLINE_LOOKSLIKE_RE = /^echo "<<WORKFLOW_CONFIRM_OUTLINE([: ].*)?>>"$/;
const CONFIRM_DETAIL_RE_DQ = /^echo "<<WORKFLOW_CONFIRM_DETAIL: ([^>]+)>>"$/;
const CONFIRM_DETAIL_LOOKSLIKE_RE = /^echo "<<WORKFLOW_CONFIRM_DETAIL([: ].*)?>>"$/;

// review_tests step (issue #833): structural QA gate that pairs with write_tests.
// COMPLETE carries a `fingerprint=<hex>` payload for the staged review scope
// (tests + implementation files) — the handler verifies it against its own manifest,
// and workflow-gate re-checks freshness (stale-fingerprint / anti-bypass, #2327).
// WARNINGS carries `fingerprint=<hex>` plus an advisory summary; still marks complete
// so the workflow can progress but records the warnings for downstream visibility.
const REVIEW_TESTS_COMPLETE_RE_DQ =
  /^echo "<<WORKFLOW_REVIEW_TESTS_COMPLETE: ([^>]+)>>"$/;
const REVIEW_TESTS_COMPLETE_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_REVIEW_TESTS_COMPLETE([: ].*)?>>"\s*$/;
const REVIEW_TESTS_WARNINGS_RE_DQ =
  /^echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS: ([^>]+)>>"$/;
const REVIEW_TESTS_WARNINGS_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS([: ].*)?>>"\s*$/;
const REVIEW_TESTS_WARNINGS_ACCEPTED_RE_DQ = /^echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED: ([^>()\x60;|&]+)>>"$/;
const REVIEW_TESTS_WARNINGS_ACCEPTED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED([: ].*)?>>"\s*$/;

// run_tests UNRUNNABLE escape hatch (#2501 D5-7): completes a run_tests that is pending only
// because selected tests could not run. Same reason charset as WARNINGS_ACCEPTED.
const RUN_TESTS_UNRUNNABLE_ACCEPTED_RE_DQ = /^echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: ([^>()\x60;|&]+)>>"$/;
const RUN_TESTS_UNRUNNABLE_ACCEPTED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED([: ].*)?>>"\s*$/;
// run_tests baseline approval (#3067): the user approves failing tests the base could not observe.
const RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_RE_DQ = /^echo "<<WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED: ([^>()\x60;|&]+)>>"$/;
const RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED([: ].*)?>>"\s*$/;
// The user gives up on unsettled test-runner dispatches (#3119): `<stem> [<stem>...] {reason}`.
const RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_RE_DQ = /^echo "<<WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED: ([^>()\x60;|&]+)>>"$/;
const RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED([: ].*)?>>"\s*$/;
// Glossary grant (#2529): term (no `=`), up to 3 op=/cat=/step=/batch= discriminators, reason.
const GLOSSARY_DISCRIMINATOR_NAMES = ["op", "cat", "step", "batch"];
// --- BEGIN temporary: workflow stage -> workflow step migration added 2026-11-02 ---
// deletion-condition: remove once 30 days (the control dir lifetime) have passed since merge and no --stage caller remains in this repo or the global instructions
GLOSSARY_DISCRIMINATOR_NAMES.push("stage");
// --- END temporary: workflow stage -> workflow step migration ---
const GLOSSARY_ACCEPTED_RE_DQ = new RegExp("^echo \"<<WORKFLOW_GLOSSARY_ACCEPTED: term=([^>()\\x60;|&=]+?)((?: (?:" +
  GLOSSARY_DISCRIMINATOR_NAMES.join("|") + ")=[a-z_-]+){0,3}) — ([^>()\\x60;|&]+)>>\"$");
const GLOSSARY_ACCEPTED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_GLOSSARY_ACCEPTED([: ].*)?>>"\s*$/;
// Supervisor verdict acceptance (#2709, renamed in #2597): the user's reviewed acceptance of a
// TR5 BLOCK / WARN verdict. Human-only via settings.json `ask`; the workflow-mark handler is its
// only write path. The first term is a run id, or a plan stage's artifact name for the stage form at the cap (#3170 S3).
const PLAN_AUDIT_STAGE_NAMES = Object.freeze(require("./audit-triggers").TRIGGERS.filter((t) => t.kind === "pre-confirm")
  .map((t) => require("../workflow-state/plan-step-table").rowFor(t.step).suffix));
const SUPERVISOR_VERDICT_ACCEPTED_RE_DQ =
  new RegExp(`^echo "<<WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: (run-[A-Za-z0-9_-]+|${PLAN_AUDIT_STAGE_NAMES.join("|")}) ([^>]+)>>"$`);
const SUPERVISOR_VERDICT_ACCEPTED_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED([: ].*)?>>"$/;
// The retired #2709 name stays recognised so it reaches the handler, which records nothing and
// names the new sentinel, and so a subagent still cannot emit it.
const SUPERVISOR_BLOCK_ACCEPTED_RETIRED_RE_DQ =
  /^echo "<<WORKFLOW_SUPERVISOR_BLOCK_ACCEPTED: (run-[A-Za-z0-9_-]+) ([^>]+)>>"$/;
const SUPERVISOR_BLOCK_ACCEPTED_RETIRED_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_SUPERVISOR_BLOCK_ACCEPTED([: ].*)?>>"$/;

// ISSUE_CLOSE_VERIFIED ON/OFF: session-scoped bypass for gh issue close only.
// ON (opens bypass window): <<WORKFLOW_ISSUE_CLOSE_VERIFIED: reason>>
// OFF (closes bypass window): <<WORKFLOW_ISSUE_CLOSE_VERIFIED_END: reason>>
const ISSUE_CLOSE_VERIFIED_RE_DQ =
  /^echo "<<WORKFLOW_ISSUE_CLOSE_VERIFIED: ([^>]+)>>"$/;
const ISSUE_CLOSE_VERIFIED_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_ISSUE_CLOSE_VERIFIED([: ].*)?>>"/;
const ISSUE_CLOSE_VERIFIED_END_RE_DQ =
  /^echo "<<WORKFLOW_ISSUE_CLOSE_VERIFIED_END: ([^>]+)>>"$/;
const ISSUE_CLOSE_VERIFIED_END_LOOKSLIKE_RE =
  /^echo "<<WORKFLOW_ISSUE_CLOSE_VERIFIED_END([: ].*)?>>"/;
// Workflow abort (#2920): ends a started workflow without a deliverable. Human-only via
// settings.json `ask`; irreversible, so it has no END form.
const RE_WORKFLOW_ABORT_ACCEPTED_DQ = /^echo "<<WORKFLOW_ABORT_ACCEPTED: ([^>]+)>>"$/;
const LOOKSLIKE_WORKFLOW_ABORT_ACCEPTED = /^echo "<<WORKFLOW_ABORT_ACCEPTED([: ].*)?>>"\s*$/;
// The user's choice of the conventional supervisor audit over the assigned PM's review (#3144 S2-4, #3168):
// a plan form (<step> <reason>, step from the pre-confirm TRIGGERS rows) and a PR form (PR#<n> <reason>).
// Human-only via settings.json `ask`. This file owns the name; the handler and the gate hints read it here.
const CONVENTIONAL_AUDIT_CHOSEN_NAME = "WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN";
const PLAN_AUDIT_STAGES = Object.freeze(require("./audit-triggers").TRIGGERS.filter((t) => t.kind === "pre-confirm").map((t) => t.step));
const CONVENTIONAL_AUDIT_CHOSEN_RE_DQ = new RegExp(`^echo "<<${CONVENTIONAL_AUDIT_CHOSEN_NAME}: (${PLAN_AUDIT_STAGES.join("|")}|PR#[0-9]+) ([^>]+)>>"$`);
const CONVENTIONAL_AUDIT_CHOSEN_LOOKSLIKE_RE = new RegExp(`^echo "<<${CONVENTIONAL_AUDIT_CHOSEN_NAME}([: ].*)?>>"\\s*$`);
// The user settles one open this-pr finding (#3145): writes `user-accepted: <reason>` on that key.
// Human-only via settings.json `ask`; the reason excludes shell metacharacters and line breaks.
const THIS_PR_FINDING_ACCEPTED_RE_DQ = /^echo "<<WORKFLOW_THIS_PR_FINDING_ACCEPTED: key=([0-9a-f]{8}) ([^>()\x60;|&\r\n]+)>>"$/;
const THIS_PR_FINDING_ACCEPTED_LOOKSLIKE = /^echo "<<WORKFLOW_THIS_PR_FINDING_ACCEPTED([: ].*)?>>"\s*$/;
// The user's approval of one more round of a step held at the reentry limit (#3143). Human-only via
// settings.json `ask`; the reason needs 3+ characters so a stray token cannot stand in for one.
const REENTRY_APPROVED_RE_DQ = /^echo "<<WORKFLOW_REENTRY_APPROVED_([a-z_]+): ([^>]{3,})>>"$/;
const REENTRY_APPROVED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_REENTRY_APPROVED([_: ].*)?>>"\s*$/;
// The user's acceptance of the concerns a step's last review left (#3267), same shape as REENTRY_APPROVED.
const REVIEW_RESIDUAL_ACCEPTED_RE_DQ = /^echo "<<WORKFLOW_REVIEW_RESIDUAL_ACCEPTED_([a-z_]+): ([^>]{3,})>>"$/;
const REVIEW_RESIDUAL_ACCEPTED_LOOKSLIKE_RE = /^echo "<<WORKFLOW_REVIEW_RESIDUAL_ACCEPTED([_: ].*)?>>"\s*$/;
// The user's grant to reject one HIGH concern (#3229 S3) and the user's waiver of the post-fix
// reproduction run (#3229 S9). Human-only via settings.json `ask`; reasons exclude shell metacharacters.
const HIGH_REJECT_ACCEPTED_RE_DQ = /^echo "<<WORKFLOW_HIGH_REJECT_ACCEPTED: fmt=([a-z][a-z-]*) discrim=([0-9a-f]{8}) ([^>()\x60;|&$\r\n]+)>>"$/;
const HIGH_REJECT_ACCEPTED_LOOKSLIKE = /^echo "<<WORKFLOW_HIGH_REJECT_ACCEPTED([: ].*)?>>"\s*$/;
const REPRODUCTION_UNVERIFIED_ACCEPTED_RE_DQ = /^echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: ([^>()\x60;|&$\r\n]+)>>"$/;
const REPRODUCTION_UNVERIFIED_ACCEPTED_LOOKSLIKE = /^echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED([: ].*)?>>"\s*$/;

function isSentinel(cmd) {
  return (
    MARKER_RE_DQ.test(cmd) ||
    MARKER_RE_SQ.test(cmd) ||
    RESET_FROM_RE_DQ.test(cmd) ||
    RESET_FROM_LOOKSLIKE_RE.test(cmd) ||
    USER_VERIFIED_RE_DQ.test(cmd) ||
    USER_VERIFIED_LOOKSLIKE_RE.test(cmd) ||
    RESEARCH_NOT_NEEDED_RE_DQ.test(cmd) ||
    RESEARCH_NOT_NEEDED_LOOKSLIKE_RE.test(cmd) ||
    OUTLINE_NOT_NEEDED_RE_DQ.test(cmd) ||
    OUTLINE_NOT_NEEDED_LOOKSLIKE_RE.test(cmd) ||
    DETAIL_NOT_NEEDED_RE_DQ.test(cmd) ||
    DETAIL_NOT_NEEDED_LOOKSLIKE_RE.test(cmd) ||
    WRITE_TESTS_NOT_NEEDED_RE_DQ.test(cmd) ||
    WRITE_TESTS_NOT_NEEDED_LOOKSLIKE_RE.test(cmd) ||
    RUN_TESTS_NOT_NEEDED_RE_DQ.test(cmd) ||
    RUN_TESTS_NOT_NEEDED_LOOKSLIKE_RE.test(cmd) ||
    REVIEW_SECURITY_NOT_NEEDED_RE_DQ.test(cmd) ||
    REVIEW_SECURITY_NOT_NEEDED_LOOKSLIKE_RE.test(cmd) ||
    REVIEW_DOCS_NOT_NEEDED_RE_DQ.test(cmd) ||
    REVIEW_DOCS_NOT_NEEDED_LOOKSLIKE_RE.test(cmd) ||
    DOCS_NOT_NEEDED_LOOKSLIKE_RE.test(cmd) ||
    CLARIFY_INTENT_NOT_NEEDED_RE_DQ.test(cmd) ||
    CLARIFY_INTENT_NOT_NEEDED_LOOKSLIKE_RE.test(cmd) ||
    CLARIFY_INTENT_COMPLETE_RE_DQ.test(cmd) ||
    BRANCHING_COMPLETE_RE_DQ.test(cmd) ||
    BRANCHING_COMPLETE_LOOKSLIKE_RE.test(cmd) ||
    BRANCHING_DECIDED_RE_DQ.test(cmd) ||
    BRANCHING_DECIDED_LOOKSLIKE_RE.test(cmd) ||
    ENFORCE_WORKTREE_OFF_RE_DQ.test(cmd) ||
    ENFORCE_WORKTREE_OFF_LOOKSLIKE_RE.test(cmd) ||
    ENFORCE_WORKTREE_ON_RE_DQ.test(cmd) ||
    ENFORCE_WORKTREE_ON_LOOKSLIKE_RE.test(cmd) ||
    ENFORCE_WORKFLOW_OFF_RE_DQ.test(cmd) ||
    ENFORCE_WORKFLOW_OFF_LOOKSLIKE_RE.test(cmd) ||
    ENFORCE_WORKFLOW_OFF_EMERGENCY_RE_DQ.test(cmd) ||
    ENFORCE_WORKFLOW_OFF_EMERGENCY_LOOKSLIKE_RE.test(cmd) ||
    ENFORCE_WORKTREE_OFF_EMERGENCY_RE_DQ.test(cmd) ||
    ENFORCE_WORKTREE_OFF_EMERGENCY_LOOKSLIKE_RE.test(cmd) ||
    ENFORCE_WORKFLOW_ON_RE_DQ.test(cmd) ||
    ENFORCE_WORKFLOW_ON_LOOKSLIKE_RE.test(cmd) ||
    NEXT_STEP_PAUSE_RE_DQ.test(cmd) ||
    NEXT_STEP_PAUSE_LOOKSLIKE_RE.test(cmd) ||
    NEXT_STEP_RESUME_RE_DQ.test(cmd) ||
    NEXT_STEP_RESUME_LOOKSLIKE_RE.test(cmd) ||
    CONFIRM_INTENT_RE_DQ.test(cmd) ||
    CONFIRM_INTENT_LOOKSLIKE_RE.test(cmd) ||
    CONFIRM_OUTLINE_RE_DQ.test(cmd) ||
    CONFIRM_OUTLINE_LOOKSLIKE_RE.test(cmd) ||
    CONFIRM_DETAIL_RE_DQ.test(cmd) ||
    CONFIRM_DETAIL_LOOKSLIKE_RE.test(cmd) ||
    REVIEW_TESTS_COMPLETE_RE_DQ.test(cmd) ||
    REVIEW_TESTS_COMPLETE_LOOKSLIKE_RE.test(cmd) ||
    REVIEW_TESTS_WARNINGS_RE_DQ.test(cmd) ||
    REVIEW_TESTS_WARNINGS_LOOKSLIKE_RE.test(cmd) ||
    REVIEW_TESTS_WARNINGS_ACCEPTED_RE_DQ.test(cmd) ||
    REVIEW_TESTS_WARNINGS_ACCEPTED_LOOKSLIKE_RE.test(cmd) ||
    RUN_TESTS_UNRUNNABLE_ACCEPTED_RE_DQ.test(cmd) ||
    RUN_TESTS_UNRUNNABLE_ACCEPTED_LOOKSLIKE_RE.test(cmd) ||
    RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_RE_DQ.test(cmd) ||
    RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_LOOKSLIKE_RE.test(cmd) ||
    RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_RE_DQ.test(cmd) ||
    RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_LOOKSLIKE_RE.test(cmd) ||
    GLOSSARY_ACCEPTED_RE_DQ.test(cmd) || GLOSSARY_ACCEPTED_LOOKSLIKE_RE.test(cmd) ||
    SUPERVISOR_VERDICT_ACCEPTED_RE_DQ.test(cmd) ||
    SUPERVISOR_VERDICT_ACCEPTED_LOOKSLIKE_RE.test(cmd) ||
    SUPERVISOR_BLOCK_ACCEPTED_RETIRED_RE_DQ.test(cmd) ||
    SUPERVISOR_BLOCK_ACCEPTED_RETIRED_LOOKSLIKE_RE.test(cmd) ||
    ISSUE_CLOSE_VERIFIED_RE_DQ.test(cmd) ||
    ISSUE_CLOSE_VERIFIED_LOOKSLIKE_RE.test(cmd) ||
    ISSUE_CLOSE_VERIFIED_END_RE_DQ.test(cmd) ||
    ISSUE_CLOSE_VERIFIED_END_LOOKSLIKE_RE.test(cmd) ||
    RE_WORKFLOW_ABORT_ACCEPTED_DQ.test(cmd) ||
    LOOKSLIKE_WORKFLOW_ABORT_ACCEPTED.test(cmd) ||
    CONVENTIONAL_AUDIT_CHOSEN_RE_DQ.test(cmd) || CONVENTIONAL_AUDIT_CHOSEN_LOOKSLIKE_RE.test(cmd) ||
    THIS_PR_FINDING_ACCEPTED_RE_DQ.test(cmd) || THIS_PR_FINDING_ACCEPTED_LOOKSLIKE.test(cmd) ||
    REENTRY_APPROVED_RE_DQ.test(cmd) || REENTRY_APPROVED_LOOKSLIKE_RE.test(cmd) ||
    REVIEW_RESIDUAL_ACCEPTED_RE_DQ.test(cmd) || REVIEW_RESIDUAL_ACCEPTED_LOOKSLIKE_RE.test(cmd) ||
    HIGH_REJECT_ACCEPTED_RE_DQ.test(cmd) || HIGH_REJECT_ACCEPTED_LOOKSLIKE.test(cmd) ||
    REPRODUCTION_UNVERIFIED_ACCEPTED_RE_DQ.test(cmd) || REPRODUCTION_UNVERIFIED_ACCEPTED_LOOKSLIKE.test(cmd)
  );
}

// Used by workflow-gate.js Step 1 (early-approve of a standalone sentinel).
// Uses only strict DQ/SQ regexes — LOOKSLIKE fallbacks use greedy `.*` that
// can span across `>>` and incorrectly match chained commands as single
// sentinel. Strict DQ regexes use `[^>]+` for reason fields, which stops at
// the first `>` and correctly rejects `echo "<<SENTINEL: reason>>" && other`.
function isStrictSentinel(cmd) {
  return (
    MARKER_RE_DQ.test(cmd) || MARKER_RE_SQ.test(cmd) ||
    RESET_FROM_RE_DQ.test(cmd) || USER_VERIFIED_RE_DQ.test(cmd) ||
    RESEARCH_NOT_NEEDED_RE_DQ.test(cmd) ||
    OUTLINE_NOT_NEEDED_RE_DQ.test(cmd) ||
    DETAIL_NOT_NEEDED_RE_DQ.test(cmd) ||
    WRITE_TESTS_NOT_NEEDED_RE_DQ.test(cmd) ||
    RUN_TESTS_NOT_NEEDED_RE_DQ.test(cmd) ||
    REVIEW_SECURITY_NOT_NEEDED_RE_DQ.test(cmd) ||
    REVIEW_DOCS_NOT_NEEDED_RE_DQ.test(cmd) ||
    CLARIFY_INTENT_NOT_NEEDED_RE_DQ.test(cmd) ||
    CLARIFY_INTENT_COMPLETE_RE_DQ.test(cmd) ||
    BRANCHING_COMPLETE_RE_DQ.test(cmd) ||
    BRANCHING_DECIDED_RE_DQ.test(cmd) ||
    ENFORCE_WORKTREE_OFF_RE_DQ.test(cmd) ||
    ENFORCE_WORKTREE_ON_RE_DQ.test(cmd) ||
    ENFORCE_WORKFLOW_OFF_RE_DQ.test(cmd) ||
    ENFORCE_WORKFLOW_OFF_EMERGENCY_RE_DQ.test(cmd) ||
    ENFORCE_WORKTREE_OFF_EMERGENCY_RE_DQ.test(cmd) ||
    ENFORCE_WORKFLOW_ON_RE_DQ.test(cmd) ||
    NEXT_STEP_PAUSE_RE_DQ.test(cmd) ||
    NEXT_STEP_RESUME_RE_DQ.test(cmd) ||
    CONFIRM_INTENT_RE_DQ.test(cmd) ||
    CONFIRM_OUTLINE_RE_DQ.test(cmd) ||
    CONFIRM_DETAIL_RE_DQ.test(cmd) ||
    REVIEW_TESTS_COMPLETE_RE_DQ.test(cmd) ||
    REVIEW_TESTS_WARNINGS_RE_DQ.test(cmd) ||
    REVIEW_TESTS_WARNINGS_ACCEPTED_RE_DQ.test(cmd) ||
    RUN_TESTS_UNRUNNABLE_ACCEPTED_RE_DQ.test(cmd) ||
    RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_RE_DQ.test(cmd) ||
    RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_RE_DQ.test(cmd) ||
    GLOSSARY_ACCEPTED_RE_DQ.test(cmd) ||
    SUPERVISOR_VERDICT_ACCEPTED_RE_DQ.test(cmd) ||
    SUPERVISOR_BLOCK_ACCEPTED_RETIRED_RE_DQ.test(cmd) ||
    ISSUE_CLOSE_VERIFIED_RE_DQ.test(cmd) ||
    ISSUE_CLOSE_VERIFIED_END_RE_DQ.test(cmd) ||
    RE_WORKFLOW_ABORT_ACCEPTED_DQ.test(cmd) ||
    CONVENTIONAL_AUDIT_CHOSEN_RE_DQ.test(cmd) ||
    THIS_PR_FINDING_ACCEPTED_RE_DQ.test(cmd) ||
    REENTRY_APPROVED_RE_DQ.test(cmd) ||
    REVIEW_RESIDUAL_ACCEPTED_RE_DQ.test(cmd) ||
    HIGH_REJECT_ACCEPTED_RE_DQ.test(cmd) ||
    REPRODUCTION_UNVERIFIED_ACCEPTED_RE_DQ.test(cmd)
  );
}

// The text inside a double-quoted sentinel echo can close the quote, expand, or split the command
// when it holds any of these (#3027, #2852); a strict regex match alone does not exclude them.
function hasUnsafeSentinelBody(body) {
  return /["`$\\\r\n]/.test(String(body));
}

// --- Chain-boundary form detectors (workflow-gate.js only) ---
// Intentionally BROADER than any per-category isSentinel() regex: they detect a
// sentinel-shaped echo at a chain boundary `(?:^|&&\s*)` (start or right after
// `&&`), so a sentinel-shaped substring inside another command's argument is not
// a false chain. DQ accepts all categories ([A-Za-z_]+ covers UPPER and
// mixed-case suffix names); SQ is MARK_STEP-only, matching MARKER_RE_SQ. No `/g`
// flag (used with .test() only). Exported for workflow-gate.js; workflow-mark.js
// splits naively instead. Detail: docs/architecture/claude-code/workflow.md.
const CHAIN_BOUNDARY_SENTINEL_DQ_RE =
  /(?:^|&&\s*)echo\s+"<<WORKFLOW_[A-Za-z_]+(?:[: ][^>]*)?>>"/;
const CHAIN_BOUNDARY_SENTINEL_SQ_MARKER_RE =
  /(?:^|&&\s*)echo\s+'<<WORKFLOW_MARK_STEP_[a-z_]+_(?:complete|skipped|pending|in_progress)>>'/;

// All regex constants are exported because workflow-mark.js dispatches to
// per-sentinel state-update handlers by matching each constant individually
// after splitting a multi-sentinel command. Exporting all constants keeps
// workflow-mark.js a thin consumer with no regex duplication.
module.exports = {
  isSentinel,
  isStrictSentinel,
  hasUnsafeSentinelBody,
  CHAIN_BOUNDARY_SENTINEL_DQ_RE,
  CHAIN_BOUNDARY_SENTINEL_SQ_MARKER_RE,
  MARKER_RE_DQ, MARKER_RE_SQ, RESET_FROM_RE_DQ, RESET_FROM_LOOKSLIKE_RE, USER_VERIFIED_RE_DQ,
  USER_VERIFIED_LOOKSLIKE_RE,
  RESEARCH_NOT_NEEDED_RE_DQ, RESEARCH_NOT_NEEDED_LOOKSLIKE_RE,
  OUTLINE_NOT_NEEDED_RE_DQ, OUTLINE_NOT_NEEDED_LOOKSLIKE_RE,
  DETAIL_NOT_NEEDED_RE_DQ, DETAIL_NOT_NEEDED_LOOKSLIKE_RE,
  WRITE_TESTS_NOT_NEEDED_RE_DQ, WRITE_TESTS_NOT_NEEDED_LOOKSLIKE_RE,
  RUN_TESTS_NOT_NEEDED_RE_DQ, RUN_TESTS_NOT_NEEDED_LOOKSLIKE_RE,
  REVIEW_SECURITY_NOT_NEEDED_RE_DQ, REVIEW_SECURITY_NOT_NEEDED_LOOKSLIKE_RE,
  REVIEW_DOCS_NOT_NEEDED_RE_DQ, REVIEW_DOCS_NOT_NEEDED_LOOKSLIKE_RE,
  DOCS_NOT_NEEDED_LOOKSLIKE_RE,
  CLARIFY_INTENT_NOT_NEEDED_RE_DQ, CLARIFY_INTENT_NOT_NEEDED_LOOKSLIKE_RE,
  CLARIFY_INTENT_COMPLETE_RE_DQ,
  BRANCHING_COMPLETE_RE_DQ, BRANCHING_COMPLETE_LOOKSLIKE_RE,
  BRANCHING_DECIDED_RE_DQ, BRANCHING_DECIDED_LOOKSLIKE_RE,
  ENFORCE_WORKTREE_OFF_RE_DQ, ENFORCE_WORKTREE_OFF_LOOKSLIKE_RE,
  ENFORCE_WORKTREE_ON_RE_DQ, ENFORCE_WORKTREE_ON_LOOKSLIKE_RE,
  ENFORCE_WORKFLOW_OFF_RE_DQ, ENFORCE_WORKFLOW_OFF_LOOKSLIKE_RE,
  ENFORCE_WORKFLOW_OFF_EMERGENCY_RE_DQ, ENFORCE_WORKFLOW_OFF_EMERGENCY_LOOKSLIKE_RE,
  ENFORCE_WORKTREE_OFF_EMERGENCY_RE_DQ, ENFORCE_WORKTREE_OFF_EMERGENCY_LOOKSLIKE_RE,
  ENFORCE_WORKFLOW_ON_RE_DQ, ENFORCE_WORKFLOW_ON_LOOKSLIKE_RE,
  NEXT_STEP_PAUSE_RE_DQ, NEXT_STEP_PAUSE_LOOKSLIKE_RE,
  NEXT_STEP_RESUME_RE_DQ, NEXT_STEP_RESUME_LOOKSLIKE_RE,
  CONFIRM_INTENT_RE_DQ, CONFIRM_INTENT_LOOKSLIKE_RE,
  CONFIRM_OUTLINE_RE_DQ, CONFIRM_OUTLINE_LOOKSLIKE_RE,
  CONFIRM_DETAIL_RE_DQ, CONFIRM_DETAIL_LOOKSLIKE_RE,
  REVIEW_TESTS_COMPLETE_RE_DQ,
  REVIEW_TESTS_COMPLETE_LOOKSLIKE_RE,
  REVIEW_TESTS_WARNINGS_RE_DQ,
  REVIEW_TESTS_WARNINGS_LOOKSLIKE_RE,
  REVIEW_TESTS_WARNINGS_ACCEPTED_RE_DQ,
  REVIEW_TESTS_WARNINGS_ACCEPTED_LOOKSLIKE_RE,
  RUN_TESTS_UNRUNNABLE_ACCEPTED_RE_DQ,
  RUN_TESTS_UNRUNNABLE_ACCEPTED_LOOKSLIKE_RE,
  RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_RE_DQ, RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_LOOKSLIKE_RE,
  RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_RE_DQ, RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_LOOKSLIKE_RE,
  GLOSSARY_ACCEPTED_RE_DQ, GLOSSARY_ACCEPTED_LOOKSLIKE_RE, GLOSSARY_DISCRIMINATOR_NAMES,
  PLAN_AUDIT_STAGE_NAMES,
  SUPERVISOR_VERDICT_ACCEPTED_RE_DQ,
  SUPERVISOR_VERDICT_ACCEPTED_LOOKSLIKE_RE,
  SUPERVISOR_BLOCK_ACCEPTED_RETIRED_RE_DQ,
  SUPERVISOR_BLOCK_ACCEPTED_RETIRED_LOOKSLIKE_RE,
  ISSUE_CLOSE_VERIFIED_RE_DQ,
  ISSUE_CLOSE_VERIFIED_LOOKSLIKE_RE,
  ISSUE_CLOSE_VERIFIED_END_RE_DQ,
  ISSUE_CLOSE_VERIFIED_END_LOOKSLIKE_RE,
  RE_WORKFLOW_ABORT_ACCEPTED_DQ,
  LOOKSLIKE_WORKFLOW_ABORT_ACCEPTED,
  CONVENTIONAL_AUDIT_CHOSEN_NAME, PLAN_AUDIT_STAGES, CONVENTIONAL_AUDIT_CHOSEN_RE_DQ, CONVENTIONAL_AUDIT_CHOSEN_LOOKSLIKE_RE,
  THIS_PR_FINDING_ACCEPTED_RE_DQ, THIS_PR_FINDING_ACCEPTED_LOOKSLIKE,
  REENTRY_APPROVED_RE_DQ, REENTRY_APPROVED_LOOKSLIKE_RE,
  REVIEW_RESIDUAL_ACCEPTED_RE_DQ, REVIEW_RESIDUAL_ACCEPTED_LOOKSLIKE_RE,
  HIGH_REJECT_ACCEPTED_RE_DQ, HIGH_REJECT_ACCEPTED_LOOKSLIKE,
  REPRODUCTION_UNVERIFIED_ACCEPTED_RE_DQ, REPRODUCTION_UNVERIFIED_ACCEPTED_LOOKSLIKE,
  // #3262: the ask-protected set is owned by sentinel-patterns/ask-protected.js; re-exported only.
  ...require("./sentinel-patterns/ask-protected"),
};
