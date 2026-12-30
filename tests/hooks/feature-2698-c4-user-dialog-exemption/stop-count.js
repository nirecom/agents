"use strict";
// Private cases of tests/hooks/feature-2698-c4-user-dialog-exemption.js.
// #3382: C4 asks for each target once per turn, whichever hook blocked the previous Stop, and every block names
// the two exits.
const assert = require("node:assert");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../../lib/harness");
const V = require("../../lib/verbatim-display-fixture");

const { F } = V;
const STALLED_AT = () => new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();
const stall = (sid, ...steps) => F.append(sid, steps.map((s) => ({ ...F.st(s, "in_progress"), at: STALLED_AT() })));
const settle = (sid, step) => F.append(sid, [{ ...F.st(step, "complete", "mark-step"), at: V.now() }]);
// work(tag, opts) — a session whose turn ran a tool, so it is not a dialog turn.
function work(tag, opts) {
  const sid = V.newSession(tag, opts);
  V.call(sid, "ls");
  V.say(sid, "Done so far.");
  return sid;
}
const markOf = (reason, target) => V.marksIn(reason).filter((m) => m.endsWith(`:${target}]`)).length;
// blockedStop(sid, form) — a first Stop that blocks and whose reason the transcript then holds.
function blockedStop(sid, form) {
  const r = V.stop(sid, V.PREMATURE);
  assert.ok(r.block, `the first Stop blocks: ${r.out} ${r.err}`);
  V.feedback(sid, r.reason, form);
  V.say(sid, "Noted.");
  return r;
}
const assertPasses = (r, label) => assert.deepStrictEqual([r.rc, r.block], [0, false], `${label}: ${r.out} ${r.err}`);

caseBegin("c4-count-mechanism-per-step", "hooks/stop-premature-stop-guard.js");
test("a mechanism block marks each stalled step", () => {
  const sid = work("mechmarks", { from: "research" });
  stall(sid, "research", "outline");
  const r = V.stop(sid, V.PREMATURE);
  assert.match(r.reason, /\[C4 mechanism-failure\]/, "the mechanism lane");
  assert.deepStrictEqual(["research", "outline"].map((s) => markOf(r.reason, s)), [1, 1], `marks: ${r.reason}`);
});
for (const form of ["attachment", "meta"]) {
  test(`stalled steps falling from two to one in the turn do not block again (${form} feedback)`, () => {
    const sid = work("mechless", { from: "research" });
    stall(sid, "research", "outline");
    const first = blockedStop(sid, form);
    assert.strictEqual(V.marksIn(first.reason).length, 2, `both steps are marked:${first.reason}`);
    settle(sid, "outline");
    assertPasses(V.stop(sid, V.PREMATURE, { active: true }), "only the asked step is left");
  });
}
test("a step that stalls later in the turn is asked for alone", () => {
  const sid = work("mechmore", { from: "research" });
  stall(sid, "research", "outline");
  blockedStop(sid);
  settle(sid, "outline");
  stall(sid, "write_tests");
  const r = V.stop(sid, V.PREMATURE, { active: true });
  assert.ok(r.block, `the added step blocks: rc ${r.rc} ${r.out} ${r.err}`);
  assert.deepStrictEqual([V.marksIn(r.reason).length, markOf(r.reason, "write_tests")], [1, 1], `one mark: ${r.reason}`);
  assert.doesNotMatch(r.reason, /\bresearch\b/, "the asked step is not named again");
});
caseEnd();

caseBegin("c4-count-pending-step", "hooks/stop-premature-stop-guard.js");
test("an unfinished step is asked for once in the turn, and again in the next turn", () => {
  const sid = work("pending", { from: "research" });
  const first = blockedStop(sid);
  assert.match(first.reason, /\[C4 premature-stop\]/, "the unfinished-step lane");
  assert.strictEqual(V.marksIn(first.reason).length, 1, `one mark: ${first.reason}`);
  assertPasses(V.stop(sid, V.PREMATURE, { active: true }), "asked already");
  V.user(sid, "Continue.");
  V.call(sid, "ls");
  V.say(sid, "Done again.");
  const next = V.stop(sid, V.PREMATURE);
  assert.ok(next.block, `the next turn: ${next.out} ${next.err}`);
});
test("a block of another hook does not use up the ask", () => {
  const sid = work("otherhook", { from: "research" });
  V.feedback(sid, "Another hook blocked this Stop.");
  V.say(sid, "Noted.");
  const r = V.stop(sid, V.PREMATURE, { active: true });
  assert.ok(r.block, `asked for the first time: rc ${r.rc} ${r.out} ${r.err}`);
  assert.strictEqual(V.marksIn(r.reason).length, 1, `one mark: ${r.reason}`);
});
test("a mark of an earlier turn does not use up the ask of this turn", () => {
  const sid = work("oldmark", { from: "research" });
  blockedStop(sid);
  V.user(sid, "Continue.");
  V.call(sid, "ls");
  V.feedback(sid, "Another hook blocked this Stop.");
  V.say(sid, "Noted.");
  const r = V.stop(sid, V.PREMATURE, { active: true });
  assert.ok(r.block, `asked in this turn: rc ${r.rc} ${r.out} ${r.err}`);
});
test("without a readable transcript a Stop with stop_hook_active passes", () => {
  const sid = work("notranscript", { from: "research" });
  const input = { transcript_path: `${V.transcriptPath(sid)}.missing` };
  assert.ok(V.stop(sid, V.PREMATURE, { input }).block, "control: the first Stop blocks");
  assertPasses(V.stop(sid, V.PREMATURE, { active: true, input }), "the marks cannot be read");
});
caseEnd();

caseBegin("c4-block-names-two-exits", "hooks/stop-premature-stop-guard.js");
for (const [name, opts, prepare] of [
  ["mechanism-failure", { from: "research" }, (sid) => stall(sid, "research")],
  ["unfinished research", { from: "research" }],
  ["unfinished cleanup", { without: ["cleanup"] }],
  ["unfinished close", {}],
]) {
  test(`${name}: the block names the two exits`, () => {
    const sid = work("exits", opts);
    if (prepare) prepare(sid);
    const r = V.stop(sid, V.PREMATURE);
    assert.ok(r.block, `${name}: blocks: rc ${r.rc} ${r.out} ${r.err}`);
    V.assertTwoExits(r.reason, name);
  });
}
caseEnd();
