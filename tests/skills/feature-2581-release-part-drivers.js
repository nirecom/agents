"use strict";
// Tests: skills/commit-push/scripts/commit-push-driver.js, skills/merge-to-main/scripts/merge-to-main-driver.js, skills/worktree-end/scripts/worktree-end-driver.js, skills/worktree-start/scripts/worktree-start-driver.js
// Tags: feature-2581, release-part, skill-driver, run-line, scope:issue-specific, TL2, pwsh-not-required
// #2581: one issue, several PRs. Only the last PR closes the issue, every merged PR is recorded before its
// worktree goes, and the next part gets its own branch and the work that was set aside for it.
// TL3 gap (what this test does NOT catch): a real merge of a PR whose link was set in the web UI of the forge.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const WE = require("./feature-3331-drivers-release/worktree-end");
const P = require("../lib/release-part-fixture");

const { E, H, S, step } = WE;
const { W } = E;
after(W.cleanup);

// at(name, point, sid, o): one call of another skill's driver in the same world.
function at(name, point, sid, { result, input, ...o } = {}) {
  const args = [path.join(E.root, `skills/${name}/scripts/${name}-driver.js`), "--at", point, "--session", sid];
  if (result) args.push("--result", result);
  if (input) args.push("--input", E.inputFile(input));
  return Object.assign(W.spawn(process.execPath, args, { root: E.root, cwd: WE.X.repo.wt, ...o }), { sid });
}
const TWO = P.PARTS.slice(0, 2);
// stand(stepName, n, parts): a session at that step of part n.
function stand(stepName, n, parts = TWO) {
  const sid = W.session(n === 1 ? stepName : "branching_complete");
  E.intent(sid, ["#12"]);
  if (!parts) return sid;
  P.append(sid, P.declared(parts));
  for (let k = 1; k < n; k++) P.nextPart(sid, k);
  const steps = P.PART_STEPS();
  if (n > 1) P.settle(sid, steps.slice(0, steps.indexOf(stepName)));
  return sid;
}

caseBegin("commit-push-closes-only-with-the-last-part", "skills/commit-push/scripts/commit-push-driver.js");
test("commit-push-closes-only-with-the-last-part", () => {
  const start = (sid) => {
    E.cli({ [S.nextStep]: step("push_branch"), [S.phase1]: 1 });
    return at("commit-push", "start", sid);
  };
  // The last part, and a session without parts: the pre-flight decides, as before.
  const closing = (sid) => {
    const r = start(sid);
    H.assertAction(r, "stop");
    assert.strictEqual(E.calls(S.phase1).length, 1, r.show);
    assert.doesNotMatch(r.out, /refs_issues/);
  };
  closing(stand("push_branch", 1, null));
  const refs = start(stand("push_branch", 1));
  H.assertAction(refs, "run");
  assert.strictEqual(E.calls(S.phase1).length, 0, "the issue is not being closed, so it needs no /issue-close-stage");
  assert.ok(refs.lines.some((l) => /refs_issues/.test(l) && /\b12\b/.test(l)), refs.show);
  closing(stand("push_branch", 2));
  // Ended with the issue left open: the last PR does not close it either.
  const kept = stand("push_branch", 2);
  P.append(kept, P.ended(2, false));
  assert.match(start(kept).out, /refs_issues/);
});
caseEnd();

// pr(body, linked): what the forge says about PR 7; null is a forge that cannot be read.
const pr = (body, linked = []) => body !== null && W.gh.setSpec({
  rules: [{ match: "pr view|api ", stdout: { number: 7, state: "OPEN", body, closingIssuesReferences: linked.map((number) => ({ number })) } }],
  fallback: { stderr: "fixture gh failure", exit: 1 },
});
function merge(sid, body, linked) {
  E.cli({ [S.nextStep]: step("merge_to_main") });
  pr(body, linked);
  return at("merge-to-main", "start", sid, { input: { approved_pr: 7 } });
}
const merges = (r) => r.runs.some((c) => /pr merge/.test(c));

caseBegin("merge-stops-when-an-earlier-part-would-close-the-issue", "skills/merge-to-main/scripts/merge-to-main-driver.js");
test("merge-stops-when-an-earlier-part-would-close-the-issue", () => {
  const sid = stand("merge_to_main", 1);
  for (const [body, linked] of [["Work.\n\nCloses #12\n", []], ["Work.\n\nfixes #12\n", []], ["Refs #12\n", [12]]]) {
    const r = merge(sid, body, linked);
    H.assertAction(r, "stop");
    assert.ok(!merges(r), r.show);
    assert.match(r.out, /#12\b/, r.show);
  }
  const dark = merge(sid, null);
  assert.ok(["stop", "blocked"].includes(dark.kv.ACTION) && !merges(dark), dark.show);
  for (const body of ["Refs #12\n", "Refs #12\n\nCloses #123\n"]) {
    const r = merge(sid, body);
    H.assertAction(r, "run");
    assert.ok(merges(r), r.show);
  }
});
caseEnd();

caseBegin("merge-of-the-last-part-may-close-the-issue", "skills/merge-to-main/scripts/merge-to-main-driver.js");
test("merge-of-the-last-part-may-close-the-issue", () => {
  for (const sid of [stand("merge_to_main", 1, null), stand("merge_to_main", 2)]) {
    const r = merge(sid, "Closes #12\n", [12]);
    H.assertAction(r, "run");
    assert.ok(merges(r), r.show);
  }
});
caseEnd();

// leaving(n, o): /worktree-end of part n up to the list that removes the worktree.
function leaving(n, { parts = TWO, auto } = {}) {
  const { sid } = WE.begin();
  if (parts) P.append(sid, P.declared(parts));
  for (let k = 1; k < n; k++) {
    P.append(sid, P.delivered(k));
    P.boundary(sid);
  }
  P.settle(sid, P.PART_STEPS().slice(0, -1));
  if (auto) {
    const state = P.io().readRawState(sid);
    Object.assign(state, { delivery_path: "pull_request", auto_merge_pr: auto });
    require(P.F.rel("hooks/workflow-state/state-io/core.js")).writeStateLocked(sid, state);
  }
  WE.call("backup", sid, { result: "dry_run_complete" });
  return { sid, r: WE.call("backup", sid, { result: "copied" }) };
}
const deliver = (r) => r.cmds.filter((c) => /release-part\S* deliver/.test(c.command));

caseBegin("worktree-end-records-the-pr-before-the-removal", "skills/worktree-end/scripts/worktree-end-driver.js");
test("worktree-end-records-the-pr-before-the-removal", () => {
  // "on" is the dialog, "off" the web merge.
  for (const [n, auto] of [[1, "on"], [1, "off"], [2, "on"]]) {
    const { sid, r } = leaving(n, { auto });
    H.assertAction(r, "run");
    const [d, ...more] = deliver(r);
    assert.ok(d && more.length === 0, r.show);
    assert.strictEqual(d.kind, "RUN", "a failure must keep the worktree");
    const [captured, recorded, removal] = ["capture-env.sh", "release-part", "worktree remove"].map((t) => r.runs.findIndex((c) => c.includes(t)));
    assert.ok(recorded === captured + 1 && recorded < removal, r.show);
    // The printed command does what it says, whoever merged the PR.
    WE.envFile(sid, { PR_NUMBER: "7", PR_URL: "https://github.com/example/widget/pull/7", MERGE_SHA: P.sha("7") });
    const done = W.runPrinted(d.command, { root: E.root, cwd: WE.X.repo.wt });
    assert.strictEqual(done.code, 0, done.show);
    assert.deepStrictEqual(P.eventsOf(sid, "release_part_delivered").filter((e) => e.part === n).map((e) => e.env.PR_NUMBER), ["7"]);
  }
});
caseEnd();

caseBegin("worktree-end-reads-the-env-where-it-was-captured", "skills/worktree-end/scripts/worktree-end-driver.js");
test("worktree-end-reads-the-env-where-it-was-captured", () => {
  const notes = path.join(WE.X.repo.wt, "WORKTREE_NOTES.md");
  fs.writeFileSync(notes, "# Notes\n\nSession-ID: sid-earlier\n");
  try {
    const { sid, r } = leaving(1);
    const [argv] = W.argvOf(deliver(r).map((d) => d.command), E.root);
    assert.ok(argv, r.show);
    const value = (flag) => argv[argv.indexOf(flag) + 1];
    assert.deepStrictEqual([value("--session"), value("--env-session")], [sid, "sid-earlier"]);
  } finally {
    fs.rmSync(notes);
  }
});
caseEnd();

caseBegin("worktree-end-without-parts-prints-what-it-did", "skills/worktree-end/scripts/worktree-end-driver.js");
test("worktree-end-without-parts-prints-what-it-did", () => {
  const { r } = leaving(1, { parts: null });
  WE.expectList(r, [...WE.captured("<sid>"), ...WE.toRemove("<sid>")]);
});
caseEnd();

caseBegin("a-set-aside-branch-outlives-the-worktree", "skills/worktree-end/scripts/worktree-end-driver.js");
test("a-set-aside-branch-outlives-the-worktree", () => {
  const { main, wt, branch } = WE.X.repo;
  const rest = `${branch}-rest-1`;
  W.git(main, "branch", rest);
  const { sid } = leaving(1);
  P.append(sid, P.setAside(1, 1, "done", { branch: rest }));
  WE.envFile(sid);
  W.git(main, "worktree", "remove", "--force", wt);
  const r = WE.call("remove", sid, { result: "removed", cwd: main });
  const deletions = r.runs.filter((c) => /\bbranch -[dD]\b|--delete-branch|update-ref -d/.test(c));
  assert.strictEqual(deletions.length, 1, r.show);
  assert.strictEqual(W.runPrinted(deletions[0], { root: E.root }).code, 0);
  const left = W.git(main, "branch", "--format=%(refname:short)").split(/\r?\n/);
  assert.deepStrictEqual([left.includes(branch), left.includes(rest)], [false, true]);
  WE.fresh();
});
caseEnd();

// --- /worktree-start, with the real name script ---
const repo = W.repo("widget");
const titled = (sid) => fs.writeFileSync(path.join(W.plansDir, `${sid}-intent.md`), "# Intent\n\n**Title:** Demo widget split\n\n## Issues\n\n- #12: fixture\n");
for (const list of [".private-info-blocklist", ".private-info-allowlist"]) fs.writeFileSync(path.join(E.root, list), "");
function begun(sid, point, result) {
  E.cli({ [S.nextStep]: "GATE_ACTION=proceed\nREASON=fixture\n" });
  return at("worktree-start", point, sid, { result, cwd: repo, env: { PRIVATE_REPO_NAMES_CACHE_SET: "1", PRIVATE_REPO_NAMES_CACHE: "" } });
}

caseBegin("worktree-start-names-the-branch-after-the-part", "skills/worktree-start/scripts/worktree-start-driver.js");
test("worktree-start-names-the-branch-after-the-part", () => {
  const branchOf = (sid) => {
    titled(sid);
    const r = begun(sid, "fit", "fits");
    H.assertAction(r, "run");
    return (W.argvOf(r.runs, E.root).find((a) => a[0] === "git" && a.includes("add")) || []).pop();
  };
  const plain = branchOf(stand("branching_complete", 1, null));
  assert.strictEqual(plain, "feature/12-demo-widget-split");
  for (const [n, want] of [[1, plain], [2, `${plain}-2`], [3, `${plain}-3`]]) {
    assert.strictEqual(branchOf(stand("branching_complete", n, P.PARTS)), want);
  }
});
caseEnd();

caseBegin("worktree-start-brings-back-what-the-last-part-set-aside", "skills/worktree-start/scripts/worktree-start-driver.js");
test("worktree-start-brings-back-what-the-last-part-set-aside", () => {
  const sid = W.session("branching_complete");
  P.append(sid, P.declared(P.PARTS));
  const put = (n, k, c) => P.append(sid, P.setAside(n, k, "saved", { commit: P.sha(c) }), P.setAside(n, k, "done", { commit: P.sha(c) }));
  const picks = () => {
    titled(sid);
    const fit = begun(sid, "fit", "fits");
    H.assertAction(fit, "run");
    let r = begun(sid, "copy", "complete");
    if (r.kv.ACTION === "ask_user") r = begun(sid, "copy", "confirm");
    H.assertAction(r, "enter");
    return (`${fit.out}${r.out}`.match(/cherry-pick --no-commit [0-9a-f]{40}/g) || []).map((c) => c.slice(-40));
  };
  put(1, 1, "a");
  put(1, 2, "b");
  assert.deepStrictEqual(picks(), [], "part 1 itself takes nothing back");
  P.nextPart(sid, 1);
  assert.deepStrictEqual(picks(), [P.sha("a"), P.sha("b")]);
  put(2, 3, "c");
  P.nextPart(sid, 2);
  assert.deepStrictEqual(picks(), [P.sha("c")], "what part 2 took back is not taken twice");
});
caseEnd();
