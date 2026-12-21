#!/usr/bin/env node
// tests/hooks/feature-2936-stop-budget-kill.js
// Tests: hooks/stop-confirm-plan-guard.js, hooks/stop-confirm-plan-guard/deadline.js, settings.json
// Tags: TL2, hooks, stop-guard, confirm-plan, hook-timeout, transcript-reader, scope:issue-specific
// TL3 gap: the host killing a real Stop hook at its 5 s timeout under parallel Stop-hook I/O load;
// here the budget is spent through STOP_CONFIRM_CONTINUE_T0_OFFSET_MS.
// #2936 S11: on a ~40 MB transcript the Stop guard reads a bounded tail and ends within its budget.
"use strict";

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const K = require("./feature-2936-stop-budget-kill/fixture");
const D = require("../../hooks/stop-confirm-plan-guard/deadline");
after(() => { X.finish(); restore(); });

const W0 = 256 * 1024;
let PREFIX = "";
before(() => { PREFIX = K.bigPrefix(X.PS.TMP, 40); });

// bounded(r, limit) -> the run read at most `limit` bytes of the transcript and never read it whole.
function bounded(r, limit) {
  const what = `${JSON.stringify(r.reads)} ${J.show(r)}`;
  assert.ok(r.reads, `the read-count preload reported: ${what}`);
  assert.equal(r.reads.fullReads, 0, `no whole-file read of the transcript: ${what}`);
  assert.ok(r.reads.bytes <= limit, `at most ${limit} bytes: ${what}`);
}

caseBegin("forty-mb-transcript-continues-within-budget", "hooks/stop-confirm-plan-guard.js");
test("the line shown after ~40 MB of history: the sentinel request within 3000 ms, a bounded read", async () => {
  const s = K.deepScene(PREFIX);
  assert.ok(fs.statSync(s.transcript).size > 39 * K.MB, "fixture: ~40 MB transcript");
  const r = await K.counted(s, X.line(s));
  J.continuesWithSentinel(s, r, "deep transcript");
  assert.ok(r.ms <= 3000, `ended in ${r.ms} ms`);
  assert.ok(r.reads && r.reads.bytes > 0, "fixture: the transcript is read");
  bounded(r, 4 * W0);
});
test("the last message not flushed yet, the tail a tool call: the same answer, the tail not re-read whole", async () => {
  const s = K.deepScene(PREFIX);
  const r = await K.counted(s, X.line(s), { flushed: false });
  J.continuesWithSentinel(s, r, "unflushed tail");
  bounded(r, 4 * W0);
});
caseEnd();

caseBegin("spent-budget-is-a-notice-without-a-long-read", "hooks/stop-confirm-plan-guard/deadline.js");
test("the whole budget spent: a notice, fast, after at most the first windows", async () => {
  const s = K.deepScene(PREFIX);
  const r = await K.counted(s, X.line(s), { offset: 100000 });
  J.notice(r, "spent budget");
  assert.ok(r.ms < 2500, `ended in ${r.ms} ms`);
  bounded(r, 2 * W0);
});
test("the judgment ends 2000 ms and the work 500 ms before the timeout; an offset moves both back", () => {
  const now = Date.now();
  const b = D.stopBudget({ env: {} });
  assert.equal(b.workUntil - b.judgeUntil, 1500);
  assert.ok(Number.isInteger(b.judgeUntil) && Number.isInteger(b.workUntil));
  assert.ok(b.workUntil <= now + D.STOP_HOOK_TIMEOUT_MS - 500, "node start-up counts against the budget");
  const moved = D.stopBudget({ env: { STOP_CONFIRM_CONTINUE_T0_OFFSET_MS: "4000" } });
  const back = b.workUntil - moved.workUntil;
  assert.ok(back >= 3990 && back <= 4010, `moved back by ${back} ms`);
});
test("the transcript read gets 500 ms, or what is left when that is less", () => {
  const now = Date.now();
  assert.equal(D.tailReadUntil(now - 1), now - 1);
  const until = D.tailReadUntil(now + 60000);
  assert.ok(until >= now + 500 && until <= Date.now() + 500, `${until - now} ms`);
});
caseEnd();

caseBegin("hook-timeout-matches-settings", "settings.json");
test("STOP_HOOK_TIMEOUT_MS is the guard's timeout in settings.json", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(X.ROOT, "settings.json"), "utf8"));
  const found = settings.hooks.Stop.flatMap((g) => g.hooks).filter((h) => h.command.includes('/hooks/stop-confirm-plan-guard.js"'));
  assert.deepEqual(found.map((h) => h.timeout * 1000), [D.STOP_HOOK_TIMEOUT_MS]);
});
caseEnd();
