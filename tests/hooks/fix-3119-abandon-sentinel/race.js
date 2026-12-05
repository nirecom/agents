"use strict";
// Tests: hooks/workflow-mark/dispatch-abandon-handler.js
// Tags: TL2, hooks, run-tests, sentinel, workflow-mark, dispatch-outcome, race, fail-closed, scope:issue-specific
// The worker takes no state lock, so a red outcome can be published while the handler is settling.
// The approval must not consume it: the next call ingests it and run_tests stays pending.

const fs = require("fs");
const F = require("../../lib/run-tests-outcome-fixture");
const D = require("../feature-2688-run-parts/drive");
const X = require("../fix-3119-dispatch-abandon/kit");
const H = require("./handler");
const { check, eq } = F;
const { A } = D;

// publishDuring(match, publish, fn) — publish() runs once, right before the first write that match() picks.
function publishDuring(match, publish, fn) {
  const real = fs.writeFileSync;
  let published = 0;
  fs.writeFileSync = (p, data, ...rest) => {
    if (published === 0 && match(String(p), data)) { published += 1; publish(); }
    return real.call(fs, p, data, ...rest);
  };
  try { fn(); } finally { fs.writeFileSync = real; }
  return published;
}

function redPublishedDuring(label, tag, match) {
  const { sid, cwd, stems } = H.setup(tag, [{ absent: true }]);
  const publish = () => X.K.land(sid, { seq: 1, cwd, testArgs: [A], contract: { fail: 1 }, failing: [A] });
  check(`${label}: the approval is accepted and the red lands inside it`, () => {
    const r = {};
    const n = publishDuring(match, publish, () => { r.unapplied = H.handle(sid, H.sentinel(stems)).unapplied; });
    eq([n, r.unapplied, X.abandoned(sid, stems[0])], [1, "", true], "[published, unapplied, abandoned]");
  });
  check(`${label}: the red outcome is not consumed by the approval`, () => eq(F.isIngested(sid, stems[0]), false, "ingested"));
  X.K.poke(sid);
  check(`${label}: the next call ingests it`, () => eq(F.isIngested(sid, stems[0]), true, "ingested"));
  check(`${label}: run_tests is pending with the failure`, () => {
    eq(F.runTests(sid).status, "pending", "status");
    const f = D.failing(sid);
    return Array.isArray(f) && f.includes(A) ? null : `failing_tests=${F.show(f)}`;
  });
}

// After the file re-check, before the handler reads the outcome (at the acceptance record write).
function redAfterRecheckIsIngested() {
  redPublishedDuring("red after the re-check", "3119-r-recheck", (_p, data) => String(data).includes("dispatch_abandon_accepts"));
}

// After the handler's read found no outcome, before .abandoned is written.
function redAfterReadIsIngested() {
  redPublishedDuring("red after the read", "3119-r-read", (p) => p.endsWith(".abandoned"));
}

module.exports = { redAfterRecheckIsIngested, redAfterReadIsIngested };
