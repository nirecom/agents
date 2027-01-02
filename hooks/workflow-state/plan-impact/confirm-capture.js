"use strict";
// hooks/workflow-state/plan-impact/confirm-capture.js — records a plan's confirmed version in the
// write that completes or re-approves it (#2929). appendEvents calls it under the state lock.

const { PLAN_STEPS, lastConfirmed } = require("./record");

class PlanSnapshotError extends Error {
  constructor(step, cause) {
    super(`the confirmed version of ${step} could not be saved (${(cause && cause.code) || "unreadable"}); fix the ${step} plan file or the session control directory, then complete the step again`);
    this.name = "PlanSnapshotError";
    this.code = "plan-snapshot-failed";
    this.step = step;
    this.cause = cause;
  }
}

function refuse(message) {
  const e = new Error(message);
  e.name = "ReleasePartPlanError";
  throw e;
}

// The commit of origin's default branch, where the overlap check of the later release parts starts.
function mainCommitOf(cwd) {
  const { spawnSync } = require("node:child_process");
  const { toWindowsPath } = require("../../lib/branch-diff");
  const runGit = (args) => spawnSync("git", args, { cwd: toWindowsPath(String(cwd || ".")), encoding: "utf8", windowsHide: true, timeout: 10000 });
  const ref = require("../../lib/origin-default-ref").originDefaultRef(runGit);
  return ref ? String(runGit(["rev-parse", "--verify", "-q", `${ref}^{commit}`]).stdout || "").trim() : "";
}

// declarationOf(next, text, cwd) -> the release_parts_declared event this detail plan calls for, or null (#2581).
function declarationOf(next, text, cwd) {
  const now = require("../state-io/release-parts-fold").foldReleaseParts(next.events);
  // An end keeps its answer: the plan's old headings must not start the split again.
  if (now && now.ended && now.ended.total >= 1) return null;
  const plan = require("../release-parts/plan-form").parsePlanForm(text).parts;
  const parts = (plan.length > 1 ? plan : []).map(({ number, name, files, removes_old_side }) => ({ number, name, files, removes_old_side }));
  if (parts.length === 0 && !(now && now.total)) return null;
  const isReleased = (n) => Boolean(now) && (n < now.current || now.delivered.some((d) => d.part === n));
  if (now && parts.length === 0 && isReleased(1)) {
    refuse("the plan drops a split that already released a part; stop splitting with bin/workflow/release-part end --close|--keep-open --session <sid>, then complete detail again");
  }
  const changed = now && now.parts.find((p, i) => isReleased(p.number) && JSON.stringify(p) !== JSON.stringify(parts[i] || null));
  if (changed) refuse(`release part ${changed.number} is already released, so the plan cannot change it; restore its name, files and \`Removes old side\``);
  const main_commit = mainCommitOf(cwd);
  if (!main_commit) refuse("the release parts cannot be recorded: the commit of origin's default branch is unreadable; fetch origin, then complete detail again");
  if (now && now.main_commit === main_commit && JSON.stringify(now.parts) === JSON.stringify(parts)) return null;
  return { kind: "release_parts_declared", parts, main_commit, provenance: "observed", origin: "plan-confirm-capture" };
}

const confirms = (e) =>e.kind === "plan_approval" || (e.kind === "step_status" && e.status === "complete");

// withConfirmations(sid, next, appended) -> `next`, plus one plan_confirmed per plan whose version is
// new and the release parts a detail plan declares. A reset batch re-asserts earlier steps, which confirms
// nothing. Throws PlanSnapshotError, or the refusal of a release part form the user has to fix.
function withConfirmations(sid, next, appended) {
  if (appended.some((e) => e.kind === "reset")) return next;
  const steps = PLAN_STEPS.filter((s) => appended.some((e) => e.step === s && confirms(e)));
  if (steps.length === 0) return next;
  const { statusOf, readPlan } = require("./version-check");
  const { steps: folded, cwd } = require("../state-io/projection").projectState(next);
  const view = Object.assign({}, next, { steps: folded });
  const added = [];
  for (const step of steps) {
    if (statusOf(view, step) !== "complete") continue;
    let plan;
    try {
      plan = readPlan(sid, step, view);
    } catch (e) {
      throw new PlanSnapshotError(step, e);
    }
    const declaration = step === "detail" && plan ? declarationOf(next, plan.text, cwd) : null;
    if (declaration) added.push(declaration);
    try {
      const last = lastConfirmed(next.events)[step];
      if (!plan || (last && last.artifact_sha256 === plan.sha)) continue;
      require("./snapshot-store").saveSnapshot(plan.ownerSid, step, plan.sha, plan.text);
      added.push({ kind: "plan_confirmed", step, artifact_sha256: plan.sha, provenance: "observed", origin: "plan-confirm-capture" });
    } catch (e) {
      throw new PlanSnapshotError(step, e);
    }
  }
  if (added.length === 0) return next;
  const at = appended[appended.length - 1].at;
  const events = next.events.concat(added.map((e, i) => Object.assign(e, { at, seq: next.events.length + i + 1 })));
  return Object.assign({}, next, { events });
}

module.exports = { PlanSnapshotError, withConfirmations };
