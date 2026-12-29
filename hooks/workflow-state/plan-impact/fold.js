"use strict";
// hooks/workflow-state/plan-impact/fold.js — the state of a plan-change group, from the event list
// alone (#2929). Table: docs/architecture/claude-code/plan-impact-judgment.md.

const { VALID_STEPS } = require("../state-io/core");
const { PLAN_STEPS, RETURN_STEPS } = require("./record");

const idx = (step) => VALID_STEPS.indexOf(step);

// One write stamps one `at`, so consecutive events with the same `at` are one batch.
function batchesOf(events) {
  const out = [];
  let current = null;
  for (const e of events || []) {
    if (!e || typeof e !== "object") continue;
    if (!current || current[0].at !== e.at) out.push((current = []));
    current.push(e);
  }
  return out;
}

function close(g) {
  g.state = "idle";
  g.reset_to = null;
  g.base = Object.assign({}, g.latest);
}

function applyConfirmed(g, status, e) {
  if (g.latest[e.step] === e.artifact_sha256) return;
  g.latest[e.step] = e.artifact_sha256;
  const after = RETURN_STEPS.filter((s) => idx(s) > idx(e.step) && status[s] !== "skipped");
  const downstreamDone = after.some((s) => status[s] === "complete");
  if (g.state === "idle") {
    if (downstreamDone && g.base[e.step]) g.state = "due";
    else g.base[e.step] = e.artifact_sha256;
  } else if (g.state === "returning") {
    g.state = "due";
    g.reset_to = null;
  } else if (g.state === "returned" && downstreamDone) {
    if (!g.reset_to || idx(after[0]) < idx(g.reset_to)) g.reset_to = after[0];
  }
}

function applyVerdict(g, e) {
  if (g.state === "idle" || (e.by === "agent" && g.state !== "due")) return;
  if (e.result === "none") close(g);
  else {
    g.state = "returning";
    g.reset_to = e.return_step;
  }
}

// foldPlanImpact(events) -> { state: idle | due | returning | returned, base, latest, reset_to }.
function foldPlanImpact(events) {
  const none = () => Object.fromEntries(PLAN_STEPS.map((s) => [s, null]));
  const g = { state: "idle", base: none(), latest: none(), reset_to: null };
  const status = {};
  for (const batch of batchesOf(events)) {
    for (const e of batch) if (e.kind === "step_status") status[e.step] = e.status;
    const reset = batch.find((e) => e.kind === "reset");
    if (reset && g.reset_to && idx(reset.from_step) <= idx(g.reset_to)) {
      g.state = "returned";
      g.reset_to = null;
    }
    for (const e of batch) {
      if (e.kind === "plan_confirmed") applyConfirmed(g, status, e);
      if (e.kind === "plan_impact_verdict") applyVerdict(g, e);
    }
    const coded = !reset && batch.some((e) => e.kind === "step_status" && e.step === "write_code" && e.status === "complete");
    if (coded && g.state === "returned" && !g.reset_to) close(g);
  }
  return g;
}

// needsExplicitCompletion(events) — while a returned group is being fixed, old evidence completes nothing.
function needsExplicitCompletion(events) {
  return ["returning", "returned"].includes(foldPlanImpact(events).state);
}

module.exports = { foldPlanImpact, needsExplicitCompletion };
