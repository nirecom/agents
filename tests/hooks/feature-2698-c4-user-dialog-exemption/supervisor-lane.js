"use strict";
// Private cases of tests/hooks/feature-2698-c4-user-dialog-exemption.js: the C2 supervisor-guard on a dialog turn
// and its fact line.
const assert = require("node:assert");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { X, C2, started, armed, AUQ_END } = require("./_shared");

caseBegin("c2-alert-armed-dialog-turn", "hooks/supervisor-guard.js");
test("control: alert armed + non-dialog transcript -> C2 blocks", () => {
  const { dir, sid } = armed("c2ctl");
  const r = X.runHook(C2, dir, X.stopInput(dir, sid, X.NON_DIALOG()));
  assert.strictEqual(r.status, 2, `rc 2 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.ok(r.json && r.json.decision === "block");
});
test("alert armed + dialog transcript (text answer after Grep) -> C2 silent", () => {
  const { dir, sid } = armed("c2dlg");
  const r = X.runHook(C2, dir, X.stopInput(dir, sid, X.DIALOG()));
  assert.strictEqual(r.status, 0, `rc 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.ok(!r.json || r.json.decision !== "block", `no block (got ${r.stdout})`);
});
test("alert armed + a turn ending in AskUserQuestion -> C2 silent", () => {
  const { dir, sid } = armed("c2auq");
  const r = X.runHook(C2, dir, X.stopInput(dir, sid, AUQ_END()));
  assert.strictEqual(r.status, 0, `rc 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.ok(!r.json || r.json.decision !== "block", `no block (got ${r.stdout})`);
});
caseEnd();

// #2731 S3-10: the cumSev=error block shows the user only a fact line; the reason is unchanged.
caseBegin("c2-cumsev-error-fact-line", "hooks/supervisor-guard.js");
test("cumSev=error + non-dialog -> systemMessage is [EM Supervisor] block severity=error findings=<N>", () => {
  const C = require("../../lib/system-message-contract");
  const s = started("c2err");
  const f = (d) => ({ categories: ["workflow"], severity: "error", detail: d, reporter: "test", timestamp: new Date().toISOString() });
  X.seedSup(s.dir, s.sid, { alert: { cumulative_severity: "error", findings: [f("e-one"), f("e-two")] } });
  const r = X.runHook(C2, s.dir, X.stopInput(s.dir, s.sid, X.NON_DIALOG()));
  assert.strictEqual(r.status, 2, `rc 2 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.ok(r.json && r.json.decision === "block" && typeof r.json.reason === "string", `a block with a reason (got ${r.stdout})`);
  assert.strictEqual(r.json.systemMessage, "[EM Supervisor] block severity=error findings=2");
  C.assertSystemMessageContract(r.json.systemMessage);
  assert.ok(r.json.reason.length > r.json.systemMessage.length, "the model-facing reason keeps its explanation");
});
caseEnd();
