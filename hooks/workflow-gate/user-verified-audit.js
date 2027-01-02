"use strict";
// hooks/workflow-gate/user-verified-audit.js
// #2256 S5-b/S5-c — the TR5 user_verification audit gate. Two stages sit in
// front of the <<WORKFLOW_USER_VERIFIED>> sentinel. Stage 1: a standing BLOCK
// verdict holds the sentinel (fail-closed) until a fresh non-BLOCK run or a
// recorded override for this exact run + freshness clears it. Stage 2: a diff-
// based re-audit approves only when every sub-check the last TR5 run covered is
// still fresh, and otherwise arms the sub-checks that moved. approveFn/blockFn
// are injected so this module stays free of the hook's stdout protocol.

const os = require("os");

const { resolveSupervisorState, lastTr5TerminalRun, hasLaterTerminalBlock } = require("./supervisor-check");
const { computeFreshnessKey } = require("../lib/diff-fingerprint");
const { parseDetailFilesToModify } = require("../lib/branch-diff");
const { armAuditRun, inputKeyForSubCheck } = require("../lib/supervisor-state-writer/audit-run");
const { isSubCheckSettled } = require("../lib/audit-ledger");
const {
  SUB_CHECKS,
  ALL_SUB_CHECK_IDS,
  triggerById,
  stepCompleteCause,
} = require("../lib/audit-triggers");
const { subCheckCovered } = require("../lib/audit-cover");
const {
  tr5Release,
  filterNullKeySubChecks,
  unsettledAuditRun,
  unreadableArtifacts,
  describeUnreadableArtifacts,
  describeUnsettled,
  describeAcceptanceCommand,
  safeRunId,
  ACCEPTABLE_VERDICTS,
} = require("../lib/null-freshness");
const { formatAgentModelLine } = require("../lib/role-model");
const { withConvLang } = require("../lib/conv-lang");
const { pmWaitRun, describePmWait } = require("../lib/pm-audit-wait");

const TR_RANK = { TR1: 1, TR2: 2, TR3: 3, TR4: 4, TR5: 5, TR6: 6 };

function plansDirOf() {
  return process.env.WORKFLOW_PLANS_DIR || (os.homedir() + "/.workflow-plans");
}

// The declared-files snapshot has gone stale when it was truncated, or when the
// current detail.md declares fewer files than the snapshot froze (a narrowing).
// Either forces a full re-audit rather than a sub-check-scoped one.
function snapshotStale(audit, plansDir, planSessionId) {
  const snap = audit.declared_files;
  if (!snap || typeof snap !== "object") return { truncated: false, narrowed: false };
  const truncated = snap.truncated === true;
  let narrowed = false;
  // #2448: files is scoped to the diff, so a declared file dropped outside the diff shows only in plan_files.
  const declared = Array.isArray(snap.plan_files) ? snap.plan_files : snap.files;
  if (Array.isArray(declared) && declared.length > 0) {
    const current = parseDetailFilesToModify(plansDir, planSessionId) || [];
    narrowed = declared.some((f) => !current.includes(f));
  }
  return { truncated, narrowed };
}

// The judgment set an arm must cover: TR5's own sub-checks unless covered at their key (#3170 S2),
// plus every sub-check whose earliest trigger is at or before TR5 that is not currently settled.
function armJudgmentSet(audit, freshness, planSessionId, plansDir) {
  const own = new Set(triggerById("TR5").sub_checks);
  return filterNullKeySubChecks(ALL_SUB_CHECK_IDS, freshness).filter((id) => {
    const spec = SUB_CHECKS[id];
    if (own.has(id)) {
      const ownKey = spec ? inputKeyForSubCheck(id, spec, freshness, planSessionId, plansDir) : null;
      return !subCheckCovered(audit, id, ownKey);
    }
    if (!spec || TR_RANK[spec.earliest_tr] > TR_RANK.TR5) return false;
    const key = inputKeyForSubCheck(id, spec, freshness, planSessionId, plansDir);
    return !isSubCheckSettled(audit, id, key);
  });
}

// Approve only when every sub-check the last TR5 run covered is still fresh.
function coveredSetSettled(audit, tr5Run, freshness, planSessionId, plansDir) {
  const covered = Array.isArray(tr5Run.sub_checks) ? tr5Run.sub_checks : [];
  // Fail-closed: a terminal TR5 run that covered nothing must never be waved
  // through on a vacuous "all-settled". An empty covered set is a malformed or
  // corrupted terminal record, not a clean audit — returning false forces a
  // re-audit here, symmetric to the first-run arm (no run → arm the full set)
  // and consistent with this module's stated fail-closed invariant (#2256 C3).
  if (covered.length === 0) return false;
  for (const id of covered) {
    const spec = SUB_CHECKS[id];
    if (!spec) return false;
    const key = inputKeyForSubCheck(id, spec, freshness, planSessionId, plansDir);
    if (!isSubCheckSettled(audit, id, key)) return false;
  }
  return true;
}

function holdReason(tr5Run) {
  return withConvLang([
    "[EM Supervisor] user_verification (TR5) audit hold: the last verdict is BLOCK and is unresolved.",
    "The recorded BLOCK stands while the code and plan artifacts are unchanged.",
    "Resolve by addressing the audit findings and re-running the user_verification audit.",
    describeAcceptanceCommand(tr5Run && tr5Run.id),
  ].join("\n"));
}

// #2536: every run / sub-check id here was read back from state, so each is shape-checked.
// ctx = { tr5Run, nullKey, unsettled }: the state the arm was decided on.
function armReason(armResult, ctx = {}) {
  const r = armResult || {};
  const rawId = r.run_id || r.audit_run_id;
  const runId = rawId ? safeRunId(rawId) : "<none>";
  const subChecks = Array.isArray(r.sub_checks) ? r.sub_checks.filter((id) => ALL_SUB_CHECK_IDS.includes(id)).join(", ") : "";
  const lines = [
    "[EM Supervisor] user_verification (TR5) audit required before the sentinel is accepted.",
    `An audit run has been armed (${runId}${subChecks ? `: ${subChecks}` : ""}).`,
  ];
  if (r.superseded_run_id) {
    lines.push(`It inherits the sub-checks of the deferred run ${safeRunId(r.superseded_run_id)}, which is superseded.`);
  }
  if (ctx.unsettled) lines.push(`It was armed because ${describeUnsettled(ctx.unsettled)}`);
  lines.push("Run agents/supervisor-audit.md as a subagent, then run bin/pr-link again.");
  const tr5Run = ctx.tr5Run;
  if (ctx.nullKey && tr5Run && ACCEPTABLE_VERDICTS.includes(tr5Run.verdict)) {
    lines.push(`The freshness key is null, so every unaccepted ${tr5Run.verdict} verdict re-arms this audit.`,
      describeAcceptanceCommand(tr5Run.id));
  }
  lines.push(formatAgentModelLine("reviewer"));
  return withConvLang(lines.join("\n"));
}

function unreadableArtifactsReason(description) {
  return withConvLang(`[EM Supervisor] user_verification (TR5) audit gate: ${description}`);
}

function pmWaitReason(wait) {
  return withConvLang(`[EM Supervisor] user_verification (TR5) audit gate: ${describePmWait(wait)}`);
}

function gateFailedReason() {
  return withConvLang("[EM Supervisor] user_verification (TR5) audit gate failed to evaluate — blocked (fail-closed).");
}

// judgeUserVerifiedAudit(sessionId, cwd) -> {action, ...}, with no side effect. action: approve |
// arm (with what launching the run needs) | pm-wait (an arm would replace its PM's run) | hold | unreadable
// (these three with reason) | none (no supervisor state) | error. openRun is the unfinished audit run, or null.
function judgeUserVerifiedAudit(sessionId, hookCwd) {
  // Defense layer (#2319): a null CWD reaches computeFreshnessKey → freshness_key:null
  // → infinite TR5 arm. The primary fix is workflow-gate.js Step 1; this is
  // defense-in-depth for any other null-CWD path.
  const cwd = hookCwd || process.cwd();

  let resolved;
  try {
    resolved = resolveSupervisorState(sessionId);
  } catch (e) {
    return { action: "none" };
  }
  const { state: rawState, effectiveSid } = resolved;
  // C1: a missing supervisor state must not silently skip TR5 — fail-closed once
  // the resolver succeeds (state=null means fresh session, not "skip audit").
  const state = rawState || {};

  try {
    const audit = state.audit || {};
    const plansDir = plansDirOf();

    // effectiveSid is the supervisor state key (CC uuid). Plan artifact files
    // are keyed by the workflow session id (timestamped prefix), which differs
    // from the CC uuid. Resolve the workflow session id for artifact lookups so
    // computeFreshnessKey / snapshotStale / coveredSetSettled find the correct
    // files, rather than permanently failing with an empty freshness_key (#2256 C8).
    let planSessionId = effectiveSid;
    try {
      const envWsid = process.env.WORKFLOW_SESSION_ID;
      if (envWsid && /^[A-Za-z0-9_-]+$/.test(envWsid)) {
        planSessionId = envWsid;
      } else {
        const { resolveWorkflowSessionId } = require("../lib/resolve-workflow-session-id");
        const wsid = resolveWorkflowSessionId({});
        if (wsid) planSessionId = wsid;
      }
    } catch (_) {}

    let freshness = null;
    try {
      freshness = computeFreshnessKey(cwd, plansDir, planSessionId);
    } catch (_) {
      freshness = null;
    }
    const currentFk = freshness && freshness.freshness_key;

    const tr5Run = lastTr5TerminalRun(audit);
    const nullKey = !currentFk;
    const overrides = audit.block_overrides;
    const unsettled = unsettledAuditRun(audit);
    const openRun = unsettled || null;
    const wait = pmWaitRun(audit);
    const arm = (subChecks, narrowed, why = {}) => (wait ? {
      action: "pm-wait", openRun, reason: pmWaitReason(wait),
    } : {
      action: "arm", effectiveSid, plansDir, planSessionId, cwd, subChecks, narrowed,
      unsettled: why.unsettled, tr5Run, nullKey, openRun,
    });

    // Stage 1 — a standing BLOCK verdict holds the sentinel (fail-closed).
    // Also block when a later non-TR5 (e.g. TR6) BLOCK postdates the TR5 non-BLOCK run;
    // without this, a fresh non-BLOCK TR5 followed by TR6 BLOCK would still call
    // approveFn and bypass the audit gate (#2256 C13 sibling of supervisor-check.js fix).
    const tr5AuditLedger = state.audit ? (state.audit.ledger || []) : [];
    const tr5Idx = tr5Run ? tr5AuditLedger.indexOf(tr5Run) : -1;
    const laterBlockExists = tr5Run && tr5Idx >= 0 && hasLaterTerminalBlock(state.audit, tr5Idx);

    // An unreadable plan artifact cannot be judged by any audit; arming would only
    // re-arm on every sentinel, so hold without arming until the file is readable.
    const unreadable = unreadableArtifacts(freshness);
    if (unreadable.length > 0) {
      return { action: "unreadable", reason: unreadableArtifactsReason(describeUnreadableArtifacts(unreadable)) };
    }

    // Stage 1 (a BLOCK run) and the Stage 2 null key release through the rule the pre-merge
    // backstop applies (tr5Release; #2323/#2400/#2597/#3170 S2), so the sites cannot drift.
    if (tr5Run && (tr5Run.verdict === "BLOCK" || laterBlockExists || nullKey)) {
      const rel = tr5Release({ freshness, tr5Run, overrides, unsettled, laterBlockExists });
      if (rel.action === "approve") return { action: "approve" };
      if (rel.action === "hold") return { action: "hold", reason: holdReason(tr5Run) };
      if (rel.why === "unsettled") return arm(ALL_SUB_CHECK_IDS.slice(), false, { unsettled });
      return arm(filterNullKeySubChecks(ALL_SUB_CHECK_IDS.slice(), freshness), false);
    }

    // Stage 2 — diff-based re-audit for a missing/non-BLOCK terminal run.
    if (!tr5Run) return arm(ALL_SUB_CHECK_IDS.slice(), false);

    // #2534: a newer run still pending / in_progress / frozen has not judged this tree yet.
    if (unsettled) return arm(ALL_SUB_CHECK_IDS.slice(), false, { unsettled });

    const { truncated, narrowed } = snapshotStale(audit, plansDir, planSessionId);
    if (truncated || narrowed) return arm(ALL_SUB_CHECK_IDS.slice(), true);

    if (coveredSetSettled(audit, tr5Run, freshness, planSessionId, plansDir)) return { action: "approve" };

    const judgmentSet = armJudgmentSet(audit, freshness, planSessionId, plansDir);
    // Every sub-check is settled or covered by an accepted run at its current key: nothing to judge.
    if (judgmentSet.length === 0) return { action: "approve" };
    return arm(judgmentSet, false);
  } catch (e) {
    return { action: "error" };
  }
}

// launchAudit(judged) -> the armAuditRun result for a judgeUserVerifiedAudit "arm".
function launchAudit(judged) {
  return armAuditRun(judged.effectiveSid, {
    tr_ids: ["TR5"],
    cause: stepCompleteCause("user_verification"),
    cwd: judged.cwd,
    plans_dir: judged.plansDir,
    plan_session_id: judged.planSessionId,
    sub_checks: judged.subChecks,
    declared_files_narrowed: judged.narrowed === true,
    // #2698: the deny reason is itself the launch, so an unshown run is superseded here.
    launch_shown: true,
    // #2534: on the non-null unsettled path the slot's run is what holds the gate, so reusing it
    // would leave the sentinel held; the null path keeps the in-flight run (no re-launch loop).
    supersede_unsettled: Boolean(judged.unsettled),
  });
}

// TR5 user_verification audit gate. Returns { authoritative: false } when no
// supervisor state exists (the caller then keeps its legacy behavior). When it
// is authoritative it has already called approveFn or blockFn, both of which
// exit; the returned { authoritative: true } is a formality.
function checkUserVerifiedAudit(sessionId, hookCwd, opts = {}) {
  const approveFn = opts.approveFn;
  const blockFn = opts.blockFn;
  const judged = judgeUserVerifiedAudit(sessionId, hookCwd);
  if (judged.action === "none") return { authoritative: false };
  try {
    if (judged.action === "approve") approveFn();
    else if (judged.action === "arm") {
      blockFn(armReason(launchAudit(judged), { tr5Run: judged.tr5Run, nullKey: judged.nullKey, unsettled: judged.unsettled }));
    } else blockFn(judged.reason || gateFailedReason());
    return { authoritative: true };
  } catch (e) {
    // Fail-closed once supervisor state is known to exist: an unexpected error
    // must never wave an unaudited user_verification through.
    try {
      blockFn(gateFailedReason());
    } catch (_) { /* stdout already emitted */ }
    return { authoritative: true };
  }
}

module.exports = {
  checkUserVerifiedAudit,
  judgeUserVerifiedAudit,
  launchAudit,
  snapshotStale,
  armJudgmentSet,
  coveredSetSettled,
  holdReason,
  armReason,
  unreadableArtifactsReason,
  pmWaitReason,
  gateFailedReason,
};
