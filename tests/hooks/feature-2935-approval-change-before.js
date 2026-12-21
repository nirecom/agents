"use strict";
// Tests: hooks/confirm-checkpoint.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, table-driven, scope:issue-specific
// #2935: when the PR head and the local branch come apart after the line was shown, the echo does not reach the
// dialog. A change after the approval: feature-2935-approval-change.js.
// TL3 gap (what this test does NOT catch):
// - a real forge answering gh pr view
// - a real claude turn doing the presentation it is told to do, and the dialog itself
// Closest-to-action mitigation: every hook runs as a process on real git repos, the pushes are real git pushes.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
after(() => { X.finish(); restore(); });

// MOVES: how the PR and the local branch come apart after the line was shown, and how they are lined up again.
const MOVES = {
  "another clone pushed to the branch": { move: (s) => X.pushFromElsewhere(s), align: (s) => X.gitPr(s, ["pull", "-q", "--ff-only", "origin", X.F.BRANCH]) },
  "a local commit is not pushed": { move: (s) => X.F.commit(s.repo, "local only"), align: (s) => X.pushLocal(s) },
};
caseBegin("T18-local-and-pr-heads-apart-one-refusal-one-presentation", "hooks/confirm-checkpoint.js");
for (const [name, { move, align }] of Object.entries(MOVES)) {
  test(`T18 pr: ${name} after the line -> one refusal that names bin/pr-link, one new presentation, the dialog`, async () => {
    const s = X.prScene();
    await J.present(s, "T18 setup");
    move(s);
    const e = await X.echo(s);
    J.denied(e, "T18");
    assert.match(J.reasonOf(e.checkpoint), /bin\/pr-link/, `T18: the refusal does not name bin/pr-link; ${J.showEcho(e)}`);
    align(s);
    X.answerPr(s);
    X.settlePrAudit(s);
    await J.present(s, "T18 aligned");
    J.dialog(await X.echo(s), "T18 aligned");
  });
}
caseEnd();
