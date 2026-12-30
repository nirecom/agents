"use strict";
// Private cases of tests/hooks/feature-2698-c4-user-dialog-exemption.js.
// #2920 S5-1 / S5-4: an aborted session (workflow_aborted in its stream) quiets C4 on both lanes
// and C2 / C3 through supervisor-guard's early exit. The abort is pushed at the stream level so the
// hooks alone are under test, not the writer.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { X, C4, C2, started, armed, findingsOf } = require("./_shared");

function pushAbort(dir, sid, origin) {
  const p = path.join(dir, `${sid}.json`);
  const s = JSON.parse(fs.readFileSync(p, "utf8"));
  const ev = { kind: "workflow_aborted", reason: "test abort", origin, provenance: "declared", at: new Date().toISOString(), seq: s.events.length + 1 };
  if (origin !== "abort-sentinel") ev.downstream_session_id = "downstream-2920";
  s.events.push(ev);
  fs.writeFileSync(p, JSON.stringify(s));
}
function aborted(tag, origin) {
  const s = started(tag);
  pushAbort(s.dir, s.sid, origin);
  return s;
}
const assertQuiet = (dir, sid, r) => {
  assert.strictEqual(r.status, 0, `rc 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.ok(!r.json || r.json.decision !== "block", `no block (got ${r.stdout})`);
};

caseBegin("c4-workflow-aborted-is-silent", "hooks/stop-premature-stop-guard.js");
for (const origin of ["abort-sentinel", "adopt-auto"]) {
  test(`#2920: an aborted (${origin}) session with a non-dialog turn: exit 0, no output, no finding`, () => {
    const { dir, sid } = aborted(`ab${origin.length}`, origin);
    const r = X.runHook(C4, dir, X.stopInput(dir, sid, X.NON_DIALOG()));
    assertQuiet(dir, sid, r);
    assert.strictEqual(r.stdout.trim(), "", "no decision payload");
    assert.deepStrictEqual(findingsOf(dir, sid), [], "no premature-stop finding");
  });
}
test("#2920: an aborted session with a stalled step: the mechanism lane is quiet too", () => {
  const { dir, sid } = started("abmech");
  X.markSteps(dir, sid, [["research", "in_progress"]]);
  X.backdateStep(dir, sid, "research", 30 * 60 * 60 * 1000);
  pushAbort(dir, sid, "abort-sentinel");
  const r = X.runHook(C4, dir, X.stopInput(dir, sid, X.NON_DIALOG()));
  assertQuiet(dir, sid, r);
  assert.ok(!/\[C4 (mechanism-failure|premature-stop)\]/.test(r.stdout), `no C4 block (got ${r.stdout})`);
});
caseEnd();

caseBegin("c4-workflow-aborted-rows", "hooks/stop-premature-stop-guard.js");
const stubDeps = (over) => Object.assign({
  isWorkflowOff: () => false, isNextStepPaused: () => false, isWorkflowStarted: () => true,
  anyStepInFlight: () => false, isLookaheadOnlyInFlight: () => false, isUserDialogTurn: () => false,
  isWorkflowAborted: () => false,
}, over || {});
test("#2920: buildExemptionDeps carries isWorkflowAborted", () => {
  const g = require(X.lib(C4));
  assert.strictEqual(typeof g.buildExemptionDeps().isWorkflowAborted, "function");
});
test("#2920: session row workflow-aborted holds exactly when isWorkflowAborted(sid) does", () => {
  const g = require(X.lib(C4));
  const seen = [];
  const deps = stubDeps({ isWorkflowAborted: (sid) => { seen.push(sid); return true; } });
  assert.strictEqual(g.firstExemption("session", { sid: "s-ab" }, deps, []), "workflow-aborted");
  assert.deepStrictEqual(seen, ["s-ab"], "predicate called with the sid");
  assert.strictEqual(g.firstExemption("session", { sid: "s-ab" }, stubDeps(), []), null, "control: not aborted");
});
test("#2920: next-step-output row workflow-aborted-reason holds for REASON workflow-aborted*", () => {
  const g = require(X.lib(C4));
  for (const reason of ["workflow-aborted", "workflow-aborted-cleanup"]) {
    assert.strictEqual(g.firstExemption("next-step-output", { sid: "s", reason }, stubDeps(), []), "workflow-aborted-reason", reason);
  }
  for (const reason of ["cleanup", "no-state", "aborted"]) {
    assert.strictEqual(g.firstExemption("next-step-output", { sid: "s", reason }, stubDeps(), []), null, `control ${reason}`);
  }
});
test("#2920 M1-f: EXEMPTION_MATRIX rows workflow-aborted / workflow-aborted-reason = {c4:true, c2:false, nextStep:false, promptNotify:false}", () => {
  const { EXEMPTION_MATRIX } = require(X.lib("hooks/lib/stop-exemption-policy.js"));
  for (const id of ["workflow-aborted", "workflow-aborted-reason"]) {
    assert.deepStrictEqual(EXEMPTION_MATRIX[id], { c4: true, c2: false, nextStep: false, promptNotify: false }, id);
  }
});
caseEnd();

caseBegin("c2-workflow-aborted-early-exit", "hooks/supervisor-guard.js");
test("#2920: control — alert armed + non-dialog on a live session still blocks", () => {
  const { dir, sid } = armed("c2abctl");
  const r = X.runHook(C2, dir, X.stopInput(dir, sid, X.NON_DIALOG()));
  assert.strictEqual(r.status, 2, `rc 2 (stdout: ${r.stdout} stderr: ${r.stderr})`);
});
for (const origin of ["abort-sentinel", "abort-cli"]) {
  test(`#2920: alert armed + non-dialog on an aborted (${origin}) session -> C2 silent, alert untouched`, () => {
    const { dir, sid } = armed(`c2ab${origin.length}`);
    pushAbort(dir, sid, origin);
    const before = X.readSup(dir, sid);
    const r = X.runHook(C2, dir, X.stopInput(dir, sid, X.NON_DIALOG()));
    assertQuiet(dir, sid, r);
    assert.strictEqual(r.stdout.trim(), "", `no output (got ${r.stdout})`);
    assert.deepStrictEqual(X.readSup(dir, sid).alert, before.alert, "the alert was consumed");
  });
}
caseEnd();
