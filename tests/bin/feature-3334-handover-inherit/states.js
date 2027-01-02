"use strict";
// The workflow states of feature-3334-handover-inherit.js. Not a test on its own; no case markers.

const fs = require("node:fs");
const path = require("node:path");
const F = require("../../lib/session-handover-fixture");
const { approveLive } = require("../../lib/plan-approval-fixture");

const { P } = F;
const adopt = (o) => F.load("hooks/workflow-state/inheritance/adopt.js").adoptState(o);
const status = (sid, step) => P.io().readState(sid).steps[step].status;

// upstreamAt(step, o) -> sid of a workflow session at `step` whose three plans are approved.
function upstreamAt(step, o = {}) {
  const sid = F.workflowAt(step, o);
  for (const s of ["clarify_intent", "outline", "detail"]) approveLive(sid, s);
  return sid;
}
function untouched() {
  const sid = F.nextSid();
  P.seedState(sid, { ctx: { cwd: F.REPO } });
  return sid;
}
// take(upstreamSid, o) -> the answer of an automatic adoption, with the sid that adopted.
function take(upstreamSid, o = {}) {
  const downstreamSid = o.into || untouched();
  return Object.assign({ sid: downstreamSid }, adopt({ downstreamSid, upstreamSid, handover: { checkout: o.checkout || F.REPO } }));
}
// removedWorktree(name) -> the path of a linked worktree that existed and is gone.
function removedWorktree(name) {
  const wt = P.fwd(path.join(F.TMP, name));
  F.git(F.REPO, "worktree", "add", "-q", "-b", name, wt);
  F.git(F.REPO, "worktree", "remove", "--force", wt);
  return wt;
}
// snapshot() -> every file of the state and ticket directories with its content.
function snapshot() {
  const out = {};
  for (const dir of [process.env.WORKFLOW_STATE_DIR, F.TICKETS]) {
    for (const f of fs.readdirSync(dir, { recursive: true })) {
      const file = path.join(dir, f);
      if (fs.statSync(file).isFile()) out[file] = fs.readFileSync(file, "utf8");
    }
  }
  return out;
}

module.exports = { adopt, status, upstreamAt, untouched, take, removedWorktree, snapshot };
