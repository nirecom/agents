"use strict";
// #2256 S5-d / #2709 / #2597 / #2853 / #2873 — record a reviewed human acceptance of an audit verdict.
// Callers: the ask-gated WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED sentinel handler and the CONFIRM_* Allow
// handler, so every acceptance passes the user's permission dialog. Three shapes:
//   - a BLOCK / WARN verdict of a terminal run: the last terminal run for a TR5 / non-stage run, or the
//     last run of its stage (lastStageRun) for a TR1-3 run without TR5, which also takes CONTINUE;
//   - an unsettled plan stage run (UNSETTLED): it never got a verdict, so it is retired and the phase settles
//     to done (#2853). A run that inherited TR4-6 counts only when its cause is pre-confirm: (#3309);
//   - recordStageCapAcceptance: a WARN / CONTINUE last run of a TR1-3 stage past its audit run cap.
// The record pins the run's verdict and snapshot (freshness_key, artifact_keys, trigger key);
// hooks/lib/null-freshness.js (TR5) and hooks/lib/pre-confirm-audit.js (TR1-3) decide when it releases.

const { recordBlockOverride } = require("./supervisor-state-writer");
const { releaseUnsettledRun } = require("./supervisor-state-writer/audit-run");
const { lastTerminalRun } = require("./audit-ledger");
const { UNSETTLED_AUDIT_PHASES } = require("./supervisor-state-schema");
const {
  ACCEPTABLE_VERDICTS, STAGE_ACCEPTABLE_VERDICTS, MIN_REASON_LEN, safeVerdict, safeRunId, describeAcceptanceCommand,
} = require("./null-freshness/acceptance");
const { planStepOfCause, RERUN_NOW } = require("./pm-audit-wait");

const SESSION_ID_RE = /^[A-Za-z0-9_-]+$/;
const DEFAULT_REPORTER = "supervisor-block-override";
const UNSETTLED_VERDICT = "UNSETTLED";
// Plan-stage triggers, heaviest last: a run covering several stages pins the latest stage's key.
const STAGE_TRS = ["TR1", "TR2", "TR3"];

function refuse(code, message) {
  return { ok: false, code, message };
}

function envActor() {
  return process.env.USER || process.env.USERNAME || process.env.LOGNAME || "unknown";
}

// Lazy: the resolver lives with its other consumer (the TR5 gate) so both read the same store.
function resolveState(sessionId) {
  const { resolveSupervisorState } = require("../workflow-gate/supervisor-check");
  return resolveSupervisorState(sessionId);
}

function trIdsOf(run) {
  return Array.isArray(run && run.tr_ids) ? run.tr_ids.filter((t) => typeof t === "string") : [];
}

// TR5's key when the run carries one, else the latest plan stage's key among the run's triggers.
function triggerKeyOf(run) {
  const keys = run.trigger_input_keys;
  if (!keys || typeof keys !== "object" || Array.isArray(keys)) return null;
  if (typeof keys.TR5 === "string") return keys.TR5;
  const trs = trIdsOf(run);
  for (let i = STAGE_TRS.length - 1; i >= 0; i--) {
    const tr = STAGE_TRS[i];
    if (trs.includes(tr) && typeof keys[tr] === "string") return keys[tr];
  }
  return null;
}

function snapshotOf(run) {
  const ak = run.artifact_keys;
  return {
    freshness_key: typeof run.freshness_key === "string" && run.freshness_key.length > 0 ? run.freshness_key : null,
    artifact_keys: ak && typeof ak === "object" && !Array.isArray(ak) ? Object.assign({}, ak) : null,
    trigger_key: triggerKeyOf(run),
  };
}

// The plan stage trigger whose pre-confirm gate started the run, when the run still carries it; else null.
function preConfirmTr(run) {
  const step = planStepOfCause(run.cause);
  const trigger = step ? require("./pre-confirm-audit").triggerForPlanStep(step) : null;
  return trigger && trIdsOf(run).includes(trigger.tr_id) ? trigger.tr_id : null;
}

// An inherited run pins only its plan stage's key, so its acceptance releases no gate of the other triggers.
function inheritedSnapshot(run) {
  const keys = run.trigger_input_keys;
  const key = keys && typeof keys === "object" ? keys[preConfirmTr(run)] : null;
  return { freshness_key: null, artifact_keys: null, trigger_key: typeof key === "string" ? key : null };
}

// The armed, still-unsettled run named runId when it is a plan stage run or a plan stage started it; else null.
function unsettledStageRun(audit, runId) {
  if (!audit || !UNSETTLED_AUDIT_PHASES.includes(audit.audit_phase)) return null;
  if (typeof runId !== "string" || runId !== audit.audit_run_id) return null;
  const entries = (Array.isArray(audit.ledger) ? audit.ledger : []).filter((e) => e && e.id === runId);
  const run = entries.length > 0 ? entries[entries.length - 1] : null;
  if (!run || run.outcome === "terminal") return null;
  return isStageRun(run) || preConfirmTr(run) ? run : null;
}

// A stage acceptance pins no content on a run that also carries TR5, so it never releases the TR5 gate.
function stageScopedSnapshot(run) {
  const snap = snapshotOf(run);
  return trIdsOf(run).includes("TR5") ? Object.assign(snap, { freshness_key: null, artifact_keys: null }) : snap;
}

function record(effectiveSid, run, verdict, reason, actor, reporter, snap = snapshotOf(run)) {
  const written = recordBlockOverride(effectiveSid, {
    audit_run_id: run.id,
    verdict,
    freshness_key: snap.freshness_key,
    artifact_keys: snap.artifact_keys,
    trigger_key: snap.trigger_key,
    reason,
    actor,
    reporter: reporter || DEFAULT_REPORTER,
  });
  return { written: written === true, snap };
}

const isStageRun = (run) => trIdsOf(run).length > 0 && trIdsOf(run).every((t) => STAGE_TRS.includes(t));

function ledgerRun(audit, runId) {
  const entries = (Array.isArray(audit.ledger) ? audit.ledger : []).filter((e) => e && e.id === runId);
  return entries.length > 0 ? entries[entries.length - 1] : null;
}

// #3170 S3-1: a stage run carries a TR1-3 trigger and no TR5; the run-id form judges it per stage.
const hasStageTrigger = (run) => !trIdsOf(run).includes("TR5") && trIdsOf(run).some((t) => STAGE_TRS.includes(t));

// The run's ledger entry when it is the last run of any stage it carries (lastStageRun); else null.
function lastStageRunNamed(audit, run) {
  const PCA = require("./pre-confirm-audit");
  for (const tr of trIdsOf(run).filter((t) => STAGE_TRS.includes(t))) {
    const last = PCA.lastStageRun(audit, tr);
    if (last && last.id === run.id) return last;
  }
  return null;
}

function refuseSupersededStageRun(audit, run) {
  const PCA = require("./pre-confirm-audit");
  const latest = trIdsOf(run).filter((t) => STAGE_TRS.includes(t))
    .map((tr) => { const l = PCA.lastStageRun(audit, tr); return `${tr}: ${l && l.id ? safeRunId(l.id) : "<none>"}`; });
  return refuse("not-last-stage-run",
    `run id ${safeRunId(run.id)} was superseded by a later run of its stage; accept the stage's last run instead (${latest.join(", ")}).`);
}

// prepare(sessionId, opts) -> { refusal } or { reason, audit, effectiveSid, actor }: the shared
// checks every recorder runs first. Reason gate first: a refused acceptance never touches state.
function prepare(sessionId, opts) {
  const reason = typeof opts.reason === "string" ? opts.reason.trim() : "";
  if (reason.length < MIN_REASON_LEN) {
    return { refusal: refuse("reason-too-short", `reason must be at least ${MIN_REASON_LEN} characters; got ${reason.length}.`) };
  }
  if (!sessionId || !SESSION_ID_RE.test(sessionId)) {
    return { refusal: refuse("invalid-session", "could not resolve a valid session id.") };
  }
  let resolved;
  try {
    resolved = resolveState(sessionId);
  } catch {
    return { refusal: refuse("state-unreadable", `could not read supervisor state for session ${sessionId}.`) };
  }
  const { state, effectiveSid } = resolved || {};
  if (!state) return { refusal: refuse("no-state", `no supervisor state for session ${sessionId}.`) };
  const actor = typeof opts.actor === "string" && opts.actor.length > 0 ? opts.actor : envActor();
  return { reason, audit: state.audit || {}, effectiveSid, actor };
}

// #3170 S3 — the stage form (opts.stage, a plan artifact name) at the run cap accepts the outcome of
// the stage's own last run (lastStageRun), never the global last terminal run; it arms nothing.
function recordStageFormAcceptance(p, opts) {
  const PCA = require("./pre-confirm-audit");
  const { stepForSuffix } = require("../workflow-state/plan-step-table");
  const { reason, audit, effectiveSid, actor } = p;
  const stage = String(opts.stage);
  const step = stepForSuffix(opts.stage);
  const trigger = step ? PCA.triggerForPlanStep(step) : null;
  if (!trigger) return refuse("not-a-plan-stage", `${stage} is not a plan stage with an audit trigger.`);
  const tr = trigger.tr_id;
  const count = audit.audit_run_counts && audit.audit_run_counts[tr];
  if (!Number.isInteger(count) || count < PCA.AUDIT_RUN_CAP) {
    return refuse("not-capped", `the ${stage} stage (${tr}) has not reached its audit run cap (${PCA.AUDIT_RUN_CAP}); ` +
      `the stage form is for the cap only. Accept the run by its id: echo "<<WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: run-NNNN <reason>>>".`);
  }
  const last = PCA.lastStageRun(audit, tr);
  if (!last) return refuse("no-stage-run", `the ${stage} stage (${tr}) has no audit run to accept.`);
  if (last.outcome === "armed") {
    return refuse("run-in-flight", `the last ${stage} run is still running. Accept it in the same stage form after its ` +
      "verdict, or after the cap procedure releases it.");
  }
  let verdict;
  if (last.outcome === "terminal" && STAGE_ACCEPTABLE_VERDICTS.includes(last.verdict)) verdict = last.verdict;
  else if (last.outcome === "discarded-stale") verdict = UNSETTLED_VERDICT;
  else return refuse("verdict-not-acceptable", `the last ${stage} run has no outcome the stage form accepts.`);
  const { written } = record(effectiveSid, last, verdict, reason, actor, opts.reporter, stageScopedSnapshot(last));
  if (!written) return refuse("write-failed", "failed to write the acceptance record.");
  return {
    ok: true, code: "recorded", verdict, tr_ids: trIdsOf(last), run_id: last.id,
    message: `${verdict} acceptance recorded for the ${stage} stage (${tr} past its audit run cap, actor ${actor}).`,
  };
}

// recordReviewedVerdictAcceptance(sessionId, { runId | stage, reason, actor, reporter })
//   -> { ok, code, message, verdict?, tr_ids?, run_id? }
function recordReviewedVerdictAcceptance(sessionId, opts = {}) {
  const runId = opts.runId;
  const p = prepare(sessionId, opts);
  if (p.refusal) return p.refusal;
  if (opts.stage !== undefined) return recordStageFormAcceptance(p, opts);
  const { reason, audit, effectiveSid, actor } = p;

  const unsettled = unsettledStageRun(audit, runId);
  if (unsettled) {
    const inherited = isStageRun(unsettled) ? [] : trIdsOf(unsettled).filter((t) => !STAGE_TRS.includes(t));
    const snap = inherited.length > 0 ? inheritedSnapshot(unsettled) : undefined;
    const { written } = record(effectiveSid, unsettled, UNSETTLED_VERDICT, reason, actor, opts.reporter, snap);
    if (!written) return refuse("write-failed", "failed to write the acceptance record.");
    const rel = releaseUnsettledRun(effectiveSid, runId);
    if (!rel || rel.released !== true) {
      return refuse("release-failed", `acceptance recorded but run ${safeRunId(runId)} was not released (${(rel && rel.reason) || "unknown"}).`);
    }
    const note = (inherited.length > 0
      ? `Only the plan stage audit wait has ended. The range of the inherited triggers (${inherited.join(", ")}) is not judged; the next TR5 audit covers it. `
      : "") + RERUN_NOW;
    return {
      ok: true, code: "recorded", verdict: UNSETTLED_VERDICT, tr_ids: trIdsOf(unsettled), note,
      message: `${UNSETTLED_VERDICT} acceptance recorded for ${runId} (the run is retired; actor ${actor}). ${note}`,
    };
  }

  const named = ledgerRun(audit, runId);
  const stageTarget = named && hasStageTrigger(named) ? lastStageRunNamed(audit, named) : undefined;
  if (stageTarget === null) return refuseSupersededStageRun(audit, named);
  const terminal = stageTarget || lastTerminalRun(audit);
  if (!terminal) return refuse("no-terminal-run", "no terminal audit run exists to accept.");
  if (stageTarget && stageTarget.outcome !== "terminal") {
    return refuse("run-not-terminal", `run ${safeRunId(runId)} has no verdict yet; accept it after its verdict.`);
  }
  if (terminal.id !== runId) {
    return refuse("not-last-terminal-run",
      `run id ${safeRunId(runId)} is not the last terminal run (${terminal.id ? safeRunId(terminal.id) : "<none>"}).`);
  }
  const acceptable = isStageRun(terminal) ? STAGE_ACCEPTABLE_VERDICTS : ACCEPTABLE_VERDICTS;
  if (!acceptable.includes(terminal.verdict)) {
    if (terminal.verdict === "CONTINUE") {
      return refuse("verdict-not-acceptable", "the last terminal run's verdict is CONTINUE — CONTINUE needs no acceptance.");
    }
    const shown = terminal.verdict === null || terminal.verdict === undefined ? "<none>" : safeVerdict(terminal.verdict);
    return refuse("verdict-not-acceptable",
      `the last terminal run's verdict is ${shown}, not ${ACCEPTABLE_VERDICTS.join(" or ")} — nothing to accept.`);
  }

  // Pinned straight off the terminal run, so recording needs no git recomputation.
  const { written, snap } = record(effectiveSid, terminal, terminal.verdict, reason, actor, opts.reporter);
  if (!written) return refuse("write-failed", "failed to write the acceptance record.");
  return {
    ok: true,
    code: "recorded",
    verdict: terminal.verdict,
    tr_ids: trIdsOf(terminal),
    message: `${terminal.verdict} acceptance recorded for ${runId} (freshness_key ${snap.freshness_key || "<none>"}, actor ${actor}).`,
  };
}

// recordStageCapAcceptance(sessionId, { step, runId, reason, actor, reporter }) -> same shape as above.
// Matches the stage's own last run (lastStageRun), the run judgeStage and acceptedOnError read.
function recordStageCapAcceptance(sessionId, opts = {}) {
  const PCA = require("./pre-confirm-audit");
  const runId = opts.runId;
  const p = prepare(sessionId, opts);
  if (p.refusal) return p.refusal;
  const { reason, audit, effectiveSid, actor } = p;
  const trigger = PCA.triggerForPlanStep(opts.step);
  if (!trigger) return refuse("not-a-plan-stage", `step ${String(opts.step)} has no plan-stage audit trigger.`);
  const tr = trigger.tr_id;
  const count = audit.audit_run_counts && audit.audit_run_counts[tr];
  if (!Number.isInteger(count) || count < PCA.AUDIT_RUN_CAP) {
    return refuse("not-capped", `${tr} has not reached its audit run cap (${PCA.AUDIT_RUN_CAP}).`);
  }
  const last = PCA.lastStageRun(audit, tr);
  if (!last || last.id !== runId) {
    return refuse("not-last-stage-run", `run id ${safeRunId(runId)} is not the last ${tr} run (${last && last.id ? safeRunId(last.id) : "<none>"}).`);
  }
  if (last.outcome !== "terminal") return refuse("run-not-terminal", `run ${safeRunId(runId)} is not terminal.`);
  if (!PCA.CAP_CONFIRM_VERDICTS.includes(last.verdict)) {
    const shown = last.verdict === null || last.verdict === undefined ? "<none>" : safeVerdict(last.verdict);
    return refuse("verdict-not-acceptable",
      `run ${safeRunId(runId)}'s verdict is ${shown}, not ${PCA.CAP_CONFIRM_VERDICTS.join(" or ")}. ${describeAcceptanceCommand(runId)}`);
  }
  const { written } = record(effectiveSid, last, last.verdict, reason, actor, opts.reporter, stageScopedSnapshot(last));
  if (!written) return refuse("write-failed", "failed to write the acceptance record.");
  return {
    ok: true, code: "recorded", verdict: last.verdict, tr_ids: trIdsOf(last),
    message: `${last.verdict} acceptance recorded for ${runId} (${tr} past its audit run cap, actor ${actor}).`,
  };
}

module.exports = { recordReviewedVerdictAcceptance, recordStageCapAcceptance, MIN_REASON_LEN };
