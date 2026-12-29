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
const { spawnSync } = require("node:child_process");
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

// #3373 Step 4: one sentinel accepts the concerns and the Dropped files no rerun can send, whatever ended the review.
const records = require("../../bin/lib/review-baseline/records");
const FORMAT = "test-review";
const BIG = "tests/big.sh";
// started(tag, dropped) — a session with a pending Dropped record and the evidence `mark` leaves.
function started(tag, mark, dropped) {
  const d = repo();
  const sid = sidOf(tag);
  seed(sid);
  mark(sid, fp(d, sid));
  records.writeDropped(sid, FORMAT, { paths: [BIG], round: 1, scope: "full", ...dropped });
  return { d, sid };
}
const ENDINGS = {
  "unreviewed-over-limit:full": (sid, print) => marker(sid, "unreviewed", "over-limit:full", print),
  "terminal-2": (sid, print) => marker(sid, "terminal", "2", print),
  "terminal-6": (sid, print) => marker(sid, "terminal", "6", print),
  "unreviewed-terminal-3": (sid, print) => marker(sid, "terminal", "3", print),
  "fallback-3": (sid, print) => R.fallbackRaw(sid, "APPROVED", marker(sid, "terminal", "3", print)),
  "continuing-1": (sid, print) => marker(sid, "continuing", "1", print),
};

caseBegin("one-accept-takes-the-unsendable-dropped-files-too", "hooks/workflow-state/state-io/review-tests.js");
for (const [source, mark] of Object.entries(ENDINGS)) {
  test(`UA-c: ${source}: the accept restores the step and accepts the Dropped record`, () => {
    const { d, sid } = started("dr", mark, { over_limit: true });
    assertRecovered(sid, send(sid, d), source, source);
    assert.strictEqual(records.readDropped(sid, FORMAT).state, "accepted");
  });
}
caseEnd();

const GATE_CLI = path.join(R.ROOT, "tests/bin/feature-2929-loop-gaps/gate-cli.js");
const gate = (sid, d) => spawnSync(process.execPath, [GATE_CLI, "gate", sid, "review_tests", d], { encoding: "utf8" }).stdout.trim();
const CONCERNS = [
  "C1|HIGH|open|1|3|0a1b2c3d|a1a1a1a1|review-plan-codex|review-plan-codex|-|tests/a.sh never fails",
  "C2|LOW|resolved|1|3|0a1b2c3e|a1a1a1a2|review-plan-codex|review-plan-codex|-|tests/a.sh has an unclear name",
].join("\n") + "\n";
caseBegin("one-accept-takes-an-open-concern-and-the-unsendable-file", "hooks/workflow-state/state-io/review-tests.js");
test("UA-f: control: with only the concern open, one sentinel opens the commit gate", () => {
  const d = repo();
  const sid = sidOf("co");
  seed(sid);
  R.put(sid, `${FORMAT}-concern-ledger.txt`, CONCERNS);
  ENDINGS["terminal-2"](sid, fp(d, sid));
  assert.strictEqual(gate(sid, d), "blocked");
  assertRecovered(sid, send(sid, d), "terminal-2", "control");
  assert.strictEqual(gate(sid, d), "open");
});
for (const ending of ["terminal-2", "terminal-6", "continuing-1"]) {
  test(`UA-f: ${ending}: with a concern open and a file unsendable, one sentinel opens the commit gate`, () => {
    const { d, sid } = started("cd", (s, print) => {
      R.put(s, `${FORMAT}-concern-ledger.txt`, CONCERNS);
      ENDINGS[ending](s, print);
    }, { over_limit: true });
    assert.strictEqual(gate(sid, d), "blocked", "premise: the gate is closed before the accept");
    assertRecovered(sid, send(sid, d), ending, ending);
    assert.ok(R.reviewTests(sid).warnings_accepted_reason, "the reason given for the open concern is recorded");
    assert.strictEqual(records.readDropped(sid, FORMAT).state, "accepted");
    assert.strictEqual(gate(sid, d), "open", "nothing is left for a second accept");
  });
}
caseEnd();

caseBegin("a-file-a-rerun-can-send-is-not-accepted","hooks/workflow-state/state-io/review-tests.js");
test("UA-d: a Dropped file that can still be sent stays pending after the accept", () => {
  const { d, sid } = started("ds", ENDINGS["continuing-1"], {});
  send(sid, d);
  assert.strictEqual(records.readDropped(sid, FORMAT).state, "pending");
});
caseEnd();

caseBegin("a-refused-accept-leaves-the-dropped-record", "hooks/workflow-state/state-io/review-tests.js");
test("UA-e: evidence of another review scope, or none, changes neither the step nor the Dropped record", () => {
  for (const mark of [(sid) => marker(sid, "continuing", "1", "0".repeat(64)), () => {}]) {
    const { d, sid } = started("rf", mark, { over_limit: true });
    const before = records.readDropped(sid, FORMAT);
    const out = send(sid, d);
    assert.strictEqual(R.status(sid), "in_progress", out);
    assert.deepStrictEqual(records.readDropped(sid, FORMAT), before);
  }
});
caseEnd();
