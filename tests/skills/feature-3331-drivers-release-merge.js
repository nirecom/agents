"use strict";
// tests/skills/feature-3331-drivers-release-merge.js
// Tests: skills/merge-to-main/scripts/merge-to-main-driver.js, bin/lib/skill-driver/release.js
// Tags: TL2, merge-to-main, release-channel, skill-driver, directive-output, run-line, scope:issue-specific, issue-3331, issue-2944
// #3331: /merge-to-main as driver output. The merge is printed only for the approved, open PR on the
// dialog channel; everything after it is in the same list, so a failed merge keeps the rest from running.
// TL3 gap (what this test does NOT catch): a real `gh pr merge` against a protected branch and its failure on a moved base.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const { H, S, URL7, step, releaseWorld, expectRun, expectHalt, expectContract, handsOff, ADVANCE } = require("./feature-3331-drivers-release/world");

// Assumed API (the driver reads next-step, the route, the channel and pr-state itself):
//   start [--input <json {approved_pr}>]     run | stop | blocked. approved_pr is the PR number of the
//                                            approval reason; no state file keeps it.
//   merge --result failed                    after a failed merge: reads pr-state again -> run | stop
//   merge --result base-merged               after the default branch was merged in: the merge notice
//   bootstrap --result <exit code>           of bootstrap-complete.sh -> run | stop
//   outcome --result <commit-push status>    the direct path -> run | stop
const [M] = releaseWorld("merge-to-main");
after(M.W.cleanup);
M.checkout();

const MERGE = "RUN gh pr merge 7 --squash";
const HEAD = "RUN_CONTINUE skills/merge-to-main/scripts/delete-remote-head.sh <wt> 7";
const NOTIFY = (n, repo = "") => `RUN_CONTINUE bin/pm-notify record --point merge --issue ${repo}#${n}`;
const DONE = ADVANCE("merge_to_main");
const pr = (state, number = "7") => `PR_STATE=${state}\nPR_NUMBER=${number}\n`;
const APPROVED = { input: { approved_pr: 7 } };

function begin(over = {}, o = APPROVED, issues = ["#12"]) {
  M.cli({ [S.nextStep]: step("merge_to_main"), ...over });
  const sid = M.W.session("merge_to_main");
  M.intent(sid, issues);
  return { sid, r: M.at("start", sid, o) };
}

caseBegin("merge: arguments, missing and broken state", "skills/merge-to-main/scripts/merge-to-main-driver.js");
test("merge: arguments, missing and broken state", () => {
  M.cli({ [S.nextStep]: step("merge_to_main") });
  expectContract(M, {
    good: ["--at", "merge", "--result", "failed", "--session", "sid-usage"], resume: "merge", result: "failed",
    begin: () => { const { sid, r } = begin(); H.assertAction(r, "run"); return sid; },
  });
});
caseEnd();

caseBegin("merge: the approved open PR is merged, then settled", "skills/merge-to-main/scripts/merge-to-main-driver.js");
test("merge: the approved open PR is merged, then settled", () => {
  expectRun(M, begin().r, [MERGE, HEAD, NOTIFY(12), DONE]);
  expectRun(M, begin({}, APPROVED, ["#12", "other/app#13"]).r, [MERGE, HEAD, NOTIFY(12), NOTIFY(13, "other/app"), DONE]);
  expectRun(M, begin({}, APPROVED, []).r, [MERGE, HEAD, DONE]);
  expectRun(M, begin({ [S.forge]: "gitlab\n" }).r, ["RUN glab mr merge 7 --squash", HEAD, NOTIFY(12), DONE]);
});
caseEnd();

// One row per condition that keeps the merge from being printed.
const NO_MERGE = [
  { name: "the approval is not recorded yet", cli: { [S.nextStep]: step("user_verification") } },
  { name: "the human has not merged on the web yet", cli: { [S.nextStep]: step("web-merge-pending") } },
  { name: "the step is already past", cli: { [S.nextStep]: step("cleanup") } },
  { name: "the workflow was aborted", cli: { [S.nextStep]: step("workflow-aborted") } },
  { name: "the step cannot be read", cli: { [S.nextStep]: 1 }, action: "blocked" },
  { name: "AUTO_MERGE_PR=off", cli: { [S.channel]: "CHANNEL=web-merge\n" } },
  { name: "the channel cannot be read", cli: { [S.channel]: 1 }, action: "blocked" },
  { name: "the channel is unknown", cli: { [S.channel]: "CHANNEL=other\n" }, action: "blocked" },
  { name: "another PR was approved", o: { input: { approved_pr: 8 } } },
  { name: "no approved number was given", o: {}, action: "blocked" },
  { name: "the approved number is no number", o: { input: { approved_pr: "7 --admin" } }, action: "blocked" },
  { name: "the PR is closed", cli: { [S.prState]: pr("CLOSED") } },
  { name: "the PR cannot be read", cli: { [S.prState]: pr("UNKNOWN", "") } },
  { name: "the open PR has no number", cli: { [S.prState]: pr("OPEN", "") }, action: "blocked" },
  { name: "pr-state fails", cli: { [S.prState]: 1 }, action: "blocked" },
  { name: "a planning-only session", cli: { [S.route]: "ROUTE=wf-meta\n" } },
  { name: "the route cannot be read", cli: { [S.route]: 1 }, action: "blocked" },
];
caseBegin("merge: each missing condition stops before the merge", "skills/merge-to-main/scripts/merge-to-main-driver.js");
for (const c of NO_MERGE) {
  test(`merge: no merge when ${c.name}`, () => {
    const { sid, r } = begin(c.cli, c.o || APPROVED);
    expectHalt(M, r, c.action || "stop");
    if (c.cli && c.cli[S.nextStep]) assert.strictEqual(M.calls(S.prState).length, 0, "the PR is not read before the step is confirmed");
    M.cli({ [S.nextStep]: step("merge_to_main"), [S.prState]: pr("MERGED") });
    expectHalt(M, M.at("merge", sid, { result: "failed" }), "blocked");
  });
}
caseEnd();

caseBegin("merge: a PR merged on the web is only settled", "skills/merge-to-main/scripts/merge-to-main-driver.js");
test("merge: a PR merged on the web is only settled", () => {
  for (const channel of ["web-merge", "user-verified-dialog"]) {
    expectRun(M, begin({ [S.channel]: `CHANNEL=${channel}\n`, [S.prState]: pr("MERGED") }, {}).r, [HEAD, NOTIFY(12), DONE]);
  }
});
caseEnd();

caseBegin("merge: after a failed merge only the PR's own state continues", "skills/merge-to-main/scripts/merge-to-main-driver.js");
test("merge: after a failed merge only the PR's own state continues", () => {
  const rows = [[pr("MERGED"), [HEAD, NOTIFY(12), DONE]], [pr("OPEN")], [pr("CLOSED")], [pr("UNKNOWN", "")], [pr("NONE", "")], [1, null, "blocked"]];
  for (const [answer, list, action] of rows) {
    const { sid } = begin();
    M.cli({ [S.nextStep]: step("merge_to_main"), [S.prState]: answer });
    const r = M.at("merge", sid, { result: "failed" });
    if (list) expectRun(M, r, list);
    else expectHalt(M, r, action || "stop");
  }
});
test("merge: a moved base prints the merge notice, not another merge", () => {
  const { sid } = begin();
  expectRun(M, M.at("merge", sid, { result: "base-merged" }), ["RUN bin/workflow/run-tests-merge-notice --session <sid>"]);
});
caseEnd();

// pr-state answers the plain read with `state`, and the --merge-state read with `merge`.
const prWith = (state, merge) => [{ match: "--merge-state", ...merge }, { stdout: pr(state) }];
const linked = (url) => ({ stdout: `${pr("MERGED")}PR_MERGE_STATE=CLEAN\nPR_URL=${url}\nPR_HEAD_SHA=abc1234\n` });
const WITH_PR = (n, repo) => `${NOTIFY(n, repo)} --pr ${URL7}`;
const mergeReads = () => M.calls(S.prState).filter((c) => c.argv.includes("--merge-state")).length;
// The three ways to a merge record: the approved open PR, a PR already merged, and a failed merge that landed.
const RECORDING = [
  { name: "the open PR", list: [MERGE, HEAD], run: (merge, issues) => begin({ [S.prState]: prWith("OPEN", merge) }, APPROVED, issues).r },
  { name: "a PR already merged", list: [HEAD], run: (merge, issues) => begin({ [S.prState]: prWith("MERGED", merge) }, {}, issues).r },
  { name: "a failed merge that landed", list: [HEAD], run: (merge, issues) => {
    const { sid } = begin({}, APPROVED, issues);
    M.cli({ [S.nextStep]: step("merge_to_main"), [S.prState]: prWith("MERGED", merge) });
    return M.at("merge", sid, { result: "failed" });
  } },
];
caseBegin("merge: every merge record names the PR when pr-state does", "bin/lib/skill-driver/release.js");
for (const way of RECORDING) {
  test(`merge record: ${way.name}`, () => {
    const issues = ["#12", "other/app#13"];
    expectRun(M, way.run(linked(URL7), issues), [...way.list, WITH_PR(12), WITH_PR(13, "other/app"), DONE]);
    for (const unnamed of [{ exit: 1, stderr: "fixture failure" }, { ...linked(URL7), exit: 1 }, linked("")]) {
      expectRun(M, way.run(unnamed, issues), [...way.list, NOTIFY(12), NOTIFY(13, "other/app"), DONE]);
      assert.strictEqual(mergeReads(), 1);
    }
    expectRun(M, way.run(linked(URL7), []), [...way.list, DONE]);
    assert.strictEqual(mergeReads(), 0, "no issue, no read");
  });
}
caseEnd();

const EMPTY ="{\"preBootstrap\":true,\"classification\":\"empty-repo\"}";
const BOOT = "RUN skills/merge-to-main/scripts/bootstrap-complete.sh <wt> feature/3331-demo example/widget <sid>";
caseBegin("merge: only an empty remote is bootstrapped", "skills/merge-to-main/scripts/merge-to-main-driver.js");
test("merge: only an empty remote is bootstrapped", () => {
  const none = (probe) => begin({ [S.prState]: pr("NONE", ""), [S.probe]: probe }, {});
  for (const [exit, goesOn] of [["0", true], ["1", false], ["2", false], ["3", false], ["4", false]]) {
    const { sid, r } = none(EMPTY);
    expectRun(M, r, [BOOT]);
    const next = M.at("bootstrap", sid, { result: exit });
    if (goesOn) expectRun(M, next, [DONE]);
    else expectHalt(M, next);
    if (exit === "2") assert.ok(handsOff(next, "/commit-push"), next.show);
    if (exit === "4") assert.ok(handsOff(next, "/get-release-approval"), next.show);
  }
  for (const probe of ["{\"preBootstrap\":false,\"classification\":\"has-default\"}", "{\"preBootstrap\":true,\"classification\":\"unknown\"}"]) {
    const { sid, r } = none(probe);
    expectRun(M, r, [DONE]);
    expectHalt(M, M.at("bootstrap", sid, { result: "0" }), "blocked");
  }
});
caseEnd();

caseBegin("merge: the direct path settles only a landed push", "skills/merge-to-main/scripts/merge-to-main-driver.js");
test("merge: the direct path settles only a landed push", () => {
  for (const status of ["pushed", "up_to_date", "pr_created", "gate_blocked", "push_failed", "conflict"]) {
    const { sid, r } = begin({ [S.route]: "ROUTE=direct\n" }, {});
    expectRun(M, r, []);
    assert.ok(handsOff(r, "commit-push-dispatch"), r.show);
    assert.strictEqual(M.calls(S.prState).length, 0);
    const next = M.at("outcome", sid, { result: status });
    if (status === "pushed" || status === "up_to_date") expectRun(M, next, [DONE]);
    else expectHalt(M, next);
  }
  const { sid } = begin();
  expectHalt(M, M.at("outcome", sid, { result: "pushed" }), "blocked");
});
caseEnd();
