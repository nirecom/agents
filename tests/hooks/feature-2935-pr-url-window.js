"use strict";
// Tests: hooks/lib/confirm-continuation.js, hooks/workflow-gate/user-verified-pm-review.js, settings.json
// Tags: TL2, hooks, pre-tool-use, confirm-gate, user-verified, pr-link, pm-review, approval, table-driven, scope:issue-specific
// #2935: before the approval only bin/pr-link shows the PR URL: a refused echo sends to that command, an
// unanswered forge names the PR by its number, and no hook writes the URL when the PR is created.
// TL3 gap (what this test does NOT catch):
// - a real claude turn writing the URL on its own; the PR creation of a real session
// Closest-to-action mitigation: the registered PreToolUse hook and bin/pr-link run as processes on real git repos.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
after(() => { X.finish(); restore(); });

// Every way an echo is refused because the release was not presented at this version.
const REFUSED = {
  "never presented": async () => X.prScene(),
  "a new commit after the presentation": async () => { const s = X.prScene(); await J.present(s, "setup", X.line(s)); X.change(s); return s; },
  "the dialog was already reached": async () => {
    const s = X.prScene();
    await J.present(s, "setup", X.line(s));
    J.dialog(await X.echo(s), "setup");
    return s;
  },
};
caseBegin("H1-a-refused-echo-sends-to-the-command", "hooks/lib/confirm-continuation.js");
for (const [name, make] of Object.entries(REFUSED)) {
  test(`H1 ${name} -> the refusal shows no PR line and no URL; it leaves them to bin/pr-link`, async () => {
    const s = await make();
    const e = await X.echo(s);
    assert.ok(J.denies(e.checkpoint), `H1: expected a refusal; ${J.showEcho(e)}`);
    const why = J.reasonOf(e.checkpoint);
    // After the dialog the next step is the Stop hook's, so there the command itself is not asked for.
    if (name !== "the dialog was already reached") assert.match(why, /bin\/pr-link/, `H1: the refusal does not name bin/pr-link: ${why}`);
    B.noUrl(e.checkpoint.out, "H1");
    assert.doesNotMatch(why, /^pr: /m, "H1: no pr: line");
  });
}
caseEnd();

caseBegin("H2-an-unanswered-forge-names-the-pr-by-number", "hooks/workflow-gate/user-verified-pm-review.js");
test("H2 the forge does not answer -> the question names the requested PR number, never its URL", () => {
  const P = require("./feature-3144-pm-review-writer/fixture").make(X.PS.TMP);
  const why = X.hook("workflow-gate/user-verified-pm-review").verdictOf([P.reqRow(1, "pm-session", X.F.PR_NUMBER, "a".repeat(40))], "a".repeat(40), null);
  assert.match(String(why), new RegExp(`#${X.F.PR_NUMBER}\\b`), "H2: the PR number");
  B.noUrl(why, "H2");
  assert.doesNotMatch(why, /show the user the PR URL/i, `H2: the reason still asks to show the PR URL: ${why}`);
});
test("H2 the forge does not answer the PM review check -> bin/pr-link gives the reason with the PR number and no URL", () => {
  const s = B.pmScene({ env: { PM3144_PR_STUB: JSON.stringify({ state: "UNKNOWN", number: "" }) } });
  s.ask(1);
  const r = B.prLink(s);
  B.holdsLine(r, "H2 bin/pr-link");
  assert.match(r.out, new RegExp(`#${X.F.PR_NUMBER}\\b`), "H2 bin/pr-link: the PR number");
});
caseEnd();

caseBegin("H3-no-hook-shows-the-url-at-pr-creation", "settings.json");
test("H3 settings.json registers no hook that shows the URL when the PR is created, and the hook is gone", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(X.ROOT, "settings.json"), "utf8"));
  const commands = Object.values(settings.hooks).flat().flatMap((g) => g.hooks.map((h) => String(h.command)));
  assert.ok(commands.some((c) => c.includes("confirm-checkpoint.js")), "H3 setup: the hook commands are read");
  assert.deepStrictEqual(commands.filter((c) => c.includes("pr-created-link")), []);
  assert.ok(!fs.existsSync(path.join(X.ROOT, "hooks/pr-created-link.js")), "H3: hooks/pr-created-link.js still exists");
});
caseEnd();
