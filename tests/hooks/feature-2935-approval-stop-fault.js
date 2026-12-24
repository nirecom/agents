"use strict";
// Tests: hooks/stop-confirm-plan-guard.js, hooks/stop-confirm-plan-guard/ending.js
// Tags: TL2, hooks, stop-hook, confirm-gate, plan-link, pr-link, approval, table-driven, scope:issue-specific
// #2935: when something around the Stop hook fails: a failed publish is asked for once more, and a scene it
// cannot judge, or whose state it cannot write, is a notice from the start, never a block.
// TL3 gap (what this test does NOT catch):
// - a real network or disk fault, and the notice as VS Code and the terminal show it
// Closest-to-action mitigation: the registered hook runs as a process on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

caseBegin("T7-transient-publish-failure-asks-once-then-notice", "hooks/stop-confirm-plan-guard/ending.js");
each("T7", X.PLANS, "a transient publish failure -> one request to publish again, then a notice", async (m) => {
  const s = X.planScene(m, { unpublished: true });
  s.env = { GIT_SSH_STUB_FAIL: "offline" };
  const text = X.line(s, { reason: "not-published" });
  const first = await X.stop(s, text);
  J.continues(first, "T7 first");
  assert.match(J.reasonOf(first), /bin\/plan-link/, `T7: the continue names the command that publishes again; ${J.show(first)}`);
  assert.ok(!J.sentinelIn(s, J.reasonOf(first)), `T7: not the sentinel yet; ${J.show(first)}`);
  J.notice(await X.stop(s, text), "T7 second");
});
caseEnd();

// A stage that cannot be stored bounds nothing, so a continue here would repeat on every Stop.
caseBegin("T10-unwritable-state-is-a-notice-never-a-loop", "hooks/stop-confirm-plan-guard/ending.js");
each("T10", ["intent", "pr"], "the state cannot be written, the line shown on two Stops -> a notice both times", async (m) => {
  const pre = `${X.PS.TMP}/state-write-fails.js`;
  fs.writeFileSync(pre, "const fs = require('fs'); const orig = fs.renameSync;\n" +
    "fs.renameSync = function (from, to) {\n" +
    "  if (String(to).includes('.presentation-state-')) throw Object.assign(new Error('fixture: the state cannot be written'), { code: 'EIO' });\n" +
    "  return orig.apply(this, arguments); };\n");
  const s = X.scene(m);
  const env = { NODE_OPTIONS: `${X.envOf(s).NODE_OPTIONS || ""} --require "${pre}"` };
  const first = await X.stop(s, X.line(s), { env });
  J.notice(first, "T10 unwritable state first");
  assert.match(J.noteOf(first), /its state could not be written/, `T10: the notice does not name the unwritten state; ${J.show(first)}`);
  J.notice(await X.stop(s, X.line(s), { env }), "T10 unwritable state second");
});
caseEnd();

// The broken approval state file is in feature-2935-approval-line-state.js with its recovery.
caseBegin("T10-undecidable-scene-is-a-notice-never-a-block", "hooks/stop-confirm-plan-guard.js");
each("T10", ["intent", "pr"], "the time budget is spent -> a notice", async (m) => {
  const s = X.scene(m);
  J.notice(await X.stop(s, X.line(s), { env: { STOP_CONFIRM_CONTINUE_T0_OFFSET_MS: "60000" } }), "T10 budget");
});
each("T10", X.PLANS, "judging the plan's audit throws -> a notice", async (m) => {
  const pre = `${X.PS.TMP}/readiness-throws.js`;
  fs.writeFileSync(pre, "const M = require('module'); const load = M._load;\n" +
    "M._load = function (req) { const r = load.apply(this, arguments); if (!/presentation-readiness(\\.js)?$/.test(String(req)) || !r) return r;\n" +
    "  return Object.assign({}, r, { stageReadiness() { throw new Error('fixture: the audit cannot be judged'); } }); };\n");
  const s = X.scene(m);
  const env = { NODE_OPTIONS: `${X.envOf(s).NODE_OPTIONS || ""} --require "${pre}"` };
  J.notice(await X.stop(s, X.line(s), { env }), "T10 audit");
});
test("T10 pr: the audit judgment yields error -> a notice that names the audit", async () => {
  // The fault sits inside the real judge, so "error" is its own answer and not a thrown exception.
  const pre = `${X.PS.TMP}/pr-audit-errors.js`;
  fs.writeFileSync(pre, "const M = require('module'); const load = M._load;\n" +
    "M._load = function (req) { const r = load.apply(this, arguments); if (!/supervisor-check(\\.js)?$/.test(String(req)) || !r) return r;\n" +
    "  return Object.assign({}, r, { lastTr5TerminalRun() { throw new Error('fixture: the ledger cannot be read'); } }); };\n");
  const s = X.prScene();
  const env = { NODE_OPTIONS: `${X.envOf(s).NODE_OPTIONS || ""} --require "${pre}"` };
  const r = await X.stop(s, X.line(s), { env });
  J.notice(r, "T10 pr audit");
  assert.match(J.noteOf(r), /audit could not be judged/, `T10: the notice does not name the audit; ${J.show(r)}`);
});
caseEnd();
