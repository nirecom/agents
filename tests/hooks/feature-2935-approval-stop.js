"use strict";
// Tests: hooks/lib/plan-link-turn-check.js, hooks/lib/presentation-pending.js, hooks/stop-confirm-plan-guard.js, hooks/stop-confirm-plan-guard/ending.js
// Tags: TL2, hooks, stop-hook, confirm-gate, plan-link, pr-link, approval, table-driven, scope:issue-specific
// #2935: while a plan or a PR waits for approval, what the Stop hook does depends on one comparison only:
// the version the last message shows against the version that exists now. No record of an earlier
// presentation is needed, and a plan with a fault is sent back for a fix before any sentinel.
// TL3 gap (what this test does NOT catch):
// - a real claude turn continuing after the Stop block, and emitting the sentinel as its next message
// - the notice as VS Code and the terminal show it, and the approval dialog itself
// Closest-to-action mitigation: the registered hook runs as a process on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const NOTICE_TURN = "<task-notification>a background task finished</task-notification>";
const NO_LINE = "The background task finished; nothing else changed.";

caseBegin("T1-present-line-without-any-record-continues-with-sentinel", "hooks/stop-confirm-plan-guard.js");
each("T1", X.ALL, "the present line, with no record of a presentation -> the sentinel only", async (m) => {
  const s = X.scene(m);
  const r = await X.stop(s, X.line(s));
  J.continuesWithSentinel(s, r, "T1");
  assert.ok(!J.lineIn(s, J.reasonOf(r)), `T1: the continue must not ask for the line again; ${J.show(r)}`);
});
caseEnd();

caseBegin("T2-text-after-the-line-does-not-matter", "hooks/lib/plan-link-turn-check.js");
for (const [name, tail] of [["a notice", "A background task finished while this was shown."], ["a question", "Shall I go on with this?"]]) {
  each("T2", X.ALL, `the present line followed by ${name} -> the sentinel`, async (m) => {
    const s = X.scene(m);
    J.continuesWithSentinel(s, await X.stop(s, `Ready for approval.\n\n${X.line(s)}\n\n${tail}`), "T2");
  });
}
caseEnd();

caseBegin("T3-turn-without-the-line-continues-with-the-present-line", "hooks/lib/presentation-pending.js");
each("T3", X.ALL, "presented, then a background notice turn without the line -> the present line", async (m) => {
  const s = X.scene(m);
  await J.present(s, "T3 setup", X.cliLine(s));
  X.newTurn(s, NOTICE_TURN);
  J.continuesWithLine(s, await X.stop(s, NO_LINE), "T3");
});
each("T3", X.PLANS, "ready and never presented, a turn without the line -> the present line", async (m) => {
  const s = X.scene(m);
  J.continuesWithLine(s, await X.stop(s, NO_LINE), "T3");
});
caseEnd();

// resumed(member) -> a session that took over the scene of another one by the real inheritance; the plan
// stays in the file named after the first session, so the scene keeps its file and gets a new sid.
function resumed(member) {
  const first = X.planScene(member);
  const s = Object.assign({}, first, { sid: crypto.randomUUID() });
  s.transcript = `${X.PS.DIRS.tx}/project/${s.sid}.jsonl`;
  X.inScene(s, () => X.wf().applyInheritance(s.sid, new Date().toISOString(), first.sid));
  assert.strictEqual(X.stateOf(s).first_session_id, first.sid, "fixture: the session chain is not recorded");
  assert.ok(!fs.existsSync(`${s.plansDir}/${s.sid}-${member}.md`), "fixture: the resumed session must have no plan under its own name");
  X.newTurn(s, "resume");
  return s;
}
caseBegin("D1-resumed-session-presents-the-plan-of-the-first-session", "hooks/lib/presentation-pending.js");
each("D1", X.PLANS, "a resumed session shows the line of <first_session_id>'s plan -> the sentinel, then the dialog", async (m) => {
  const s = resumed(m);
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "D1");
  J.dialog(await X.echo(s), "D1");
});
caseEnd();

caseBegin("T24-oversized-or-wrong-language-plan-asks-once-for-a-fix", "hooks/stop-confirm-plan-guard/ending.js");
for (const [name, fault, bodyOf] of [
  ["over the HARD size", /plan-size: .* over HARD \d+/, (m, sid) => X.body(m, sid, "long") + Array.from({ length: 600 }, (_, i) => `- item ${i}`).join("\n") + "\n"],
  ["against PLAN_LANG", /plan-lang: .*\(PLAN_LANG=english,/, (m, sid) => X.body(m, sid, "lang") + "\n\u3053\u306e\u8a08\u753b\u306f\u65e5\u672c\u8a9e\u3060\u3051\u3067\u66f8\u304b\u308c\u305f\u672c\u6587\u3092\u6301\u3064\u3002\u627f\u8a8d\u306e\u524d\u306b\u76f4\u3059\u5fc5\u8981\u304c\u3042\u308b\u3002\n"],
]) {
  each("T24", X.PLANS, `the present line of a plan ${name} -> one request to fix it, then a notice`, async (m) => {
    const s = X.planScene(m, { body: bodyOf(m, "fixture") });
    const first = await X.stop(s, X.line(s));
    J.continues(first, "T24 first");
    assert.match(J.reasonOf(first), fault, `T24: the continue does not name what is wrong with the plan; ${J.show(first)}`);
    assert.ok(!J.sentinelIn(s, J.reasonOf(first)), `T24: a faulty plan must not go to the sentinel; ${J.show(first)}`);
    J.notice(await X.stop(s, X.line(s)), "T24 second");
  });
}
caseEnd();
