"use strict";
// Tests: hooks/lib/presentation-state.js
// Tags: TL2, hooks, pre-tool-use, confirm-gate, user-verified, pr-link, approval, table-driven, scope:issue-specific
// #2935: the presentation state belongs to one member, one session and one version; the echo of any other
// one is refused.
// TL3 gap (what this test does NOT catch):
// - the real permissions.ask dialog opening in the terminal and in VS Code; a real forge answering gh pr view
// Closest-to-action mitigation: both PreToolUse hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const fs = require("node:fs");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

// as(s, member) -> the same session looked at as a plan member of it.
const as = (s, member) => Object.assign({}, s, { kind: "plan", member, rel: `${s.sid}-${member}.md`, file: `${s.plansDir}/${s.sid}-${member}.md` });
const OTHER = { intent: "outline", outline: "detail", detail: "intent", pr: "detail" };
caseBegin("T21-a-state-of-another-member-session-or-head-opens-nothing", "hooks/lib/presentation-state.js");
each("T21", X.ALL, "the state is another member's -> that member's echo is refused, the presented one's is not", async (m) => {
  const s = X.scene(m);
  const other = as(s, OTHER[m]);
  if (!fs.existsSync(other.file)) {
    fs.writeFileSync(other.file, X.body(other.member, s.sid, "other"));
    X.publish(other);
    X.settlePlanAudit(other);
    X.settlePlanAudit(s);
  }
  await J.present(s, "T21 setup", X.cliLine(s));
  J.denied(await X.echo(other), `T21 ${other.member} echo on the state of ${m}`);
  J.dialog(await X.echo(s), `T21 control: the ${m} echo itself`);
});
each("T21", X.ALL, "the state is another session's -> refused", async (m) => {
  const s = X.scene(m);
  const b = X.scene(m);
  await J.present(s, "T21 setup", X.cliLine(s));
  J.denied(await X.echo(b), "T21 another session");
});
test("T21 pr: the state is another HEAD's -> refused", async () => {
  const s = X.prScene();
  await J.present(s, "T21 setup", X.cliLine(s));
  X.change(s);
  J.denied(await X.echo(s), "T21 another head");
});
caseEnd();
