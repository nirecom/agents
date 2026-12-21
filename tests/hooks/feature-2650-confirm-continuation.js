"use strict";
// Tests: hooks/lib/confirm-gate/plan-gate.js, bin/workflow/lib/next-step/gate-mode.js, hooks/confirm-checkpoint.js, hooks/stop-confirm-plan-guard.js
// Tags: confirm-checkpoint, confirm-gate, TL2, scope:issue-specific
// #2650 G1-G5: planGateState is the one reading of the CONFIRM_* flags that the gate CLI and the
// confirm-checkpoint hook share. Each case runs feature-2650-confirm-continuation/gate-driver.js in
// its own process (its probe counter is per process) and takes every line it prints as one assertion.
// What a Stop asks for: feature-2935-approval-*.js.
// TL3 gap: the hook firing in a real session; mitigation: bin/check-verification-gate.sh hook-registration.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const restore = isolate();
after(restore);
const DRIVER = path.join(__dirname, "feature-2650-confirm-continuation", "gate-driver.js");

async function drive(t, mode) {
  const r = spawnSync(process.execPath, [DRIVER, mode], { encoding: "utf8", timeout: 120000, cwd: process.env.WORKFLOW_STATE_DIR });
  assert.strictEqual(r.status, 0, `driver exit ${r.status}: ${r.stdout}${r.stderr}`);
  const lines = r.stdout.split(/\r?\n/).filter((l) => /^(PASS|FAIL)\|/.test(l));
  assert.ok(lines.length > 0, `the driver asserted nothing: ${r.stdout}${r.stderr}`);
  for (const l of lines) {
    const [verdict, name, ...detail] = l.split("|");
    await t.test(name, () => assert.strictEqual(verdict, "PASS", detail.join("|")));
  }
}

caseBegin("g1-plan-gate-state-matches-gate-cli", "bin/workflow/lib/next-step/gate-mode.js");
test("G1 planGateState agrees with the gate CLI for every stage and value", (t) => drive(t, "G1"));
caseEnd();

caseBegin("g2-intent-off-is-on-without-probe", "hooks/lib/confirm-gate/plan-gate.js");
test("G2 CONFIRM_INTENT=off reads ON without a probe", (t) => drive(t, "G2"));
caseEnd();

caseBegin("g3-probe-failure-is-error-for-every-caller", "hooks/confirm-checkpoint.js");
test("G3 a failing probe waives nothing for any caller", (t) => drive(t, "G3"));
caseEnd();

caseBegin("g4-off-with-trailing-blank-is-on", "hooks/confirm-checkpoint.js");
test("G4 'off ' is not the off literal", (t) => drive(t, "G4"));
caseEnd();

caseBegin("g5-nonpositive-timeout-is-error-without-probe", "hooks/lib/confirm-gate/plan-gate.js");
test("G5 a spent time budget is an error, not a probe", (t) => drive(t, "G5"));
caseEnd();
