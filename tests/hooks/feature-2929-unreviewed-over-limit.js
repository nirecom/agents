#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/state-io/review-tests.js, bin/select-review-scope.js
// Tags: TL2, scope:issue-specific, issue-2929, over-limit, review-tests-recovery, unreviewed-marker
// #2929 Step 10 / 11: the assemble's exit 21 leaves an unreviewed marker over-limit:<delta|full>; the ACCEPTED
// sentinel restores review_tests with the source unreviewed-over-limit:<scope>. A legacy scope-full:<reason>
// marker still recovers. RT-2 (select-review-scope) writes no unreviewed marker any more.
// Moved out of feature-2478 (that file is over the test-time HARD budget).
// TL3 gap: the user's approval in the permissions.ask dialog; the sentinel runs through workflow-mark.js here.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const R = require("../lib/review-tests-recovery-fixture").make();
after(() => { R.cleanup(); restore(); });
const { UNREVIEWED, repo, seed, fp, ctl, marker, send, sidOf, selectScope, recordManifest, assertRecovered, PLANS } = R;

caseBegin("over-limit-marker-accepted", "hooks/workflow-state/state-io/review-tests.js");
test("UA-a: an over-limit:<scope> marker recovers with source unreviewed-over-limit:<scope>; the marker is removed", () => {
  for (const scope of ["delta", "full"]) {
    const d = repo();
    const sid = sidOf(`ol${scope}`);
    seed(sid);
    marker(sid, "unreviewed", `over-limit:${scope}`, fp(d, sid));
    const out = send(sid, d);
    assertRecovered(sid, out, `unreviewed-over-limit:${scope}`, scope);
    assert.strictEqual(fs.existsSync(ctl(sid, UNREVIEWED)), false, `${scope}: accepting removes the marker`);
  }
});
caseEnd();

caseBegin("legacy-scope-full-marker-accepted", "hooks/workflow-state/state-io/review-tests.js");
test("UA-b: a legacy scope-full:<reason> marker left by an older RT-2 still recovers", () => {
  for (const reason of ["no-record", "detail-changed", "explicit-rereview"]) {
    const d = repo();
    const sid = sidOf(`lg${reason.length}`);
    seed(sid);
    marker(sid, "unreviewed", `scope-full:${reason}`, fp(d, sid));
    assertRecovered(sid, send(sid, d), `unreviewed-scope-full:${reason}`, reason);
  }
});
caseEnd();

caseBegin("select-writes-no-unreviewed-marker", "bin/select-review-scope.js");
test("UA-b2: RT-2 writes no unreviewed marker; a detail-only change reads SCOPE=unchanged", () => {
  const d = repo();
  const sid = sidOf("nm");
  seed(sid);
  const noRecord = selectScope(sid, d);
  assert.ok(/SCOPE=full/.test(noRecord), `premise: no record selects full (${noRecord})`);
  assert.strictEqual(fs.existsSync(ctl(sid, UNREVIEWED)), false, "no-record: no unreviewed marker");
  recordManifest(sid, d);
  fs.writeFileSync(path.join(PLANS, `${sid}-detail.md`), "# detail\nstep 1 revised\n");
  const out = selectScope(sid, d);
  assert.ok(/SCOPE=unchanged/.test(out), `detail-only change: SCOPE=unchanged (${out})`);
  assert.strictEqual(fs.existsSync(ctl(sid, UNREVIEWED)), false, "detail change: no unreviewed marker");
});
caseEnd();
