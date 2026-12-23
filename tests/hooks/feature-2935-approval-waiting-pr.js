"use strict";
// Tests: hooks/confirm-checkpoint.js, hooks/lib/presentation-pending.js, hooks/workflow-gate/user-verified-audit.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, waiting, table-driven, scope:issue-specific
// #2935: an open PR waits for its approval whether or not its line was ever shown; until its TR5 audit is settled
// the turn goes on with the release procedure, a BLOCK is left to the user, and a bootstrap push has no PR to present.
// TL3 gap (what this test does NOT catch):
// - a real claude turn showing the line and emitting the sentinel after the Stop block
// - the dialog a bootstrap session opens, and a real forge without a PR
// Closest-to-action mitigation: the hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
after(() => { X.finish(); restore(); });

const NO_LINE = "Nothing to show yet; waiting.";

caseBegin("T25-an-unsettled-tr5-audit-never-leads-to-the-sentinel", "hooks/workflow-gate/user-verified-audit.js");
test("T25 pr: the TR5 audit has not run, the line shown -> the release procedure, not the sentinel", async () => {
  const s = X.prScene({ noAudit: true });
  B.goesOn(s, await X.stop(s, X.line(s)), "T25 not run");
});
test("T25 pr: the TR5 audit is running but no work is open in the transcript -> the release procedure, with and without the line", async () => {
  const s = X.prScene({ noAudit: true });
  X.armPrAudit(s);
  B.goesOn(s, await X.stop(s, NO_LINE), "T25 running, no line");
  X.newTurn(s);
  B.goesOn(s, await X.stop(s, X.line(s)), "T25 running, the line");
});
test("T25 pr: the TR5 audit returned BLOCK -> quiet", () => {
  const s = X.prScene({ noAudit: true });
  X.settlePrAudit(s, "BLOCK");
  return J.quietBoth(s, "T25 BLOCK", NO_LINE);
});
caseEnd();

// neverPresented(): an open PR with nothing recorded about its presentation.
function neverPresented() {
  const s = X.prScene();
  assert.strictEqual(X.hook("lib/presentation-state.js").readState(s.sid, "user_verification").kind, "none", "setup: no presentation state");
  return s;
}
caseBegin("T28-the-pr-line-in-the-last-message-is-all-the-stop-hook-needs", "hooks/lib/presentation-pending.js");
test("T28 pr: nothing recorded, the last message shows the PR line -> the USER_VERIFIED sentinel, and the dialog opens", async () => {
  const s = neverPresented();
  J.continuesWithSentinel(s, await X.stop(s, `The PR is ready.\n\n${X.cliLine(s)}`), "T28 shown");
  J.dialog(await X.echo(s), "T28 shown");
});
test("T28 pr: nothing recorded, no line -> the release procedure", async () => {
  const s = neverPresented();
  B.goesOn(s, await X.stop(s, NO_LINE), "T28 not shown");
});
const URL_FORMS = [
  ["a markdown link in a list", (url) => `The PR is ready.\n\n- [the pull request](${url})`],
  ["the bare URL in a code fence", (url) => `The PR is ready.\n\n\`\`\`\n${url}\n\`\`\``],
];
for (const [form, message] of URL_FORMS) {
  test(`T28 pr: nothing recorded, the PR URL shown as ${form} -> the PR line, then the sentinel, then the dialog`, async () => {
    const s = neverPresented();
    const url = X.cliLine(s).match(/https:\/\/\S+/)[0];
    J.continuesWithLine(s, await X.stop(s, message(url)), `T28 ${form}`);
    assert.strictEqual(s.active, true, "setup: the next Stop runs with stop_hook_active");
    J.continuesWithSentinel(s, await X.stop(s, X.cliLine(s)), `T28 ${form}, then the PR line`);
    J.dialog(await X.echo(s), `T28 ${form}, then the PR line`);
  });
}
caseEnd();

// bootstrap(): the first push of an empty remote: the branch itself became main, and there is no PR.
function bootstrap() {
  const s = X.prScene({ push: { decision: "bootstrap" } });
  const head = X.headOf(s);
  X.F.git(s.bare, ["update-ref", "refs/heads/main", head]);
  X.F.git(s.bare, ["update-ref", "-d", `refs/heads/${X.F.BRANCH}`]);
  X.F.git(s.repo, ["update-ref", "refs/remotes/origin/main", head]);
  X.F.git(s.repo, ["update-ref", "-d", `refs/remotes/origin/${X.F.BRANCH}`]);
  X.noPr(s);
  X.settlePrAudit(s);
  return s;
}
caseBegin("T31-bootstrap-has-no-pr-to-present", "hooks/confirm-checkpoint.js");
test("T31 pr: a bootstrap push -> the Stop hook is quiet", async () => {
  J.quiet(await X.stop(bootstrap(), NO_LINE), "T31");
});
test("T31 pr: a bootstrap push -> the echo opens the dialog", async () => {
  J.opens(await X.echo(bootstrap()), "T31");
});
caseEnd();
