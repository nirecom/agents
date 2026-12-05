#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/state-io/state-lock.js, hooks/workflow-state/state-io/core.js, hooks/lib/temporary-migrations/state-dir-relocation/move.js
// Tags: TL2, workflow-state, state-lock, fencing, relocation, regression-3119, scope:issue-specific
// #3119 defect 1: the workflow-state lock carries a fencing token. A writer that stalled past
// STALE_MS and lost its lock to a successor is refused at writeStateLocked (its green is dropped,
// the successor's red stays) and its release leaves the successor's lock alone; the relocation
// commit refuses the same way. Parts: fix-3119-state-lock-fencing/.
// TL3 gap (what this test does NOT catch):
// - a real stall (debugger, suspended process) longer than STALE_MS; here the lock is aged with utimes;
// - a successor taking the lock in the instant between the token check and the rename.

const { after, test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");
const F = require("../lib/run-tests-outcome-fixture");

F.setup("f3119-fence");
const fencing = require("./fix-3119-state-lock-fencing/fencing");
const relocate = require("./fix-3119-state-lock-fencing/relocate");

const fails = () => F.totals.failed;
after(() => process.stdout.write(`Total: ${F.totals.passed} passed, ${F.totals.failed} failed\n`));

caseBegin("stalled-writer-green-is-discarded", "hooks/workflow-state/state-io/core.js");
test("stalled-writer-green-is-discarded", () => noNewFailures(fails, fencing.stalledWriterGreenIsDiscarded));
caseEnd();

caseBegin("release-checks-token", "hooks/workflow-state/state-io/state-lock.js");
test("release-checks-token", () => noNewFailures(fails, fencing.releaseChecksToken));
caseEnd();

caseBegin("assert-lock-owned-at-throws-when-lost", "hooks/workflow-state/state-io/state-lock.js");
test("assert-lock-owned-at-throws-when-lost", () => noNewFailures(fails, fencing.assertLockOwnedAtThrowsWhenLost));
caseEnd();

caseBegin("assert-lock-owned-skips-non-holder", "hooks/workflow-state/state-io/state-lock.js");
test("assert-lock-owned-skips-non-holder", () => noNewFailures(fails, fencing.assertLockOwnedSkipsNonHolder));
caseEnd();

caseBegin("payload-carries-token", "hooks/workflow-state/state-io/state-lock.js");
test("payload-carries-token", () => noNewFailures(fails, fencing.payloadCarriesToken));
caseEnd();

caseBegin("relocation-commit-without-steal", "hooks/lib/temporary-migrations/state-dir-relocation/move.js");
test("relocation-commit-without-steal", () => noNewFailures(fails, relocate.commitWithoutStealRelocates));
caseEnd();

caseBegin("relocation-commit-after-steal-fails", "hooks/lib/temporary-migrations/state-dir-relocation/move.js");
test("relocation-commit-after-steal-fails", () => noNewFailures(fails, relocate.commitAfterStealFails));
caseEnd();
