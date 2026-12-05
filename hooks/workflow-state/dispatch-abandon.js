"use strict";
// hooks/workflow-state/dispatch-abandon.js
// Settlement of a test-runner dispatch whose owner is gone (#3119): <stem>.abandoned ({at, by}).
// probeDeadStems runs outside any lock and writes nothing; a "dead" verdict never reverts, so the
// caller may settle later with writeAbandoned, which re-checks that no outcome arrived and creates
// the marker once (wx). An owner that cannot be judged (no owner JSON, another host) stays unsettled.
const fs = require("fs");
const path = require("path");
const { deriveDispatches } = require("./dispatch-settlement");
const { outcomeFileName, abandonedMarkerName } = require("../lib/worker-outcome-contract");
const { ownerLiveness, START_TIME_TIMEOUT_MS } = require("../lib/owner-liveness");
const { assertRealControlDir } = require("./state-io/control-dir");

const DISPATCHED_SUFFIX = ".dispatched";
const SETTLED_WORKER = "test-runner";
// A start-time read given less than this is not spawned: it would time out (detail Step 2).
const MIN_PROBE_MS = 300;

// readOwner(controlDir, stem) -> the owner JSON in <stem>.dispatched, or null (legacy ISO body, unreadable).
function readOwner(controlDir, stem) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(controlDir, `${stem}${DISPATCHED_SUFFIX}`), "utf8"));
    return v !== null && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch (_) {
    return null;
  }
}

// Open test-runner stems: dispatched, and no .abandoned, .ingested or outcome file (the scan is
// dispatch-settlement's deriveDispatches). A scan failure is no open stem: nothing is settled.
function unsettledStems(controlDir) {
  try {
    if (!assertRealControlDir(controlDir)) return [];
    return deriveDispatches(controlDir, SETTLED_WORKER).filter((d) => !d.ingested && !d.abandoned && !d.outcome).map((d) => d.stem);
  } catch {
    return [];
  }
}

// liveness(controlDir, stem, opts) -> ownerLiveness of the stem's recorded owner.
function liveness(controlDir, stem, opts) {
  return ownerLiveness(readOwner(controlDir, stem), opts);
}

// probeDeadStems(controlDir, {budgetMs?, startTimeOf?}) -> the open stems whose owner is dead.
// budgetMs bounds every start-time probe together; a probe left under MIN_PROBE_MS is not spawned
// (unknown). Without budgetMs each probe gets the default timeout.
function probeDeadStems(controlDir, opts) {
  const o = opts || {};
  const until = Number.isFinite(o.budgetMs) ? Date.now() + o.budgetMs : Infinity;
  const dead = [];
  for (const stem of unsettledStems(controlDir)) {
    const left = Math.min(START_TIME_TIMEOUT_MS, until - Date.now());
    const budgetMs = left < MIN_PROBE_MS ? 0 : left;
    if (liveness(controlDir, stem, { startTimeOf: o.startTimeOf, budgetMs }) === "dead") dead.push(stem);
  }
  return dead;
}

// writeAbandoned(controlDir, stem, by, opts) -> true when this call settled the stem. An outcome
// file refuses it unless opts.allowOutcome (the user's accept, which settles whatever has arrived).
function writeAbandoned(controlDir, stem, by, opts) {
  const allowOutcome = Boolean(opts && opts.allowOutcome);
  if (!allowOutcome && fs.existsSync(path.join(controlDir, outcomeFileName(stem)))) return false;
  try {
    fs.writeFileSync(path.join(controlDir, abandonedMarkerName(stem)), `${JSON.stringify({ at: new Date().toISOString(), by })}\n`, { flag: "wx" });
    return true;
  } catch (e) {
    if (e && e.code === "EEXIST") return false;
    throw e;
  }
}

module.exports = { MIN_PROBE_MS, readOwner, unsettledStems, liveness, probeDeadStems, writeAbandoned };
