"use strict";
// Tests: hooks/workflow-state/cycle-state.js, hooks/workflow-state/record-step-verdict/release-steps.js
// Tags: feature-2581, release-part, release-approval, web-merge, dialog, scope:issue-specific, TL2, pwsh-not-required
// #2581: each release part, and each new cycle, needs its own approval; the forge answer is given by the memo
// that next-step itself passes, so no forge is asked.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const P = require("../lib/release-part-fixture");

const restore = isolate();
const { F, io } = P;
const SB = F.makeBase("f2581ap-");
const REPO = F.makeRepo(path.join(SB, "repo"));
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});
const { isReleaseApprovalSatisfied } = require(F.rel("hooks/workflow-state/release-approval.js"));
const { reconcileEffectiveState } = require(F.rel("hooks/workflow-state/effective-state.js"));
const { resolveSessionProfile, releaseApprovalChannelOf } = require(F.rel("hooks/workflow-state/session-profile.js"));
const { resetUserVerificationForDelivery } = require(F.rel("hooks/workflow-mark/delivery-boundary-reset.js"));
const { checkReleaseCompletion } = require(F.rel("hooks/workflow-state/record-step-verdict/release-steps.js"));
const { recordStepVerdict } = require(F.rel("hooks/workflow-state/record-step-verdict.js"));
const { closeCycleIfFinished } = require(F.rel("hooks/workflow-state/cycle-state.js"));
const PRE = ["branching_complete", "write_tests", "review_tests", "write_code", "run_tests", "review_security", "docs", "review_docs", "push_branch"];

const PR = (state) => ({ state, number: state === "NONE" ? "" : "102", mergeState: "", url: "", headSha: null, error: "" });
// view(sid, pr) -> [approved, what navigation reads for user_verification].
function view(sid, pr = "NONE") {
  const state = io().readState(sid);
  const profile = resolveSessionProfile(state, sid, { repoDir: REPO });
  const forgeMemo = new Map([[String(REPO), PR(pr)]]);
  const approved = isReleaseApprovalSatisfied(state, sid, { repoDir: REPO, profile, forgeMemo });
  const eff = reconcileEffectiveState(state, sid, { profile, repoDir: REPO, forgeMemo, deliveryBoundary: "navigate", evidencePolicy: { network: true }, resolveAll: true });
  const steps = (eff && (eff.steps || eff.effective || eff)) || {};
  const entry = steps.user_verification;
  return { approved, nav: entry && typeof entry === "object" ? entry.status : entry, channel: releaseApprovalChannelOf(state, profile) };
}
// at(sid, channel, {parts}): a session whose push is done and whose release waits for its approval.
function at(sid, channel, { parts = P.PARTS } = {}) {
  P.session(sid, { step: "user_verification", cwd: REPO, parts });
  io().setDeliveryProfile(sid, { deliveryPath: "pull_request", autoMergePr: channel === "dialog" ? "on" : "off", source: "default", origin: "fixture" });
  assert.strictEqual(view(sid).channel === "web-merge", channel === "web-merge", `fixture: the ${channel} channel`);
  return sid;
}
// merged(sid): the approval, the merge and its reset mark, and the record of merge_to_main.
function merged(sid, channel) {
  if (channel === "dialog") P.settle(sid, ["user_verification"]);
  resetUserVerificationForDelivery(sid, "gh-pr-merge");
  P.settle(sid, ["merge_to_main"]);
}
function intoPart2(sid, channel) {
  merged(sid, channel);
  P.append(sid, P.delivered(1));
  P.settle(sid, ["cleanup"]);
  P.boundary(sid);
  P.settle(sid, PRE);
}

caseBegin("dialog-each-part-needs-its-own-approval", "hooks/workflow-state/cycle-state.js");
test("dialog-each-part-needs-its-own-approval", () => {
  const sid = at("ap-dialog", "dialog");
  assert.strictEqual(view(sid).approved, false);
  merged(sid, "dialog");
  assert.deepStrictEqual([view(sid).approved, view(sid).nav], [true, "complete"], "right after the merge of part 1");
  P.append(sid, P.delivered(1));
  P.settle(sid, ["cleanup"]);
  P.boundary(sid);
  P.settle(sid, PRE);
  assert.deepStrictEqual([view(sid).approved, view(sid).nav], [false, "pending"], "part 2 before its approval");
  P.settle(sid, ["user_verification"]);
  assert.strictEqual(view(sid).approved, true, "part 2 after its approval");
});
caseEnd();

caseBegin("web-merge-reads-only-the-pr-of-this-part", "hooks/workflow-state/cycle-state.js");
test("web-merge-reads-only-the-pr-of-this-part", () => {
  const sid = at("ap-web", "web-merge");
  intoPart2(sid, "web-merge");
  assert.deepStrictEqual([view(sid, "NONE").approved, view(sid, "NONE").nav], [false, "pending"], "no PR of part 2");
  assert.deepStrictEqual([view(sid, "OPEN").approved, view(sid, "OPEN").nav], [false, "pending"], "the PR of part 2 is OPEN");
  assert.strictEqual(view(sid, "MERGED").approved, true, "the PR of part 2 is MERGED");
});
caseEnd();

caseBegin("merge-cannot-use-the-approval-of-the-last-part", "hooks/workflow-state/record-step-verdict/release-steps.js");
test("merge-cannot-use-the-approval-of-the-last-part", () => {
  const sid = at("ap-prior", "dialog");
  intoPart2(sid, "dialog");
  const r = checkReleaseCompletion(sid, "merge_to_main", "complete", "advance", { repoDir: REPO }, () => REPO);
  assert.deepStrictEqual([r.ok, r.kind], [false, "no-release-evidence"]);
  assert.strictEqual(P.statusOf(sid, "merge_to_main"), "pending");
});
caseEnd();

caseBegin("new-cycle-needs-an-approval", "hooks/workflow-state/cycle-state.js");
test("new-cycle-needs-an-approval", () => {
  // No release parts: the mark left on a pending user_verification must not approve the next issue.
  for (const channel of ["dialog", "web-merge"]) {
    for (const reason of ["reinit-entry", "workflow-init-complete"]) {
      const sid = at(`ap-cycle-${channel}-${reason}`, channel, { parts: null });
      merged(sid, channel);
      if (reason === "reinit-entry") assert.strictEqual(closeCycleIfFinished(sid, reason), true);
      else assert.strictEqual(recordStepVerdict(sid, "workflow_init", "complete", { gate: "sentinel" }).ok, true);
      assert.ok(!(io().readState(sid).steps.user_verification || {}).reset_reason, `${sid}: the mark must be gone`);
      assert.strictEqual(view(sid).approved, false, sid);
    }
  }
});
caseEnd();

caseBegin("close-marks-are-refused-while-a-part-is-left", "hooks/workflow-state/record-step-verdict/release-steps.js");
test("close-marks-are-refused-while-a-part-is-left", () => {
  const sid = at("ap-close", "dialog");
  merged(sid, "dialog");
  P.append(sid, P.delivered(1));
  P.settle(sid, ["cleanup"]);
  const gates = ["sentinel", "advance", "mark", "recorded-verdict"];
  for (const step of ["pre_final_report_gate", "final_report"]) {
    for (const gate of gates) {
      const r = checkReleaseCompletion(sid, step, "complete", gate, { repoDir: REPO }, () => REPO);
      assert.ok(r && r.ok === false, `${step} by ${gate} must be refused`);
      assert.match(r.message, /release-part end/, `${step} by ${gate} names the way to end`);
      assert.match(r.message, /next-step/, `${step} by ${gate} names the way to go on`);
    }
  }
});
caseEnd();

caseBegin("close-marks-pass-after-the-last-part", "hooks/workflow-state/record-step-verdict/release-steps.js");
test("close-marks-pass-after-the-last-part", () => {
  const sid = at("ap-last", "dialog");
  P.append(sid, P.declared(P.PARTS.slice(0, 2)));
  intoPart2(sid, "dialog");
  merged(sid, "dialog");
  P.append(sid, P.delivered(2));
  P.settle(sid, ["cleanup"]);
  const r = checkReleaseCompletion(sid, "pre_final_report_gate", "complete", "recorded-verdict", { repoDir: REPO }, () => REPO);
  assert.ok(!r || r.ok, r && r.message);
});
caseEnd();
