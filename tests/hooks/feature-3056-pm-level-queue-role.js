"use strict";
// Tests: hooks/lib/pm-instructions/queue-role.js, hooks/lib/pm-instructions/continuation.js, hooks/lib/pm-instructions/delivery.js, hooks/conv-lang-reinject.js, hooks/pm-session/promote.js, bin/workflow/lib/next-step/quiet-exits.js
// Tags: TL2, scope:issue-specific, issue-3056, pm-level, pm-session, continuation-sidecar, pm-duties-delivery, queue-role
// #3056 p3 R2: the PM duties continuation queue is matched against the session's role and level when it is drained.
// A session that left its PM role (/clear, --from, /pm-remove) gets nothing and its queue is dropped; a level change
// (promote loser, demote) re-queues the duties of the current level, keeping only the level notices that still match;
// untagged records and a throwing roleOf are handed out as before; the NEXT ACTION of a handed-over PM names its
// successor. TL3 gap: a real Claude Code host draining the queue across events after a real /clear is not exercised;
// the plan's real-machine check covers it.
// Split: ./feature-3056-pm-level-queue-role/{world,route-cases,take-cases,workflow-cases}.js; world.js isolates.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const Q = require("./feature-3056-pm-level-queue-role/world");
const RC = require("./feature-3056-pm-level-queue-role/route-cases");
const TC = require("./feature-3056-pm-level-queue-role/take-cases");
const WC = require("./feature-3056-pm-level-queue-role/workflow-cases");

caseBegin("pm-queue-role-module", "hooks/lib/pm-instructions/queue-role.js");
test("R2 queue-role.js exports take(sid)", () => {
  // A plain require: P.load gives a stand-in whose members throw only when called, so typeof alone would pass.
  assert.strictEqual(typeof require(path.join(Q.P.ROOT, Q.QR)).take, "function", "take is not exported");
});
caseEnd();

caseBegin("pm-queue-role-routes", "hooks/lib/pm-instructions/queue-role.js");
RC.routes();
caseEnd();

caseBegin("pm-queue-role-reinject-hook", "hooks/conv-lang-reinject.js");
RC.hook();
caseEnd();

caseBegin("pm-queue-role-workflow-once", "hooks/conv-lang-reinject.js");
WC.workflowOnce();
caseEnd();

caseBegin("pm-queue-role-level-notices", "hooks/pm-session/promote.js");
TC.levelNotices();
caseEnd();

caseBegin("pm-queue-role-fail-open", "hooks/lib/pm-instructions/continuation.js");
TC.failOpen();
caseEnd();

caseBegin("pm-queue-role-cost", "hooks/lib/pm-instructions/queue-role.js");
TC.cost();
caseEnd();

caseBegin("pm-queue-role-failed-branch", "hooks/lib/pm-instructions/delivery.js");
TC.failedBranch();
caseEnd();

caseBegin("pm-queue-role-next-action", "bin/workflow/lib/next-step/quiet-exits.js");
TC.nextAction();
caseEnd();
