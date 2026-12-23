"use strict";
// Tests: hooks/lib/presentation-state.js, hooks/lib/presentation-turn/echo-rejection.js, hooks/stop-confirm-plan-guard/ending.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, table-driven, scope:issue-specific
// #2935: the user refuses the approval dialog with a comment, the model answers and the turn ends: the approval is asked
// for again in the same turn, each time. Who refused: feature-2935-approval-rejection-cause.js; the end: -rejected-bounded.js.
// TL3 gap (what this test does NOT catch):
// - the real dialog being refused with a comment, and Claude Code writing its result to the transcript
// Closest-to-action mitigation: the tool results copy the shape of real transcripts; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const fs = require("node:fs");
const { test, after } = require("node:test");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
const { each } = J;
after(() => { X.finish(); restore(); });

caseBegin("B1-a-refusal-with-a-comment-continues-in-the-same-turn", "hooks/stop-confirm-plan-guard/ending.js");
each("B1", X.ALL, "refused, the present line again -> the echo, and the dialog opens again; refused again -> once more", async (m) => {
  const s = X.scene(m);
  await J.reachDialog(s, "B1 setup");
  for (const round of m === "outline" || m === "pr" ? ["second", "third"] : ["second"]) {
    B.reject(s);
    J.continuesWithSentinel(s, await X.stop(s, X.line(s)), `B1 before the ${round} dialog`);
    J.dialog(await X.echo(s), `B1 the ${round} dialog`);
  }
});
caseEnd();

// lateSecond(m) -> {s, late, stop}: the user rejected the first echo, the second one reached its dialog and was
// rejected too, but the transcript still ends before it; `late` is what is missing.
async function lateSecond(m) {
  const s = X.scene(m);
  await J.reachDialog(s, "B7 setup");
  B.reject(s);
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "B7 setup: the first rejection");
  const kept = fs.readFileSync(s.transcript, "utf8");
  J.dialog(await X.echo(s), "B7 setup: the second dialog");
  B.reject(s);
  const text = `${X.line(s)}\n\nThe failure cases are listed there.`;
  X.say(s, text);
  const late = fs.readFileSync(s.transcript, "utf8").slice(kept.length);
  fs.writeFileSync(s.transcript, kept);
  assert.strictEqual(s.active, true, "B7 setup: the Stop is a continued one");
  const stop = (env) => X.spawnHook("hooks/stop-confirm-plan-guard.js", X.stopInput(s, text), X.envOf(s, env), s.cwd);
  return { s, late, stop };
}
caseBegin("B7-an-older-rejection-does-not-answer-for-an-echo-not-written-yet", "hooks/stop-confirm-plan-guard/ending.js");
each("B7", ["outline", "pr"], "the second echo is not in the transcript yet -> a notice; it arrives with its rejection -> the echo again", async (m) => {
  const { s, late, stop } = await lateSecond(m);
  J.notice(await stop(), "B7 not written yet");
  fs.appendFileSync(s.transcript, late);
  J.continuesWithSentinel(s, await stop(), "B7 written");
});
// The reader's own first wait writes the entries, so their arrival during the wait depends on no timing of the test.
const ARRIVE = `const fs = require("node:fs");
const wait = Atomics.wait;
Atomics.wait = function (...args) {
  if (fs.existsSync(process.env.B7_LATE) && new Error().stack.includes("transcript-reader")) {
    fs.appendFileSync(process.env.B7_TRANSCRIPT, fs.readFileSync(process.env.B7_LATE));
    fs.rmSync(process.env.B7_LATE);
  }
  return wait.apply(Atomics, args);
};
`;
test("B7 outline: the entries arrive while the Stop waits for them -> the echo again", async () => {
  const { s, late, stop } = await lateSecond("outline");
  const file = `${X.PS.TMP}/b7-late.jsonl`;
  const preload = `${X.PS.TMP}/b7-arrive.js`.replace(/\\/g, "/");
  fs.writeFileSync(file, late);
  fs.writeFileSync(preload, ARRIVE);
  const options = `${X.envOf(s).NODE_OPTIONS || ""} --require "${preload}"`.trim();
  const r = await stop({ NODE_OPTIONS: options, B7_LATE: file, B7_TRANSCRIPT: s.transcript });
  assert.ok(!fs.existsSync(file), "B7: the Stop did not wait for the transcript");
  J.continuesWithSentinel(s, r, "B7 written during the wait");
});
caseEnd();
