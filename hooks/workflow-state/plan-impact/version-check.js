"use strict";
// hooks/workflow-state/plan-impact/version-check.js — is a plan file still its confirmed version (#2929)?
// The version covers the approval range, so an edit of the issue list is not a change.

const fs = require("fs");
const { rowFor } = require("../plan-step-table");
const { PLAN_STEPS, lastConfirmed } = require("./record");

const statusOf = (state, step) => {
  const entry = state && state.steps && state.steps[step];
  return (entry && entry.status) || "pending";
};

// readPlan(sid, step, state) -> { ownerSid, path, text, sha }; null when there is no file. Throws when
// the file exists but does not read.
function readPlan(sid, step, state) {
  const { artifactRangeOfBuffer, shaOfArtifactBuffer } = require("../completion-approval");
  const owner = require("../plan-artifact-owner").resolvePlanArtifactOwner(sid, rowFor(step).suffix, state);
  let buf;
  try {
    buf = fs.readFileSync(owner.path);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  return { ownerSid: owner.ownerSid, path: owner.path, text: artifactRangeOfBuffer(buf, step), sha: shaOfArtifactBuffer(buf, step) };
}

// differsFromConfirmed(sid, step, state) -> true when the plan was confirmed once and its file is now
// different, missing or unreadable.
function differsFromConfirmed(sid, step, state) {
  const last = lastConfirmed(state && state.events)[step];
  if (!last) return false;
  try {
    const now = readPlan(sid, step, state);
    return !now || now.sha !== last.artifact_sha256;
  } catch (_) {
    return true;
  }
}

function changedPlans(sid, state) {
  return PLAN_STEPS.filter((s) => statusOf(state, s) !== "skipped" && differsFromConfirmed(sid, s, state));
}

const wasConfirmed = (state, step) => lastConfirmed(state && state.events)[step] !== null;

// testsNeedDeclaration(state) -> true while a returned plan change is being fixed: committed tests
// then prove only the old plan. A broken fold keeps the evidence rule; the gate reports it as error.
function testsNeedDeclaration(state) {
  try {
    return require("./fold").needsExplicitCompletion(state && state.events);
  } catch (_) {
    return false;
  }
}

module.exports = { statusOf, readPlan, differsFromConfirmed, changedPlans, wasConfirmed, testsNeedDeclaration };
