"use strict";
// tests/hooks/fix-3229-web-merge-result.js
// Tests: hooks/stop-confirm-plan-guard/web-merge-result.js, hooks/stop-confirm-plan-guard.js, hooks/lib/web-merge-poller.js
// Tags: TL2, fix-3229, hooks, stop-hook, reproduction-evidence, web-merge, fail-safe, workflow-off, scope:issue-specific, pwsh-not-required
// #3229: a web merge opens no release dialog, so the reply that starts the wait has to carry the reproduction result.
// webMergeEnding({sid, text, deadline}) -> {kind: none | continue | notice}: it asks for the line once per result,
// and shows the result itself whenever it cannot ask, so the result is neither lost nor asked for without end.
// TL3 gap: a real claude turn that waits for a web merge, and the notice as the terminal renders it, are not observed.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const F = require("../lib/worktree-leftover-fixture");
const R = require("../lib/reproduction-record-fixture");
after(() => { X.finish(); restore(); });

const MODULE = "hooks/stop-confirm-plan-guard/web-merge-result.js";
const ending = (sid, text, deadline = Date.now() + 3000) => F.need(MODULE, "webMergeEnding")({ sid, text, deadline });
const stateFile = (sid, name) => path.join(X.wf().getSessionStateDir(sid), name);
const progress = (sid) => stateFile(sid, `${sid}.web-merge-result.json`);
const pidFile = (sid) => stateFile(sid, `web-merge-poller-${sid}.pid`);
const NO_LINE = "The PR waits for your merge on the web.";
const LINE = `reproduction: exit 0 (HEAD ${R.HEAD.slice(0, 7)}) — fixed`;
const LATER = LINE.replace("fixed", "fixed again");
// poller(sid, minutesOld, content): the pid file of a web merge poller.
function poller(sid, minutesOld = 0, content = "4242\n") {
  fs.writeFileSync(pidFile(sid), content);
  const at = new Date(Date.now() - minutesOld * 60000);
  fs.utimesSync(pidFile(sid), at, at);
}
let n = 0;
// waiting(o): a bug-fix session whose poller waits and whose last run printed "fixed".
function waiting(o) {
  const sid = R.newSession(`s3229wm-${++n}`, Object.assign({ cwd: X.PS.DIRS.work }, o));
  R.record(sid, { stdout: "fixed\n" });
  poller(sid);
  return sid;
}
const suspend = (sid) => fs.writeFileSync(stateFile(sid, `${sid}.workflow-off`), "");
const kind = (sid, text, deadline) => ending(sid, text, deadline).kind;
// carries(r, want, line, label): that ending, with the result line inside what it says.
function carries(r, want, line, label) {
  assert.equal(r.kind, want, `${label}: ${JSON.stringify(r)}`);
  assert.ok(JSON.stringify(r).includes(line), `${label}: the result line is handed over: ${JSON.stringify(r)}`);
}

caseBegin("the-line-in-the-reply-settles-it", "hooks/stop-confirm-plan-guard/web-merge-result.js");
test("the line on a line of its own, however it is set off -> none, and the result stays settled", () => {
  for (const [label, text] of [["bare", `pr: https://x\n${LINE}\n`], ["spaces", `a\n   ${LINE}  \nb`], ["bullet", `- ${LINE}`],
    ["code span", `a\n\`${LINE}\``], ["CRLF", `a\r\n${LINE}\r\nb`], ["after a fence", `\`\`\`\ncode\n\`\`\`\n${LINE}`]]) {
    const s = waiting();
    assert.equal(kind(s, text), "none", label);
    assert.equal(kind(s, NO_LINE), "none", `${label}: a later reply is not asked for it again`);
  }
});
test("a line only inside a fence, changed, or inside a sentence is not the line -> continue", () => {
  for (const [label, text] of [["fence", `\`\`\`text\n${LINE}\n\`\`\``], ["another result", LINE.replace("exit 0", "exit 1")],
    ["cut", LINE.slice(0, -2)], ["in a sentence", `The result is ${LINE}, as you see.`]]) {
    carries(ending(waiting(), text), "continue", LINE, label);
  }
});
caseEnd();

caseBegin("asked-once-then-shown-then-silent", "hooks/stop-confirm-plan-guard/web-merge-result.js");
test("no line: continue, then notice, then none; a new run asks once more", () => {
  const s = waiting();
  carries(ending(s, NO_LINE), "continue", LINE, "1st");
  carries(ending(s, NO_LINE), "notice", LINE, "2nd");
  assert.equal(kind(s, NO_LINE), "none", "3rd");
  assert.equal(kind(s, NO_LINE), "none", "4th");
  R.record(s, { stdout: "fixed again\n" });
  carries(ending(s, NO_LINE), "continue", LATER, "new run, 1st");
  assert.equal(kind(s, `${LATER}\n`), "none", "answered");
  assert.equal(kind(s, NO_LINE), "none", "settled");
});
test("a reply without any text still gets the result", () => {
  for (const text of [undefined, null, ""]) assert.notEqual(kind(waiting(), text), "none", String(text));
});
caseEnd();

caseBegin("a-session-with-nothing-to-show-is-left-alone", "hooks/stop-confirm-plan-guard/web-merge-result.js");
test("no poller, a poller file that is empty or 12 minutes old, not a bug fix, an unreadable result -> none", () => {
  const rows = [["no poller", (s) => fs.rmSync(pidFile(s))], ["empty pid file", (s) => poller(s, 0, "")], ["old pid file", (s) => poller(s, 12)],
    ["changed record", (s) => fs.appendFileSync(R.recordFile(s), "edited\n")]];
  for (const [label, spoil] of rows) {
    const s = waiting();
    spoil(s);
    assert.equal(kind(s, NO_LINE), "none", label);
    assert.ok(!fs.existsSync(progress(s)), `${label}: nothing is recorded as asked`);
  }
  assert.equal(kind(waiting({ branch: "feature/plain", signal: "not-bugfix" }), NO_LINE), "none", "not-required");
  const s = waiting();
  poller(s, 9);
  assert.equal(kind(s, NO_LINE), "continue", "control: 9 minutes old still waits");
});
caseEnd();

caseBegin("the-result-is-shown-when-it-cannot-be-asked-for", "hooks/stop-confirm-plan-guard/web-merge-result.js");
test("suspended, out of time, or a progress file that cannot be written -> notice with the line", () => {
  const off = waiting();
  suspend(off);
  carries(ending(off, NO_LINE), "notice", LINE, "suspended");
  carries(ending(waiting(), NO_LINE, Date.now() - 1), "notice", LINE, "out of time");
  const blocked = waiting();
  fs.mkdirSync(path.join(progress(blocked), "in-the-way"), { recursive: true });
  for (const turn of ["1st", "2nd"]) carries(ending(blocked, NO_LINE), "notice", LINE, `unwritable, ${turn}`);
});
test("a broken progress file never throws and never makes it ask again and again", () => {
  for (const text of ["{ broken", "", "null", "[]", "7", "{\"key\":5,\"stage\":\"x\"}"]) {
    const s = waiting();
    fs.writeFileSync(progress(s), text);
    const kinds = [1, 2, 3, 4].map(() => kind(s, NO_LINE));
    assert.notEqual(kinds[0], "none", `${text}: the result is not lost: ${kinds}`);
    assert.ok(kinds.filter((k) => k === "continue").length <= 1, `${text}: ${kinds}`);
    assert.equal(kinds[3], "none", `${text}: settled: ${kinds}`);
  }
});
caseEnd();

// --- the Stop hook as a process ---
// bugfix(s): the scene becomes a bug fix with a finished run and a waiting poller.
const bugfix = (s) => X.inScene(s, () => {
  X.annotate(s, "branching_complete", "bugfix_signal", "bugfix");
  if (!R.seqOf(s.sid)) X.io().appendEvents(s.sid, [{ kind: "step_status", step: "write_code", status: "complete", provenance: "observed", origin: "session-inherit" }], { origin: "session-inherit" });
  R.record(s.sid, { stdout: "fixed\n" });
  poller(s.sid);
});

caseBegin("the-stop-hook-blocks-once-then-notices", "hooks/stop-confirm-plan-guard.js");
test("web merge: the 1st Stop without the line blocks, the 2nd shows a systemMessage, the 3rd is silent", async () => {
  const s = X.prScene({ profile: { autoMergePr: "off" }, conf: { AUTO_MERGE_PR: "off" } });
  const quiet = await X.stop(s, NO_LINE);
  assert.ok(quiet.code === 0 && !quiet.json, `control: nothing to say without a bug fix: ${quiet.out} ${quiet.err}`);
  bugfix(s);
  const first = await X.stop(s, NO_LINE);
  assert.equal(first.code, 2, `${first.out} ${first.err}`);
  assert.equal(first.json.decision, "block", first.out);
  assert.ok(first.json.reason.includes(LINE), first.out);
  const second = await X.stop(s, NO_LINE);
  assert.equal(second.code, 0, `${second.out} ${second.err}`);
  assert.ok(second.json && !second.json.decision && second.json.systemMessage.includes(LINE), second.out);
  const third = await X.stop(s, NO_LINE);
  assert.ok(third.code === 0 && !third.json, `${third.out} ${third.err}`);
});
caseEnd();

caseBegin("an-approval-that-waits-goes-first", "hooks/stop-confirm-plan-guard.js");
test("a plan waiting for its dialog: the Stop asks for the plan, and the result is still owed afterwards", async () => {
  const s = X.planScene("detail");
  bugfix(s);
  const r = await X.stop(s, "The detail plan is ready.");
  assert.equal(r.code, 2, `${r.out} ${r.err}`);
  assert.ok(!r.json.reason.includes("reproduction:"), `the plan is asked for, not the result: ${r.out}`);
  assert.ok(!fs.existsSync(progress(s.sid)), "the result is not marked as asked for");
  X.inScene(s, () => carries(ending(s.sid, NO_LINE), "continue", LINE, "once the approval is out of the way"));
});
caseEnd();
