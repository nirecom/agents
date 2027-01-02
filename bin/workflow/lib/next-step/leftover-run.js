"use strict";
// leftover-run.js (#3309): the gate's answer for a plan audit run that is still open at a step whose gate does not
// judge that audit itself. Order of the answers: docs/architecture/claude-code/supervisor-audit-ledger.md "PM route".

const fs = require("fs");
const path = require("path");

const HOOKS = path.resolve(__dirname, "..", "..", "..", "..", "hooks");
const { inFlightRun } = require(path.join(HOOKS, "lib", "audit-ledger"));
const { planStepOfCause, RERUN_AFTER_WAIT } = require(path.join(HOOKS, "lib", "pm-audit-wait"));
const { describeAcceptanceCommand, safeRunId } = require(path.join(HOOKS, "lib", "null-freshness", "acceptance"));
const PCA = require(path.join(HOOKS, "lib", "pre-confirm-audit"));
const W = require(path.join(HOOKS, "lib", "pm-review-writer"));
const AR = require("./pm-audit-route");

const NO_PLAN_CHANGE = "The plan needs no change.";
const ASK_ACCEPT = "Ask the user with AskUserQuestion whether to accept this run; the other choice is to keep the run and wait.";

// A missing file is no run; a file that cannot be read is not (the shared readState answers null for both).
function readAudit(sid) {
  const { getStatePath } = require(path.join(HOOKS, "lib", "supervisor-state-writer", "shared"));
  let text;
  try {
    text = fs.readFileSync(getStatePath(sid), "utf8");
  } catch (e) {
    if (e && e.code === "ENOENT") return null;
    throw e;
  }
  const state = JSON.parse(text);
  if (!state || typeof state !== "object" || Array.isArray(state)) throw new Error("the supervisor state is not an object");
  return state.audit || null;
}

// The one owner lookup of an answer: {kind: "ask"|"pm"|"none", pm, pms, reason, failure, once, requested}.
function lookUp(sid) {
  const value = AR.requestedRoute();
  if (value === undefined) {
    const d = AR.readDestination(sid);
    return { kind: d.dest, pm: d.pm, pms: d.pms || [], reason: d.failure || d.reason, failure: d.failure, once: false, requested: false };
  }
  const p = AR.pickRequested(sid, value);
  const kind = p.refused ? "ask" : p.pm ? "pm" : "none";
  return { kind, pm: p.pm || null, pms: p.pms || [], reason: p.refused, failure: p.failure, once: p.once === true, requested: true };
}

// The candidate that already holds the run, when the run can stay as it is; else null.
function holderOf(own, dest, findings, runId) {
  if (!dest) return null;
  if (!own.requested) return own.pms.find((c) => c.session_id === dest) || null;
  if (own.kind !== "pm" || own.pm.session_id !== dest) return null;
  return !own.once || W.isOnceRun(findings, runId) ? own.pm : null;
}

function decide(sid, ctx, audit, run, step) {
  const id = run.run_id;
  const findings = Array.isArray(audit.findings) ? audit.findings : [];
  const own = lookUp(sid);
  const dest = W.destOfRun(findings, id);
  if (!dest && own.kind === "none") return null;
  const answer = (action, runId, route, hint, state = "leftover") =>
    ({ action, runId, hint, reason: `${step}: pre-confirm-audit:${state}, pm-route:${route}` });
  const request = (runId, pm) =>
    answer("audit-wait", runId, "pm", `${PCA.formatPmRequest(runId, step, pm)} ${describeAcceptanceCommand(runId)}`);
  const question = () => answer("audit-wait", id, "ask", AR.askHint(step, own.reason, own.pms, own.failure, id));
  const blocked = (state, why) =>
    answer("audit-block", id, "none", `${why} ${NO_PLAN_CHANGE} ${ASK_ACCEPT} ${describeAcceptanceCommand(id)}`, state);

  if (own.requested && own.kind === "ask") return question();
  const holder = holderOf(own, dest, findings, id);
  if (holder) return request(id, holder);
  if (own.kind === "ask") return question();

  if (dest && !own.pms.some((c) => c.session_id === dest)) {
    const j = PCA.judgeStage(sid, step, ctx);
    if (j.runId !== id && (j.state === "accepted" || j.state.startsWith("settled-"))) {
      return blocked("leftover-settled",
        `The plan audit run ${safeRunId(id)} (${step}) is still open for a PM that is no longer assigned, and the run ${safeRunId(j.runId)} already judged this plan.`);
    }
  }
  if (PCA.countOf(audit, PCA.triggerForPlanStep(step).tr_id) >= PCA.AUDIT_RUN_CAP) {
    return blocked("leftover-capped",
      `The plan audit run ${safeRunId(id)} (${step}) is still open, and its stage reached the audit run cap (${PCA.AUDIT_RUN_CAP}), so no other run can replace it.`);
  }

  const pm = own.kind === "pm" ? own.pm : null;
  const arm = PCA.armStage(sid, step, ctx, pm ? { force: true, dest: pm.session_id, once: own.once } : { force: true }) || {};
  const armedId = arm.audit_run_id || arm.run_id;
  if (arm.ok === true && armedId) {
    return pm ? request(armedId, pm) : answer("audit-wait", armedId, "subagent", PCA.formatLaunch(armedId, step));
  }
  const now = arm.reason === "cap-reached" ? inFlightRun(readAudit(sid)) : run;
  const why = now && now.run_id === id
    ? `The plan audit run ${safeRunId(id)} (${step}) is still open and could not be replaced (${arm.reason || "unknown"}). ${NO_PLAN_CHANGE} ${describeAcceptanceCommand(id)}`
    : `The plan audit run ${safeRunId(id)} (${step}) has already ended. Rerun next-step --gate and follow its GATE_ACTION.`;
  return answer("audit-block", id, pm ? "pm" : "subagent", why);
}

/**
 * judgeLeftover(sid, ctx, opts) -> {action, runId, hint, reason} of a plan audit run that is still open, or null.
 * opts.gated: the step has its own confirm gate; without one the hint also names the stopped command.
 */
function judgeLeftover(sid, ctx, opts) {
  if (require(path.join(HOOKS, "lib", "session-markers")).isWorkflowOff(sid)) return null;
  const finish = (a) => (a && !(opts && opts.gated) ? { ...a, hint: `${a.hint} ${RERUN_AFTER_WAIT}` } : a);
  let audit;
  try {
    audit = readAudit(sid);
  } catch (e) {
    return finish({
      action: "audit-block", runId: null, reason: "pre-confirm-audit:leftover-state-unreadable, pm-route:none",
      hint: `The supervisor state could not be read (${e && e.message}), so an open plan audit run cannot be ruled out. ` +
        "Report this to the user, and rerun next-step --gate once the state file can be read.",
    });
  }
  const run = inFlightRun(audit);
  const step = run ? planStepOfCause(run.cause) : null;
  if (!step || W.isFallbackRun(audit.findings, run.run_id)) return null;
  try {
    return finish(decide(sid, ctx, audit, run, step));
  } catch (e) {
    return finish({
      action: "audit-block", runId: run.run_id, reason: `${step}: pre-confirm-audit:leftover-error, pm-route:none`,
      hint: `The plan audit run ${safeRunId(run.run_id)} (${step}) is still open and could not be judged (${e && e.message}). ` +
        `${NO_PLAN_CHANGE} Rerun next-step --gate. ${describeAcceptanceCommand(run.run_id)}`,
    });
  }
}

module.exports = { judgeLeftover };
