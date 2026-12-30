"use strict";
// The diff of every plan changed in the open group, base -> latest (#2929). Shared by the judge's
// input and the diff file next-step names.

const { spawnSync } = require("child_process");
const { PLAN_STEPS } = require("../../../../hooks/workflow-state/plan-impact/record");
const { readPlan } = require("../../../../hooks/workflow-state/plan-impact/version-check");
const { verifiedSnapshotPath } = require("../../../../hooks/workflow-state/plan-impact/snapshot-store");

const DIFF_ARGS = ["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--"];

function diffOf(sid, state, step, base, latest) {
  const plan = readPlan(sid, step, state);
  if (!plan) throw new Error(`the ${step} plan file is missing`);
  const file = (sha) => (sha ? verifiedSnapshotPath(plan.ownerSid, step, sha) : "/dev/null");
  const r = spawnSync("git", [...DIFF_ARGS, file(base), file(latest)], { encoding: "utf8", timeout: 10000 });
  if (r.error || r.status !== 1) throw new Error(`git diff failed for ${step}: ${r.error ? r.error.message : r.stderr}`);
  return `## ${step}: ${plan.path}\n\n${r.stdout.slice(Math.max(0, r.stdout.indexOf("\n@@") + 1))}`;
}

// planDiffs(sid, state, group) -> text. Throws when a saved version is missing or altered.
function planDiffs(sid, state, group) {
  const changed = PLAN_STEPS.filter((s) => group.latest[s] && group.latest[s] !== group.base[s]);
  if (changed.length === 0) return "No plan differs from the base version.\n";
  return changed.map((s) => diffOf(sid, state, s, group.base[s], group.latest[s])).join("\n");
}

module.exports = { planDiffs };
