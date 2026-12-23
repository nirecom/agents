"use strict";
// Tests: hooks/lib/presentation-version.js
// Tags: TL2, hooks, stop-hook, confirm-gate, plan-link, pr-link, approval, table-driven, scope:issue-specific
// #2935: which line counts as showing the present version. A line that looks right but has another form, commit
// or member name never leads to the sentinel. A line of another place: feature-2935-approval-line-elsewhere.js.
// TL3 gap (what this test does NOT catch):
// - the line as a real claude turn writes it, and the link as VS Code and the terminal open it
// Closest-to-action mitigation: the registered hook runs as a process on real git repos.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const OTHER = { intent: "outline", outline: "detail", detail: "intent", pr: "detail" };
const SHARED = (m) => X.body(m, "shared", "the same words in two sessions");
// swap(text, from, to): a replacement that must hit, so a wrong line never turns out to be the right one.
function swap(text, from, to) {
  const out = text.replace(from, to);
  assert.notStrictEqual(out, text, `setup: ${from} is in the line ${text}`);
  return out;
}

// Each entry -> a line that is not the present line of scene s (a plan whose content SHARED is).
const WRONG_PLAN = {
  "the URL in inline code": (s) => swap(X.line(s), /(https:\S+)/, "`$1`"),
  "the old blob/main form": (s) => swap(X.line(s), /\/blob\/[0-9a-f]{40}\//, "/blob/main/"),
  "a commit nobody has": (s) => swap(X.line(s), /\/blob\/[0-9a-f]{40}\//, `/blob/${"f".repeat(40)}/`),
  "the right URL under another member's name": (s) => swap(X.line(s), `${s.member}:`, `${OTHER[s.member]}:`),
};
const WRONG_PR = {
  "the URL in inline code": (s) => swap(X.line(s), /(https:\S+)/, "`$1`"),
  "the right URL under another member's name": (s) => swap(X.line(s), "pr:", "detail:"),
};
caseBegin("T4-a-line-of-something-else-continues-with-the-present-line", "hooks/lib/presentation-version.js");
for (const [name, wrong] of Object.entries(WRONG_PLAN)) {
  each("T4", X.PLANS, `${name} -> the present line`, async (m) => {
    const s = X.planScene(m, { body: SHARED(m) });
    J.continuesWithLine(s, await X.stop(s, wrong(s)), `T4 ${name}`);
  });
}
for (const [name, wrong] of Object.entries(WRONG_PR)) {
  test(`T4 pr: ${name} -> the present line`, async () => {
    const s = X.prScene();
    // The present line of an earlier turn does not count for this one.
    await J.present(s, "T4 setup", X.cliLine(s));
    X.newTurn(s, "go on");
    J.continuesWithLine(s, await X.stop(s, wrong(s)), `T4 ${name}`);
  });
}
caseEnd();
