"use strict";
// Tests: hooks/workflow-state/glossary-check/record.js, hooks/workflow-state/glossary-check/scope.js, hooks/workflow-state/state-io/events.js, hooks/workflow-gate/glossary-record-checker.js, bin/check-glossary-drift
// Tags: TL2, hooks, workflow-state, glossary, glossary-check, completion-boundary, fingerprint, commit-gate, scope:issue-specific
// #2529 T6-1 for the R-S steps (review_tests, review_security, review_docs): the in-process write
// boundary refuses a ->complete without a current, resolved glossary_check record. The R-A steps
// run in feat-2529-glossary-completion-boundary-ra-sanctioned.js (split for the test-time budget).
// Fixture: tests/lib/glossary-check-fixture.js; part: ./feat-2529-glossary-completion/boundary.js.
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
after(() => {
  restoreIsolation();
  F.finish();
});

// The part reports through F.check; an exception in it is one failure, not an abort.
function guarded(name, fn) {
  try {
    fn();
  } catch (e) {
    F.check(`${name} ran to the end`, false, (e && e.stack) || e);
  }
}

caseBegin("completion boundary refuses missing stale unresolved records and accepts current ones for the R-S steps", "hooks/workflow-state/glossary-check/record.js");
test("completion boundary refuses missing stale unresolved records and accepts current ones for the R-S steps", () =>
  noNewFailures(F.failureCount, () => guarded("boundary matrix", () => boundary.matrix(F.RS_STEPS))));
caseEnd();
