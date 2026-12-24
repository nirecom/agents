"use strict";
// Tests: hooks/lib/presentation-version.js
// Tags: TL2, hooks, stop-hook, confirm-gate, plan-link, pr-link, approval, table-driven, scope:issue-specific
// #2935: a line of the present content that lives elsewhere (another repository, host or session) never leads to
// the sentinel. A line of the right place in a wrong form: feature-2935-approval-line.js.
// TL3 gap (what this test does NOT catch):
// - the line as a real claude turn writes it, and the link as VS Code and the terminal open it
// Closest-to-action mitigation: the registered hook runs as a process on real git repos.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const SHARED = (m) => X.body(m, "shared", "the same words in two sessions");
const REPO = "https://github.com/other-owner/other-repo";
// swap(text, from, to): a replacement that must hit, so a wrong line never turns out to be the right one.
function swap(text, from, to) {
  const out = text.replace(from, to);
  assert.notStrictEqual(out, text, `setup: ${from} is in the line ${text}`);
  return out;
}

// Each entry -> a line that is not the present line of scene s (a plan whose content SHARED is).
const WRONG_PLAN = {
  "the same commit and file in another repository": (s) => swap(X.line(s), X.PS.GH_WEB, REPO),
  "the same repository name on another host": (s) => swap(X.line(s), "https://github.com/", "https://github.example.com/"),
  "another session's plan with the same content": (s) => X.line(X.planScene(s.member, { body: SHARED(s.member) })),
};
const WRONG_PR = {
  "the same number and head in another repository": (s) => swap(X.line(s), /https:\/\/github\.com\/[^/]+\/[^/]+/, REPO),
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
each("T4", X.PLANS, "the local path of another session's plan with the same content -> the present line", async (m) => {
  const s = X.planScene(m, { unprovisioned: true, body: SHARED(m) });
  const file = path.join(s.plansDir, `${crypto.randomUUID()}-${m}.md`);
  fs.writeFileSync(file, SHARED(m));
  J.continuesWithLine(s, await X.stop(s, X.line(s, { file, reason: "not-provisioned" })), "T4 another local path");
});
caseEnd();
