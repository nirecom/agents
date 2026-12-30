"use strict";
// Tests: hooks/workflow-state/glossary-check/record.js, hooks/workflow-state/glossary-check/scope.js, hooks/workflow-state/state-io/events.js, hooks/workflow-state/effective-state.js, hooks/workflow-gate/glossary-record-checker.js, bin/check-glossary-drift
// Tags: TL2, hooks, workflow-state, glossary, glossary-check, completion-boundary, fingerprint, commit-gate, scope:issue-specific
// #2529 T6-1 (R-A steps), T6-2, T6-3: the write boundary refuses a ->complete without a current,
// resolved record; sanctioned completions and recorded completes are not re-judged; the early-gate
// snapshot self-repairs only with a valid record. Split for the test-time budget: T6-1 for the R-S
// steps runs in feat-2529-glossary-completion-boundary-rs.js, and real routes, T6-4 and T6-7 in
// feat-2529-glossary-completion-routes-binding.js.
// Fixture: tests/lib/glossary-check-fixture.js; parts: ./feat-2529-glossary-completion/.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const { noNewFailures } = require("../lib/case-verdict");

const restoreIsolation = isolate();
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "g2529-transcripts-"));
delete process.env.CLAUDE_PROJECT_DIR;
process.chdir(os.tmpdir());

const F = require("../lib/glossary-check-fixture");
const boundary = require("./feat-2529-glossary-completion/boundary");
const sanctioned = require("./feat-2529-glossary-completion/sanctioned");
after(() => {
  restoreIsolation();
  F.finish();
});

// Every part reports through F.check; an exception in one part is one failure, not an abort.
function guarded(name, fn) {
  try {
    fn();
  } catch (e) {
    F.check(`${name} ran to the end`, false, (e && e.stack) || e);
  }
}

caseBegin("completion boundary refuses missing stale unresolved records and accepts current ones for the R-A steps", "hooks/workflow-state/glossary-check/record.js");
test("completion boundary refuses missing stale unresolved records and accepts current ones for the R-A steps", () =>
  noNewFailures(F.failureCount, () => guarded("boundary matrix", () => boundary.matrix(F.RA_STEPS))));
caseEnd();

caseBegin("session-inherit and RESET_FROM completions are not judged by the glossary boundary", "hooks/workflow-state/glossary-check/record.js");
test("session-inherit and RESET_FROM completions are not judged by the glossary boundary", () =>
  noNewFailures(F.failureCount, () => guarded("sanctioned tokens", sanctioned.sanctioned)));
caseEnd();

caseBegin("a step already recorded complete is not reverted for a missing glossary record", "hooks/workflow-state/effective-state.js");
test("a step already recorded complete is not reverted for a missing glossary record", () =>
  noNewFailures(F.failureCount, () => guarded("recorded complete", sanctioned.alreadyComplete)));
caseEnd();

caseBegin("early-gate snapshot resolves an approved clarify_intent only with a valid glossary record", "hooks/workflow-state/effective-state.js");
test("early-gate snapshot resolves an approved clarify_intent only with a valid glossary record", () =>
  noNewFailures(F.failureCount, () => guarded("self-repair", sanctioned.selfRepair)));
caseEnd();
