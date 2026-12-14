#!/usr/bin/env node
// tests/hooks/feature-2935-stop-blocks.js
// Tests: hooks/supervisor-guard/stop-blocks.js
// Tags: TL1, hooks, supervisor-guard, stop-blocks, user-dialog-turn, audit-warn, phase-a, scope:issue-specific
// TL3 gap: runStopBlocks runs in-process on a hand-built context with process.exit captured; the
// state reads that build the context in supervisor-guard.js are covered by the supervisor-guard suites.
// #2935: the tail of supervisor-guard.js keeps its fixed order — cumSev=error block, hang / armed
// block, audit WARN surface, legacy advisory, Phase A arm, plain exit — and a USER_VERIFIED dialog
// turn (userDialogTurn) silences the three alert branches only.
"use strict";

const { caseBegin, caseEnd } = require("../lib/harness");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");

const { runStopBlocks } = require(path.join(__dirname, "..", "..", "hooks/supervisor-guard/stop-blocks.js"));

// ctx(o) -> a context where nothing fires; o overrides fields.
function ctx(o) {
  return Object.assign({
    userDialogTurn: false, cumSev: "none", findings: [{ id: 1 }, { id: 2 }], alertPhase: "idle",
    hangDetected: false, alertArmedAt: null, isLegacyLayer2State: false, pendingAuditWarnContext: null,
    terminalPhases: new Set(["resolved"]), reasonArgs: () => ["x"],
    formatCumSevErrorReason: (f, a) => `cumsev:${f.length}:${a}`, formatL2ArmedReason: (cause, a) => `armed:${cause}:${a}`,
    tryIncrementFrozen: () => false, withAuditLaunch: (r) => `${r}+audit`, evaluatePhaseA: null, phaseA: () => [],
  }, o || {});
}
// run(c) -> {code, out}: runStopBlocks with process.exit and stdout captured.
function run(c) {
  const exit = process.exit;
  const write = process.stdout.write;
  let out = "";
  let code = null;
  process.exit = (n) => { code = n; throw Object.assign(new Error("exit"), { sbExit: true }); };
  process.stdout.write = (chunk) => { out += String(chunk); return true; };
  try { runStopBlocks(c); } catch (e) { if (!e || !e.sbExit) throw e; } finally { process.exit = exit; process.stdout.write = write; }
  return { code, json: out ? JSON.parse(out) : null };
}

caseBegin("stop-blocks-branch-order", "hooks/supervisor-guard/stop-blocks.js");
test("each branch: its payload and exit code", () => {
  const phaseA = (reason) => ({ evaluatePhaseA: () => (reason ? { reason } : {}), phaseA: () => ["a"] });
  const cases = [
    { name: "nothing", o: {}, code: 0, json: null },
    { name: "(2) cumSev=error", o: { cumSev: "error" }, code: 2, json: { decision: "block", reason: "cumsev:2:x+audit", systemMessage: "[EM Supervisor] block severity=error findings=2" } },
    { name: "(3) hang", o: { hangDetected: true, alertArmedAt: "t" }, code: 2, json: { decision: "block", reason: "armed:sentinel-hang:x+audit" } },
    { name: "(3) armed", o: { alertArmedAt: "t" }, code: 2, json: { decision: "block", reason: "armed:scheduled-review:x+audit" } },
    { name: "audit WARN", o: { pendingAuditWarnContext: "warn ctx" }, code: 0, json: { additionalContext: "warn ctx" } },
    { name: "(4) legacy warning", o: { cumSev: "warning", isLegacyLayer2State: true }, code: 0, json: { additionalContext: "cumsev:2:x" } },
    { name: "(4) legacy notice", o: { cumSev: "notice", isLegacyLayer2State: true }, code: 0, json: { additionalContext: "cumsev:2:x" } },
    { name: "(4) new-format warning", o: { cumSev: "warning" }, code: 0, json: null },
    { name: "Phase A arm", o: phaseA("arm audit"), code: 2, json: { decision: "block", reason: "arm audit" } },
    { name: "Phase A quiet", o: phaseA(null), code: 0, json: null },
    { name: "Phase A throws", o: { evaluatePhaseA: () => { throw new Error("x"); } }, code: 0, json: null },
  ];
  for (const c of cases) assert.deepEqual(run(ctx(c.o)), { code: c.code, json: c.json }, c.name);
});
test("precedence: error > hang/armed > audit WARN > legacy advisory > Phase A", () => {
  const all = { cumSev: "error", alertArmedAt: "t", pendingAuditWarnContext: "w", isLegacyLayer2State: true, evaluatePhaseA: () => ({ reason: "p" }), phaseA: () => [] };
  assert.equal(run(ctx(all)).json.reason, "cumsev:2:x+audit");
  assert.equal(run(ctx(Object.assign({}, all, { cumSev: "warning" }))).json.reason, "armed:scheduled-review:x+audit");
  assert.equal(run(ctx(Object.assign({}, all, { cumSev: "warning", alertArmedAt: null }))).json.additionalContext, "w");
  assert.equal(run(ctx(Object.assign({}, all, { cumSev: "warning", alertArmedAt: null, pendingAuditWarnContext: null }))).json.additionalContext, "cumsev:2:x");
  assert.deepEqual(run(ctx(Object.assign({}, all, { cumSev: "none", alertArmedAt: null, pendingAuditWarnContext: null }))), { code: 2, json: { decision: "block", reason: "p" } });
});
test("a frozen counter increment exits 0 without a payload on (2) and (3)", () => {
  for (const o of [{ cumSev: "error" }, { hangDetected: true }]) assert.deepEqual(run(ctx(Object.assign({ tryIncrementFrozen: () => true }, o))), { code: 0, json: null }, JSON.stringify(o));
});
caseEnd();

caseBegin("stop-blocks-quiet-turns", "hooks/supervisor-guard/stop-blocks.js");
test("a user-dialog turn or a terminal alert phase silences (2), (3) and (4) only", () => {
  for (const quiet of [{ userDialogTurn: true }, { alertPhase: "resolved" }]) {
    for (const o of [{ cumSev: "error" }, { hangDetected: true }, { alertArmedAt: "t" }, { cumSev: "warning", isLegacyLayer2State: true }]) {
      assert.deepEqual(run(ctx(Object.assign({}, o, quiet))), { code: 0, json: null }, `${JSON.stringify(quiet)} ${JSON.stringify(o)}`);
    }
    assert.deepEqual(run(ctx(Object.assign({ pendingAuditWarnContext: "w" }, quiet))), { code: 0, json: { additionalContext: "w" } }, "audit WARN still surfaces");
    const pa = { evaluatePhaseA: () => ({ reason: "p" }), phaseA: () => [] };
    assert.deepEqual(run(ctx(Object.assign(pa, quiet))), { code: 2, json: { decision: "block", reason: "p" } }, "Phase A still arms");
  }
});
caseEnd();
