"use strict";
// tests/skills/feature-3331-drivers-release-worktree-end.js
// Tests: skills/worktree-end/scripts/worktree-end-driver.js, skills/worktree-end/scripts/worktree-end-driver/cascade.js, bin/lib/skill-driver/release.js
// Tags: TL2, worktree-end, worktree-cleanup, workflow-abort, skill-driver, directive-output, run-line, scope:issue-specific, issue-3331
// #3331: /worktree-end as driver output. Every deletion is only printed; the branch deletion is printed
// after the worktree is really gone from the repository, and nothing is printed while work could be lost.
// TL3 gap (what this test does NOT catch): the worktree-backup and doc-append workers' own work, ExitWorktree,
// and a removal blocked by a real lock.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { expectHalt, expectContract, handsOff } = require("./feature-3331-drivers-release/world");
const F = require("./feature-3331-drivers-release/worktree-end");
const {
  E, X, H, S, step, BASE, ABORTED, NOTES, CAPTURE, PASS, PRUNE, ORPHAN, BRANCH, SAFE_BRANCH, PULL, END, TAIL, DOCS_TAIL, ABORT_TAIL,
  captured, toRemove, fresh, call, begin, backedUp, envFile, removed, dispatched, flow, expectList, expectBackup, docs, runCapture,
} = F;

// Assumed API (the driver reads next-step, the forge, the git directories, check-unstaged-tracked.sh and
// pr-state itself; REASON=workflow-aborted-cleanup alone selects the abort cleanup):
//   start                               run (dry-run pass) | stop | blocked
//   backup --result <worker status> [--input <json {summary}>]   run (execute pass, then findings to WE-11) |
//                                       ask_user or judge (files NOT preserved) | stop
//   rescue --result done | abort        after the warning -> run (findings to WE-11) | stop
//   remove --result removed | failed    WE-11 -> run (WE-13 on) | run (WE-13 and WE-12)
//   leftover --result removed | refused     WE-12 -> run with | without the branch deletion
//   orphan --result not-empty (WE-14) -> run (forced once, then on); pull --result failed (WE-16) -> run (stash)
after(E.W.cleanup);

const LOSS = { input: { summary: "3 files / 2.0 KB; WARNING: 1 path(s) NOT preserved" } };
const deletes = (r) => /worktree remove|cleanup-orphan-dir|branch -[dD]|--delete-branch/.test(r.runs.join("\n"));
const keepsBranch = (r) => assert.doesNotMatch(r.runs.join("\n"), /branch -[dD]|--delete-branch/, r.show);
// leaves(r): the notes are promoted before the first command, and ExitWorktree comes between the cd and the removal.
function leaves(r) {
  assert.ok(handsOff(r, "worktree-notes-triage.js", "resolve --caller worktree-end", "--worktree", H.fwd(X.repo.wt)), r.show);
  const at = (re) => r.lines.findIndex((l) => re.test(l));
  assert.ok(at(/worktree-notes-triage\.js/) < at(/capture-env\.sh|^RUN=cd /), r.show);
  assert.ok(at(/^RUN=cd /) < at(/ExitWorktree/) && at(/ExitWorktree/) < at(/worktree remove/), r.show);
}

caseBegin("worktree-end: arguments, missing and broken state", "skills/worktree-end/scripts/worktree-end-driver.js");
test("worktree-end: arguments, missing and broken state", () => {
  expectContract(E, {
    good: ["--at", "backup", "--result", "copied", "--session", "sid-usage"], resume: "backup", result: "copied",
    begin: () => { const { sid, r } = begin(); H.assertAction(r, "run"); return sid; },
  });
});
caseEnd();

caseBegin("worktree-end: a merged PR is cleaned up in order", "skills/worktree-end/scripts/worktree-end-driver.js");
test("worktree-end: a merged PR is cleaned up in order", () => {
  for (const dirExpand of [true, false]) {
    const { sid, r } = begin({ [S.dirExpand]: String(dirExpand) });
    expectList(r, [PASS]);
    expectBackup(r, "dry_run", dirExpand);
    const second = call("backup", sid, { result: "dry_run_complete" });
    expectList(second, [PASS]);
    expectBackup(second, "execute", dirExpand);
    const leave = call("backup", sid, { result: "copied" });
    expectList(leave, [...captured("<sid>"), ...toRemove("<sid>")]);
    leaves(leave);
    envFile(sid, { NOTES_BACKUP_PATH: NOTES });
    const { main, wt } = X.repo;
    E.W.git(main, "worktree", "remove", "--force", wt);
    const rest = call("remove", sid, { result: "removed", cwd: main });
    expectList(rest, [PRUNE, ORPHAN, BRANCH, ...DOCS_TAIL]);
    assert.deepStrictEqual(dispatched(rest), [docs(main, main, "7", "abc")], rest.show);
    fresh();
  }
});
caseEnd();

// One row per condition that keeps every deletion from being printed.
const NOT_READY = [
  { name: "the PR is not merged yet", cli: { [S.nextStep]: step("merge_to_main") } },
  { name: "the approval is missing", cli: { [S.nextStep]: step("user_verification") } },
  { name: "the worktree belongs to the session-downstream", cli: { [S.nextStep]: step("workflow-aborted", "done") } },
  { name: "the step cannot be read", cli: { [S.nextStep]: 1 }, action: "blocked" },
  { name: "tracked files are not committed", cli: { [S.unstaged]: [{ stdout: "src/a b.js\n", exit: 1 }] }, shows: "src/a b.js" },
  { name: "the uncommitted check was misused", cli: { [S.unstaged]: 2 } },
  { name: "the uncommitted check failed", cli: { [S.unstaged]: 3 } },
  { name: "the PR cannot be read", cli: { [S.prState]: "PR_STATE=UNKNOWN\nPR_NUMBER=\n" } },
  { name: "pr-state fails", cli: { [S.prState]: 1 }, action: "blocked" },
  { name: "the PR is still open", cli: { [S.prState]: "PR_STATE=OPEN\nPR_NUMBER=7\n" } },
  { name: "the PR was closed unmerged", cli: { [S.prState]: "PR_STATE=CLOSED\nPR_NUMBER=7\n" } },
  { name: "gh is not installed", o: { env: F.NO_GH } },
  { name: "the main worktree is the current one", o: { cwd: () => X.repo.main } },
  { name: "git fails", o: { gitFail: "rev-parse" }, action: "blocked" },
];
caseBegin("worktree-end: each missing condition stops before the backup", "skills/worktree-end/scripts/worktree-end-driver.js");
for (const c of NOT_READY) {
  test(`worktree-end: nothing is removed when ${c.name}`, () => {
    const o = { ...c.o, ...(c.o && c.o.cwd ? { cwd: c.o.cwd() } : {}) };
    const { sid, r } = begin(c.cli, o);
    expectHalt(E, r, c.action || "stop");
    if (c.shows) assert.ok(r.lines.some((l) => l.includes(c.shows)), r.show);
    E.cli(BASE);
    for (const [point, result] of [["backup", "copied"], ["remove", "removed"], ["leftover", "removed"]]) expectHalt(E, call(point, sid, { result }), "blocked");
  });
}
test("worktree-end: the off marker of the session skips the uncommitted check", () => {
  for (const kind of ["workflow", "worktree"]) {
    E.cli({ ...BASE, [S.unstaged]: 1 });
    E.W.gh.setSpec({ rules: [{ match: "^--version" }], fallback: { exit: 1 } });
    const sid = E.W.session("cleanup");
    fs.writeFileSync(path.join(E.W.stateDir, `${sid}.${kind}-off`), "");
    expectList(call("start", sid), [PASS]);
  }
});
caseEnd();

caseBegin("worktree-end: the backup result decides whether anything is removed", "skills/worktree-end/scripts/worktree-end-driver.js");
test("worktree-end: a failed backup pass stops", () => {
  const first = begin();
  expectHalt(E, call("backup", first.sid, { result: "failed" }));
  expectHalt(E, call("backup", first.sid, { result: "copied" }), "blocked");
  const second = begin();
  assert.ok(!deletes(call("backup", second.sid, { result: "dry_run_complete" })));
  expectHalt(E, call("backup", second.sid, { result: "failed" }));
  expectHalt(E, call("remove", second.sid, { result: "removed" }), "blocked");
});
test("worktree-end: an empty or a partial backup goes on", () => {
  for (const [result, o] of [["skipped", {}], ["partial", { input: { summary: "2 files / 1.0 KB; 1 issue(s)" } }]]) {
    const { sid } = begin();
    call("backup", sid, { result: "dry_run_complete" });
    expectList(call("backup", sid, { result, ...o }), [...captured("<sid>"), ...toRemove("<sid>")]);
  }
  const { sid } = begin();
  call("backup", sid, { result: "dry_run_complete" });
  expectHalt(E, call("backup", sid, { result: "partial" }), "blocked");
});
test("worktree-end: files that were not preserved are the user's decision", () => {
  for (const over of [{}, ABORTED]) {
    for (const answer of ["done", "abort"]) {
      const { sid } = begin(over);
      call("backup", sid, { result: "dry_run_complete" });
      const warn = call("backup", sid, { result: "partial", ...LOSS });
      assert.ok(["ask_user", "judge"].includes(warn.kv.ACTION), warn.show);
      assert.deepStrictEqual(warn.cmds, []);
      expectHalt(E, call("remove", sid, { result: "removed" }), "blocked");
      const next = call("rescue", sid, { result: answer });
      if (answer === "abort") expectHalt(E, next);
      else expectList(next, [...(over === ABORTED ? [] : captured("<sid>")), ...toRemove("<sid>")]);
    }
  }
});
caseEnd();

caseBegin("worktree-end: the environment is captured for the right session and commit", "skills/worktree-end/scripts/worktree-end-driver.js");
// #3197: the driver is always given --session, so the session of the notes never replaces it.
for (const c of [
  { name: "name its session-upstream", line: "Session-ID: sid-other\r", ancestors: ["sid-other"] },
  { name: "name an unrelated session", line: "Session-ID: sid-other\r", ancestors: [] },
  { name: "name no session", line: "Session-ID:", ancestors: [] },
]) {
  test(`worktree-end: the session it was called with is used when the worktree notes ${c.name}`, () => {
    const notes = path.join(X.repo.wt, "WORKTREE_NOTES.md");
    fs.writeFileSync(notes, `# Notes\n${c.line}\n`);
    try {
      const { sid } = begin();
      const file = path.join(E.W.stateDir, `${sid}.json`);
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), previous_session_ids: c.ancestors }));
      call("backup", sid, { result: "dry_run_complete" });
      expectList(call("backup", sid, { result: "copied" }), [...captured("<sid>"), ...toRemove("<sid>")]);
    } finally {
      fs.rmSync(notes);
    }
  });
}
test("worktree-end: only a bootstrap delivery passes its own commit", () => {
  const head = E.W.git(X.repo.wt, "rev-parse", "HEAD").trim();
  const argv = (sid) => [X.repo.wt, "example/widget", `${X.repo.main}/.worktree-backup/${X.repo.branch}`, sid].map(H.norm);
  const boot = backedUp({ [S.prState]: "PR_STATE=NONE\nPR_NUMBER=\n", [CAPTURE]: "" });
  assert.deepStrictEqual(runCapture(boot.r), { argv: argv(boot.sid), env: { BOOTSTRAP_MODE: "1", BOOTSTRAP_COMMIT_SHA: head } });
  const [first, ...others] = flow(boot.r);
  assert.match(first, /^RUN .*capture-env\.sh/);
  assert.deepStrictEqual(others.map((c, i) => (i ? c : c.replace(/^\S+ /, ""))), [captured("<sid>")[1], ...toRemove("<sid>")]);
  const plain = backedUp({ [CAPTURE]: "" });
  assert.deepStrictEqual(runCapture(plain.r), { argv: argv(plain.sid), env: {} });
});
caseEnd();

caseBegin("worktree-end: the branch is deleted only when the worktree is gone", "skills/worktree-end/scripts/worktree-end-driver.js");
test("worktree-end: a worktree that is still there keeps its branch", () => {
  for (const over of [{}, ABORTED]) {
    const { sid } = backedUp(over);
    envFile(sid);
    keepsBranch(call("remove", sid, { result: "removed", cwd: X.repo.main }));
  }
});
test("worktree-end: a failed removal is tried once more on the leftover only", () => {
  for (const [over, del, tail] of [[{}, BRANCH, TAIL], [ABORTED, SAFE_BRANCH, ABORT_TAIL]]) {
    for (const result of ["removed", "refused", "removed but registered"]) {
      const { sid } = backedUp(over);
      envFile(sid);
      const failed = call("remove", sid, { result: "failed", cwd: X.repo.main });
      expectList(failed, [PRUNE, "RUN hooks/cleanup-orphan-dir.js --force-if-not-registered --expect-main-root <main> <wt>"]);
      if (result === "removed") E.W.git(X.repo.main, "worktree", "remove", "--force", X.repo.wt);
      const next = call("leftover", sid, { result: result.split(" ")[0], cwd: X.repo.main });
      if (result === "removed") { expectList(next, [del, ...tail]); fresh(); continue; }
      keepsBranch(next);
      assert.doesNotMatch(next.runs.join("\n"), /worktree remove/, next.show);
      if (result !== "refused") continue;
      expectList(next, tail);
      assert.ok(handsOff(next, "/sweep-worktrees"), next.show);
    }
  }
});
caseEnd();

caseBegin("worktree-end: a refused step of the cascade has one recovery", "skills/worktree-end/scripts/worktree-end-driver.js");
test("worktree-end: a refused step of the cascade has one recovery", () => {
  const { sid, main, r } = removed();
  expectList(r, [PRUNE, ORPHAN, BRANCH, ...TAIL]);
  const forced = call("orphan", sid, { result: "not-empty", ...main });
  expectList(forced, ["hooks/cleanup-orphan-dir.js --repo <main> --force-if-not-registered <task>", BRANCH, ...TAIL]);
  const twice = call("orphan", sid, { result: "not-empty", ...main });
  assert.doesNotMatch(twice.runs.join("\n"), /cleanup-orphan-dir/, twice.show);
  const pull = call("pull", sid, { result: "failed", ...main });
  // A pop without its own push would take another session's entry; a second pull failure still restores it.
  expectList(pull, ["RUN WORKTREE_END_SKILL=1 git -C <main> stash push", `RUN_CONTINUE ${PULL}`, "WORKTREE_END_SKILL=1 git -C <main> stash pop", ...END]);
  const again = call("pull", sid, { result: "failed", ...main });
  assert.doesNotMatch(again.runs.join("\n"), /stash|pull/, again.show);
  fresh();
});
test("worktree-end: only a sibling repository with a merged PR is documented", () => {
  const sibling = E.W.repo("sib main");
  const landed = path.join(E.W.tmp, "sib wt", "landed");
  E.W.git(sibling, "worktree", "add", "-q", "-b", X.repo.branch, landed);
  const entry = (pr, sha, dir = landed) => ({ repo: "example/landed", worktree_path: H.fwd(dir), pr_number: pr, merge_sha: sha });
  const SIBLING_REPOS_JSON = JSON.stringify([entry("", "def"), entry("8", "def"), entry("9", "")]);
  const { r, main } = removed({}, { NOTES_BACKUP_PATH: NOTES, SIBLING_REPOS_JSON });
  assert.deepStrictEqual(dispatched(r), [docs(main.cwd, main.cwd, "7", "abc"), docs(sibling, landed, "8", "def")], r.show);
  fresh();
});
caseEnd();

caseBegin("worktree-end: an aborted session keeps unmerged work", "skills/worktree-end/scripts/worktree-end-driver.js");
test("worktree-end: an aborted session keeps unmerged work", () => {
  const { sid, r } = begin({ ...ABORTED, [S.prState]: 1 });
  // Uncommitted changes make the first command fail, and no backup starts then.
  expectList(r, ["RUN skills/worktree-end/scripts/abort-branch.sh --session <sid>", PASS]);
  expectBackup(r, "dry_run", false);
  assert.strictEqual(E.calls(S.prState).length, 0);
  call("backup", sid, { result: "dry_run_complete" });
  const leave = call("backup", sid, { result: "copied" });
  expectList(leave, toRemove("<sid>"));
  leaves(leave);
  envFile(sid, { NOTES_BACKUP_PATH: NOTES });
  E.W.git(X.repo.main, "worktree", "remove", "--force", X.repo.wt);
  const rest = call("remove", sid, { result: "removed", cwd: X.repo.main });
  expectList(rest, [PRUNE, ORPHAN, SAFE_BRANCH, ...ABORT_TAIL]);
  assert.ok(!/branch -D|issue-close/.test(rest.out), rest.show);
  assert.ok(!E.commands(rest).some((c) => c.includes("--next")), "after an abort cleanup is not the current step");
  fresh();
});
caseEnd();
