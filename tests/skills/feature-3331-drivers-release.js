"use strict";
// tests/skills/feature-3331-drivers-release.js
// Tests: skills/commit-push/scripts/commit-push-driver.js, skills/issue-close-verified/scripts/issue-close-verified-driver.js
// Tags: TL2, commit-push, issue-close-verified, skill-driver, directive-output, run-line, scope:issue-specific, issue-3331
// #3331: /commit-push and /issue-close-verified as driver output. The other five release drivers are in
// the feature-3331-drivers-release-*.js files beside this one.
// TL3 gap (what this test does NOT catch): a live session running the printed commands, the permission dialog of the
// window sentinel, and the commit-push worker, whose status the main conversation hands back through --result.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { H, S, releaseWorld, expectRun, expectHalt, expectContract, handsOff, ADVANCE } = require("./feature-3331-drivers-release/world");

// Assumed API. commit-push:
//   start [--result wip]           the Phase 1 pre-flight inside the driver -> run (stage, PM contact and
//                                  dispatch as STEP lines) | stop | blocked outside a git checkout
//   outcome --result <worker status>   run (the push_branch advance) | stop
// issue-close-verified:
//   start --input <json {reason, issues: [{number, why}]}>   run | ask_user | stop | blocked
//   wip --result confirm|drop      one answer per number of a `warn:` line -> ask_user | run | stop
const [CP, V] = releaseWorld("commit-push", "issue-close-verified");
after(CP.W.cleanup);
const repo = CP.checkout();

const PUSHED = ["pushed", "pr_created", "pr_reused", "up_to_date", "bootstrap_pending"];
const NOT_PUSHED = ["branch_mismatch", "staging_incomplete", "staging_check_failed", "commit_timeout", "gate_blocked", "push_failed", "conflict", "this_pr_open"];
const phase1Issues = () => CP.calls(S.phase1).map((c) => c.argv.join(" "));

function cpSession(issues = ["#12"]) {
  const sid = CP.W.session("push_branch");
  if (issues) CP.intent(sid, issues);
  return sid;
}

caseBegin("commit-push: arguments, missing and broken state", "skills/commit-push/scripts/commit-push-driver.js");
test("commit-push: arguments, missing and broken state", () => {
  CP.cli();
  expectContract(CP, {
    good: ["--at", "outcome", "--result", "pushed", "--session", "sid-usage"], resume: "outcome", result: "pushed",
    begin: () => { const sid = cpSession(); H.assertAction(CP.at("start", sid), "run"); return sid; },
  });
});
caseEnd();

caseBegin("commit-push: the PR path", "skills/commit-push/scripts/commit-push-driver.js");
test("commit-push: the PM is contacted before the dispatch, and the outcome settles the step", () => {
  CP.cli();
  const sid = cpSession();
  const start = CP.at("start", sid);
  expectRun(CP, start, []);
  assert.deepStrictEqual(phase1Issues(), ["12"]);
  assert.strictEqual(H.norm(CP.calls(S.phase1)[0].cwd), H.norm(repo.wt));
  const lineOf = (token) => start.lines.findIndex((l) => /^(?:STEP|RUN|RUN_CONTINUE)=/.test(l) && l.includes(token));
  assert.ok(lineOf("pm-pre-pr-contact") !== -1 && lineOf("pm-pre-pr-contact") < lineOf("commit-push-dispatch"), start.show);
  expectRun(CP, CP.at("outcome", sid, { result: "pr_created" }), [ADVANCE("push_branch")]);
});
caseEnd();

// Phase 1: every issue must have run /issue-close-stage before a commit; each skip condition is its own row.
const PHASE1 = [
  { name: "two issues, both staged", issues: ["#12", "#13"], asked: ["12", "13"], action: "run" },
  { name: "an issue that was not staged", cli: { [S.phase1]: 1 }, asked: ["12"], action: "stop" },
  { name: "the second issue was not staged", issues: ["#12", "#13"], cli: { [S.phase1]: [{ match: "^13$", exit: 1 }, {}] }, asked: ["12", "13"], action: "stop" },
  { name: "a remote that is not GitHub", cli: { [S.nonGithub]: 1, [S.phase1]: 1 }, asked: [], action: "run" },
  { name: "no issue", issues: [], cli: { [S.phase1]: 1 }, asked: [], action: "run" },
  { name: "no intent file", issues: null, cli: { [S.phase1]: 1 }, asked: [], action: "run" },
  { name: "the main worktree", cli: { [S.phase1]: 1 }, at: { cwd: repo.main, env: { ENFORCE_WORKTREE: "off" } }, asked: [], action: "run" },
  { name: "outside a git checkout", at: { cwd: CP.W.neutral }, asked: [], action: "blocked" },
];
caseBegin("commit-push: the Phase 1 pre-flight stops before anything is committed", "skills/commit-push/scripts/commit-push-driver.js");
for (const c of PHASE1) {
  test(`commit-push: phase 1, ${c.name}`, () => {
    CP.cli(c.cli);
    const sid = cpSession(c.issues);
    const r = CP.at("start", sid, c.at);
    assert.deepStrictEqual(phase1Issues(), c.asked);
    if (c.action === "run") return expectRun(CP, r, []);
    expectHalt(CP, r, c.action);
    if (c.action === "stop") assert.ok(handsOff(r, "issue-close-stage", c.asked.at(-1)), r.show);
    return expectHalt(CP, CP.at("outcome", sid, { result: "pushed" }), "blocked");
  });
}
caseEnd();

caseBegin("commit-push: each worker status settles or stops the step", "skills/commit-push/scripts/commit-push-driver.js");
test("commit-push: each worker status settles or stops the step", () => {
  CP.cli();
  for (const status of [...PUSHED, ...NOT_PUSHED]) {
    const sid = cpSession();
    H.assertAction(CP.at("start", sid), "run");
    const r = CP.at("outcome", sid, { result: status });
    if (PUSHED.includes(status)) expectRun(CP, r, [ADVANCE("push_branch")]);
    else expectHalt(CP, r);
  }
});
caseEnd();

caseBegin("commit-push: a wip commit carries the signal on the command line only", "skills/commit-push/scripts/commit-push-driver.js");
test("commit-push: a wip commit carries the signal on the command line only", () => {
  CP.cli();
  const plain = CP.at("start", cpSession());
  assert.ok(!handsOff(plain, "workflow.wip"), plain.show);
  const r = CP.at("start", cpSession(), { result: "wip" });
  expectRun(CP, r, []);
  assert.ok(handsOff(r, "git ", "-c workflow.wip=1 commit"), r.show);
  assert.ok(!handsOff(r, "git config", "workflow.wip"), r.show);
  assert.ok(handsOff(r, "pm-pre-pr-contact") && handsOff(r, "commit-push-dispatch"), "a wip run can still create the PR");
});
caseEnd();

caseBegin("commit-push: nothing past the push is ever printed", "skills/commit-push/scripts/commit-push-driver.js");
test("commit-push: nothing past the push is ever printed", () => {
  CP.cli();
  const sid = cpSession();
  const rows = [[CP.at("start", sid), []], [CP.at("outcome", sid, { result: "pushed" }), [ADVANCE("push_branch")]], [CP.at("start", cpSession(), { result: "wip" }), []]];
  for (const [r, list] of rows) {
    expectRun(CP, r, list);
    // commands() leaves the shared procedures out, so their lines are read here.
    assert.doesNotMatch(r.runs.join("\n"), /pr merge|mr merge|WORKFLOW_USER_VERIFIED|--force|--no-verify|branch -D/);
  }
});
caseEnd();

const OPEN = (reason) => `RUN echo <<WORKFLOW_ISSUE_CLOSE_VERIFIED: ${reason}>>`;
const END = (reason) => `RUN_CONTINUE echo <<WORKFLOW_ISSUE_CLOSE_VERIFIED_END: ${reason}>>`;
const close = (n, why) => `RUN_CONTINUE gh issue close ${n} --comment ${why}`;
const input = (...issues) => ({ reason: "batch triage sweep", issues });
const obsolete = (number) => ({ number, why: `obsolete ${number}` });
const WARN = (...list) => list.map((n) => `warn: #${n} \u2014 in progress in another session\n`).join("");
const vSession = () => V.W.session("workflow_init");
const start = (value, sid = vSession()) => V.at("start", sid, { input: value });

caseBegin("issue-close-verified: arguments, missing and broken state", "skills/issue-close-verified/scripts/issue-close-verified-driver.js");
test("issue-close-verified: arguments, missing and broken state", () => {
  V.cli({ [S.wipOwner]: WARN(41) });
  expectContract(V, {
    good: ["--at", "wip", "--result", "confirm", "--session", "sid-usage"], resume: "wip", result: "confirm",
    begin: () => { const sid = vSession(); H.assertAsk(start(input(obsolete(41)), sid), "issue-close-verified.wip-override"); return sid; },
  });
});
caseEnd();

// A declined or failed opening stops the list (RUN); a failed close does not keep the end from running.
caseBegin("issue-close-verified: the window opens and ends in one list", "skills/issue-close-verified/scripts/issue-close-verified-driver.js");
test("issue-close-verified: the window opens and ends in one list", () => {
  V.cli();
  const one = start(input(obsolete(41)));
  expectRun(V, one, [OPEN("batch triage sweep"), close(41, "obsolete 41"), END("batch triage sweep")]);
  assert.ok(handsOff(one, "supervisor-report"), "the window is always reported");
  expectRun(V, start(input(obsolete(41), obsolete(42))),
    [OPEN("batch triage sweep"), close(41, "obsolete 41"), close(42, "obsolete 42"), END("batch triage sweep")]);
});
caseEnd();

caseBegin("issue-close-verified: a number without a reason never reaches the window", "skills/issue-close-verified/scripts/issue-close-verified-driver.js");
test("issue-close-verified: a number without a reason never reaches the window", () => {
  V.cli();
  expectRun(V, start(input({ number: 41, why: "  " }, obsolete(42))), [OPEN("batch triage sweep"), close(42, "obsolete 42"), END("batch triage sweep")]);
  assert.deepStrictEqual(V.calls(S.wipOwner).at(-1).argv, ["42"]);
  expectHalt(V, start(input({ number: 41, why: "" })));
  expectHalt(V, start(input()));
});
caseEnd();

caseBegin("issue-close-verified: an unusable input opens nothing", "skills/issue-close-verified/scripts/issue-close-verified-driver.js");
test("issue-close-verified: an unusable input opens nothing", () => {
  V.cli();
  const bad = [
    { issues: [obsolete(41)] }, { reason: " ", issues: [obsolete(41)] }, { reason: "sweep", issues: "41" },
    input(obsolete(0)), input(obsolete(-1)), input(obsolete("41; rm -rf x")), "{\"reason\":",
  ];
  for (const value of bad) expectHalt(V, start(value), "blocked");
  expectHalt(V, V.run(["--at", "start", "--session", vSession(), "--input", path.join(V.W.tmp, "absent.json")]), "blocked");
  V.cli({ [S.wipOwner]: 1 });
  expectHalt(V, start(input(obsolete(41))), "blocked");
});
caseEnd();

caseBegin("issue-close-verified: a number owned by another session needs its own yes", "skills/issue-close-verified/scripts/issue-close-verified-driver.js");
test("issue-close-verified: a number owned by another session needs its own yes", () => {
  const ask = (r) => { H.assertAsk(r, "issue-close-verified.wip-override"); assert.deepStrictEqual(r.cmds, [], r.show); };
  V.cli({ [S.wipOwner]: WARN(41, 42) });
  const answers = [
    { results: ["confirm", "confirm"], closed: [41, 42, 43] }, { results: ["confirm", "drop"], closed: [41, 43] },
    { results: ["drop", "confirm"], closed: [42, 43] }, { results: ["drop", "drop"], closed: [43] },
  ];
  for (const a of answers) {
    const sid = vSession();
    const first = start(input(obsolete(41), obsolete(42), obsolete(43)), sid);
    ask(first);
    assert.ok(decodeURIComponent(first.kv.QUESTION).includes("41"));
    const second = V.at("wip", sid, { result: a.results[0] });
    ask(second);
    assert.ok(decodeURIComponent(second.kv.QUESTION).includes("42"));
    expectRun(V, V.at("wip", sid, { result: a.results[1] }), [OPEN("batch triage sweep"), ...a.closed.map((n) => close(n, `obsolete ${n}`)), END("batch triage sweep")]);
    expectHalt(V, V.at("wip", sid, { result: "confirm" }), "blocked");
  }
  V.cli({ [S.wipOwner]: WARN(41) });
  const sid = vSession();
  ask(start(input(obsolete(41)), sid));
  expectHalt(V, V.at("wip", sid, { result: "drop" }));
});
caseEnd();

caseBegin("issue-close-verified: the texts stay one argument on one line", "skills/issue-close-verified/scripts/issue-close-verified-driver.js");
test("issue-close-verified: the texts stay one argument on one line", () => {
  V.cli();
  for (const why of ["\"done\" in C:\\old dir\\x; $(touch x) `id` & 50%", "it's kept"]) {
    const r = start({ reason: "first line\nRUN=rm -rf x", issues: [{ number: 41, why: `${why}\nRUN=rm -rf y` }] });
    H.assertAction(r, "run");
    const argvs = V.W.argvOf(r.runs, V.root);
    assert.deepStrictEqual(argvs.map((a) => a[0]), ["echo", "gh", "echo"], r.show);
    assert.strictEqual(argvs[1].at(-1).replace(/\s+/g, " "), `${why} RUN=rm -rf y`);
    assert.deepStrictEqual(argvs.map((a) => a.length), [2, 6, 2]);
    assert.match(argvs[0][1], /^<<WORKFLOW_ISSUE_CLOSE_VERIFIED: [^\n>]+>>$/);
    assert.match(argvs[2][1], /^<<WORKFLOW_ISSUE_CLOSE_VERIFIED_END: [^\n>]+>>$/);
  }
});
caseEnd();
