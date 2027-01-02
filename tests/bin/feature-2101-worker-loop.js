"use strict";
// tests/bin/feature-2101-worker-loop.js
// Tests: bin/measure-worker-loop, bin/lib/worker-loop/instances.js, bin/lib/worker-loop/reads.js, bin/lib/worker-loop/context-growth.js, bin/lib/worker-loop/pr-sessions.js, bin/lib/worker-loop/report.js
// Tags: TL2, worker-loop, transcript, token-usage, compaction, reread, pull-request, scope:issue-specific, issue-2101
// The measurement of the writer agents' loops, run as a CLI over fixture transcripts and a stub gh.
// TL3 gap (what this test does NOT catch):
// - a change of the transcript format or of the hook messages the block counts read
// - a real gh answer
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: cli-output.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const W = require("./feature-2101-worker-loop/world");
const I = require("./feature-2101-worker-loop/instance-cases");
const R = require("./feature-2101-worker-loop/read-cases");
const P = require("./feature-2101-worker-loop/pr-cases");

after(W.cleanup);

const { log, sub, session, world, run, measure, assertStopped, PERIOD, SINCE, UNTIL } = W;
function writer(at) {
  const [main, l] = [log({ at }), log({ at })];
  for (const x of [main, l]) x.call({ input: 10 });
  return session({ main, subs: [sub("test-writer", l)] });
}

caseBegin("bad-arguments", "bin/measure-worker-loop");
test("bad arguments exit 2 with a message and no output", () => {
  const base = world(writer());
  for (const args of [[], ["--since", SINCE], ["--until", UNTIL], ["--since", "yesterday", "--until", UNTIL], ["--since", "2026-02-30", "--until", UNTIL],
    ["--since", UNTIL, "--until", SINCE], [...PERIOD, "--bogus"], [...PERIOD, "stray"], [...PERIOD, "--agent"]]) {
    assertStopped(run(base, args), 2);
  }
});
caseEnd();

caseBegin("nothing-to-measure", "bin/measure-worker-loop");
test("no transcript, no instance in the period and a missing base exit 1", () => {
  const before = writer("2026-02-01T00:00:00.000Z");
  for (const base of [world(), world(before), path.join(W.TMP, "absent")]) assertStopped(run(base), 1);
});
test("a transcript that cannot be read exits 1 without a partial result", (t) => {
  const broken = writer();
  const base = world(writer(), broken);
  if (!W.lock(path.join(base, broken.project, `${broken.sid}.jsonl`))) return t.skip("the read permission cannot be taken away here");
  return assertStopped(run(base), 1);
});
caseEnd();

caseBegin("conditions-and-order", "bin/lib/worker-loop/report.js");
test("the conditions of the run come first: period, agents, weights and what was read", () => {
  const damaged = writer();
  damaged.subs[0].log.lines.push("{\"cut\": ", "not json");
  const base = world(damaged);
  const m = measure(base);
  const notes = m.notes.join("\n");
  assert.ok(m.stdout.startsWith("#"));
  for (const text of [SINCE, UNTIL, "test-writer", "code-writer"]) assert.ok(notes.includes(text), `${text} in\n${notes}`);
  for (const [name, value] of Object.entries(W.WEIGHTS)) assert.match(notes, new RegExp(`\\b${name}\\W{1,3}${value}\\b`));
  assert.match(notes, new RegExp(`\\bset\\w*\\W{1,3}v?${W.SET.version}\\b`));
  const fact = (key) => Number(new RegExp(`\\b${key}=(\\d+)`).exec(notes)[1]);
  assert.equal(fact("broken"), 2);
  assert.ok(fact("files") >= 2 && fact("records") >= 2, notes);
  assert.ok(m.notes.some((l) => /growth/.test(l)), "no note on the growth shares");
});
test("the tables are instances, then PRs, each with its aggregate first, then what was left out", () => {
  const l = log();
  l.call({ input: 10 });
  l.push({ type: "pr-link", uuid: undefined, prNumber: 5, prRepository: W.GH_REPO });
  W.setPrs([{ number: 5, mergedAt: W.MID }, { number: 6, mergedAt: W.MID }]);
  const { stdout } = measure(world(session({ main: l, subs: [sub("test-writer", writer().main)] })));
  const places = ["\tcalls_median", "\tctx_start", "\tmatch_rate", "\tmerged_at", "pr_without_transcript\t"].map((s) => stdout.indexOf(s));
  assert.ok(places.every((p) => p > 0), places.join(" "));
  places[1] = stdout.lastIndexOf("\tctx_start");
  assert.deepEqual(places, places.slice().sort((a, b) => a - b));
});
test("the run writes nothing beside the transcripts", () => {
  const base = world(writer());
  const list = () => fs.readdirSync(base, { recursive: true }).sort();
  const before = list();
  measure(base);
  assert.deepEqual(list(), before);
});
caseEnd();

caseBegin("instance-selection", "bin/lib/worker-loop/instances.js");
I.selection();
caseEnd();

caseBegin("instance-calls", "bin/lib/worker-loop/instances.js");
I.callCounts();
caseEnd();

caseBegin("instance-compactions", "bin/lib/worker-loop/instances.js");
I.compactions();
caseEnd();

caseBegin("instance-hook-blocks", "bin/lib/worker-loop/instances.js");
I.blocks();
caseEnd();

caseBegin("instance-models", "bin/lib/worker-loop/report.js");
I.models();
caseEnd();

caseBegin("instance-sums", "bin/lib/worker-loop/report.js");
I.sums();
caseEnd();

caseBegin("reads", "bin/lib/worker-loop/reads.js");
R.reads();
caseEnd();

caseBegin("rereads", "bin/lib/worker-loop/reads.js");
R.rereads();
caseEnd();

caseBegin("cats", "bin/lib/worker-loop/reads.js");
R.cats();
caseEnd();

caseBegin("context-growth", "bin/lib/worker-loop/context-growth.js");
R.growth();
caseEnd();

caseBegin("pr-matching", "bin/lib/worker-loop/pr-sessions.js");
P.matching();
caseEnd();

caseBegin("pr-consumption", "bin/lib/worker-loop/pr-sessions.js");
P.consumption();
caseEnd();

caseBegin("pr-aggregate", "bin/lib/worker-loop/report.js");
P.aggregate();
caseEnd();

caseBegin("pr-list-from-gh", "bin/lib/worker-loop/pr-sessions.js");
P.github();
caseEnd();
