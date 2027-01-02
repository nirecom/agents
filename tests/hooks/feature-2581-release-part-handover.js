"use strict";
// Tests: hooks/workflow-state/workflow-abort.js, hooks/workflow-state/effective-state.js, hooks/workflow-state/record-step-verdict.js
// Tags: feature-2581, release-part, session-inherit, workflow-abort, scope:issue-specific, TL2, pwsh-not-required
// #2581: a session with release parts left can be handed over at any point; after the last part it is delivered.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const P = require("../lib/release-part-fixture");

const restore = isolate();
const { F, io } = P;
const SB = F.makeBase("f2581ho-");
fs.mkdirSync(path.join(SB, "transcripts"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(SB, "transcripts");
const REPO = F.makeRepo(path.join(SB, "repo"));
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});
const abort = require(F.rel("hooks/workflow-state/workflow-abort.js"));
const { evaluateResumability } = require(F.rel("hooks/workflow-state/effective-state.js"));
const { recordStepVerdict } = require(F.rel("hooks/workflow-state/record-step-verdict.js"));
const { applyInheritance } = require(F.rel("hooks/workflow-state/inheritance/apply.js"));
const TWO = P.PARTS.slice(0, 2);

// Every point of a two-part release, and whether the session can still be handed over there.
const POINTS = [
  ["before-merge", true, () => {}],
  ["merged-before-boundary", true, (sid) => P.release(sid, 1, { upTo: "merge_to_main" })],
  ["after-boundary", true, (sid) => P.nextPart(sid, 1)],
  ["last-before-merge", true, (sid) => { P.nextPart(sid, 1); P.settle(sid, ["branching_complete", "write_tests"]); }],
  ["last-merged", false, (sid) => { P.nextPart(sid, 1); P.release(sid, 2, { upTo: "merge_to_main" }); }],
];
function at(prefix, [name, , go]) {
  const sid = `${prefix}-${name}`;
  P.session(sid, { cwd: REPO, parts: TWO });
  go(sid);
  return sid;
}
// inherit(up, down): the session-downstream takes over as /resume-session does.
function inherit(up, down) {
  const state = io().createInitialState(down, { cwd: REPO, git_branch: "feature/fixture" });
  io().writeState(down, state);
  applyInheritance(down, state.created_at, up, {});
  return down;
}

caseBegin("resumable-until-the-last-part-is-merged", "hooks/workflow-state/effective-state.js");
test("resumable-until-the-last-part-is-merged", () => {
  for (const point of POINTS) {
    assert.deepStrictEqual(evaluateResumability(io().readState(at("ho-res", point))), { eligible: point[1], reason: point[1] ? null : "delivered" }, point[0]);
  }
});
caseEnd();

caseBegin("a-single-release-is-delivered-at-its-merge", "hooks/workflow-state/effective-state.js");
test("a-single-release-is-delivered-at-its-merge", () => {
  F.need(P.M.parts, "hasUnreleasedParts");
  P.session("ho-single", { cwd: REPO });
  P.settle("ho-single", P.PART_STEPS().slice(0, -1));
  assert.deepStrictEqual(evaluateResumability(io().readState("ho-single")), { eligible: false, reason: "delivered" });
});
caseEnd();

caseBegin("upstream-is-aborted-until-the-last-part-is-merged", "hooks/workflow-state/workflow-abort.js");
test("upstream-is-aborted-until-the-last-part-is-merged", () => {
  for (const point of POINTS) {
    const up = at("ho-ab", point);
    io().writeState(`${up}-d`, Object.assign(io().createInitialState(`${up}-d`, { cwd: REPO, git_branch: "main" }), { upstream_session_id: up }));
    const live = abort.selectAbortTargets(io().readState(`${up}-d`)).map((t) => t.sid);
    assert.deepStrictEqual(live, point[1] ? [up] : [], point[0]);
    assert.deepStrictEqual(abort.recordWorkflowAborted(up, { origin: "adopt-auto", downstreamSid: `${up}-d`, reason: "fixture" }),
      point[1] ? { recorded: true, reason: null } : { recorded: false, reason: "delivered" }, point[0]);
  }
});
caseEnd();

caseBegin("inherited-session-goes-on-from-the-same-part", "hooks/workflow-state/record-step-verdict.js");
test("inherited-session-goes-on-from-the-same-part", () => {
  const current = F.need(P.M.parts, "currentPart");
  const total = F.need(P.M.parts, "totalParts");
  for (const [point, part] of [[POINTS[1], 1], [POINTS[2], 2]]) {
    const up = at("ho-up", point);
    const down = inherit(up, `${up}-d`);
    // The abort the handover writes on the session-upstream must not change what was copied.
    abort.recordWorkflowAborted(up, { origin: "adopt-auto", downstreamSid: down, reason: "fixture" });
    const state = io().readState(down);
    assert.deepStrictEqual([current(state), total(state)], [part, 2], point[0]);
    assert.deepStrictEqual(state.release_parts.delivered.map((d) => d.env.PR_NUMBER), ["101"], point[0]);
    assert.strictEqual(recordStepVerdict(down, "workflow_init", "complete", { gate: "sentinel" }).ok, true);
    assert.strictEqual(P.statusOf(down, "detail"), "complete", `${point[0]}: the plan steps stay`);
    assert.strictEqual(current(io().readState(down)), part, `${point[0]}: no new cycle`);
  }
});
caseEnd();

caseBegin("workflow-init-goes-on-with-the-current-part", "hooks/workflow-state/record-step-verdict.js");
test("workflow-init-goes-on-with-the-current-part", () => {
  for (const point of POINTS.slice(1, 4)) {
    const sid = at("ho-init", point);
    const before = Object.entries(io().readState(sid).steps).map(([s, e]) => [s, e.status]);
    assert.strictEqual(recordStepVerdict(sid, "workflow_init", "complete", { gate: "sentinel" }).ok, true, point[0]);
    assert.deepStrictEqual(Object.entries(io().readState(sid).steps).map(([s, e]) => [s, e.status]), before, point[0]);
  }
  const done = at("ho-init", POINTS[4]);
  P.settle(done, ["cleanup"]);
  recordStepVerdict(done, "workflow_init", "complete", { gate: "sentinel" });
  assert.strictEqual(P.statusOf(done, "detail"), "pending", "after the last part the next issue starts from nothing");
});
caseEnd();

caseBegin("deliver-after-a-handover-writes-to-the-session-downstream", "hooks/workflow-state/record-step-verdict.js");
test("deliver-after-a-handover-writes-to-the-session-downstream", () => {
  const main = F.makeRepo(path.join(SB, "deliver"));
  const wt = F.addWorktree(main, path.join(SB, "deliver-wt"), "feature/fixture");
  P.session("ho-dl-up", { step: "cleanup", cwd: main, parts: TWO });
  const down = inherit("ho-dl-up", "ho-dl-down");
  P.control("ho-dl-up", "final-report-env.json", P.envOf(1, { WORKTREE_PATH: wt.replace(/\\/g, "/") }));
  const r = P.cli(["deliver", "--session", down, "--env-session", "ho-dl-up"], { cwd: wt });
  assert.strictEqual(r.rc, 0, r.show);
  assert.deepStrictEqual([down, "ho-dl-up"].map((s) => P.eventsOf(s, "release_part_delivered").length), [1, 0]);
});
caseEnd();
