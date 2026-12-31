"use strict";
// tests/skills/feature-3331-drivers-issues-tracker.js
// Tests: skills/migrate-tracker/scripts/migrate-tracker-driver.js, bin/lib/skill-driver/migrate-target.js
// Tags: TL2, migrate-tracker, skill-driver, directive-output, run-line, dry-run, scope:issue-specific, issue-3331
// #3331: the branches of /migrate-tracker (MT) as driver output; the printed commands run against recording stubs.
// TL3 gap (what this test does NOT catch): a real board on GitHub or GitLab, and a live session showing the dialogs.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const H = require("./feature-3331-drivers/harness");
const { makeStubGh } = require("../lib/gh-scripted-stub");
const { makeParts, assertNoGo, flag, tells } = require("./feature-3331-drivers-issues/parts");

// Assumed API. The driver itself runs needs.js, check-project and the flagless delete-deprecated, which only read.
//   --at start [--input <json {from: "migrate", root, host, no_push, dry_run}>]  -> ask_user, or from /migrate as `target`
//   --at target --result current|other [--input <json {repo, root?}>]  -> run | ask_user (board, field) | done | stop
//   --at board --result create|skip  -> run: labels and ensure-project | run: labels only
//   --at created --result complete|failed  -> run | ask_user (field) | stop
//   --at field --result delete|keep  -> run
const W = H.makeWorld();
after(W.cleanup);
const SCRIPTS = "skills/migrate-tracker/scripts";
const isRead = (args) => args.includes("--dry-run") || flag(args, "--step") === "check-project"
  || (flag(args, "--step") === "delete-deprecated" && !args.includes("--apply") && !args.includes("--keep"));
const P = makeParts(W, `${SCRIPTS}/migrate-tracker-driver.js`, {
  needs: { rel: `${SCRIPTS}/needs.js`, writes: () => false },
  setup: { rel: `${SCRIPTS}/run-issue-setup.sh`, writes: (args) => !isRead(args) },
});
const glab = makeStubGh(path.join(W.tmp, "glab"), {}, "glab");
const PATH = `${glab.bin}${path.delimiter}${W.gh.env.PATH}`;

const FIELD = { stdout: "DEPRECATED_FIELD=7 PVTF_fixture\n" };
// fixture({needs, board, field, steps}): exit codes and answers of the stubs; steps: more {step: exit}.
function fixture(o = {}) {
  const rule = (step, a) => ({ match: `--step ${step}\\b`, seq: [typeof a === "number" ? { exit: a } : a] });
  P.gh();
  const repo = W.repo("a repo");
  W.git(repo, "remote", "add", "origin", "https://github.com/fixture-org/fixture-repo.git");
  const set = (s) => P.answers({
    needs: s.needs === undefined ? 10 : s.needs,
    setup: [...Object.entries(s.steps || {}).map(([k, v]) => rule(k, v)), rule("check-project", s.board || 0),
      { match: "--step delete-deprecated.* --(apply|keep)", seq: [{}] }, rule("delete-deprecated", s.field || { stdout: "ABSENT=pm\n" })],
  });
  set(o);
  return { repo, set, sid: W.session("workflow_init") };
}
const at = (f, point, result, input) => P.drive(["--at", point, "--session", f.sid, ...(result ? ["--result", result] : []), ...(input ? ["--input", P.input(input)] : [])], { cwd: f.repo, env: { PATH } });
const migrate = (f, more) => at(f, "start", null, Object.assign({ from: "migrate", root: f.repo, host: "github" }, more));
// played(f, r) -> the run-issue-setup calls of the printed commands; each names the target.
function played(f, r, root = f.repo) {
  H.assertAction(r, "run");
  const did = P.play(r, { cwd: W.neutral, env: { PATH } }).did;
  for (const c of did) {
    assert.strictEqual(c.name, "setup");
    assert.strictEqual(flag(c.args, "--repo"), "fixture-org/fixture-repo");
    if (root) assert.strictEqual(H.norm(flag(c.args, "--root") || ""), H.norm(root), c.args.join(" "));
    else assert.ok(!c.args.includes("--root"), c.args.join(" "));
  }
  return did.map((c) => c.args);
}
// steps(calls): the step names; a delete-deprecated that changes nothing may be printed or not.
const steps = (calls, dryRun = false) => calls.filter((a) => dryRun || !isRead(a)).map((a) => flag(a, "--step") + (a.includes("--apply") ? " --apply" : "") + (a.includes("--keep") ? " --keep" : ""));

caseBegin("MT-1-target", "skills/migrate-tracker/scripts/migrate-tracker-driver.js");
test("MT-1: a standalone start asks for the target; both answers reach the target they name", () => {
  const f = fixture();
  const r = at(f, "start");
  H.assertAsk(r, "migrate-tracker.target-select");
  assert.deepStrictEqual([r.cmds, r.did], [[], []]);
  assert.deepStrictEqual(steps(played(f, at(f, "target", "current"))), ["labels", "repair", "record-done"]);
  const other = fixture();
  at(f, "start");
  assert.deepStrictEqual(steps(played(other, at(f, "target", "other", { repo: "fixture-org/fixture-repo", root: other.repo }))), ["labels", "repair", "record-done"]);
});
test("MT-1: without a local checkout nothing is recorded, with a board or without one", () => {
  const f = fixture();
  at(f, "start");
  const target = { repo: "fixture-org/fixture-repo" };
  assert.deepStrictEqual(steps(played(f, at(f, "target", "other", target), null)), ["labels"]);
  f.set({ board: 1 });
  at(f, "start");
  H.assertAsk(at(f, "target", "other", target), "migrate-tracker.board-create");
  assert.deepStrictEqual(steps(played(f, at(f, "board", "create"), null)), ["labels", "ensure-project"]);
  f.set({});
  const r = at(f, "created", "complete");
  H.assertAction(r, "done");
  assert.deepStrictEqual(r.cmds, []);
});
test("MT-1: from /migrate with a board, all is done without a question", () => {
  const f = fixture();
  assert.deepStrictEqual(steps(played(f, migrate(f))), ["labels", "repair", "record-done"]);
  assert.deepStrictEqual(steps(played(f, migrate(f, { host: "gitlab" }))), ["labels", "repair", "record-done"]);
});
test("MT-1a: a repository already done is only repaired, and still asked about the retired field", () => {
  const f = fixture({ needs: 0 });
  assert.deepStrictEqual(steps(played(f, migrate(f))), ["repair"]);
  f.set({ needs: 0, field: FIELD });
  H.assertAsk(migrate(f), "migrate-tracker.field-delete");
  assert.deepStrictEqual(steps(played(f, at(f, "field", "keep"))), ["repair", "delete-deprecated --keep"]);
});
test("MT-1: an unknown host ends as a success naming the setting; missing access stops", () => {
  const f = fixture();
  const r = migrate(f, { host: "unknown" });
  H.assertAction(r, "done");
  assert.deepStrictEqual(r.cmds, []);
  assert.ok(tells(r, "GITLAB_HOSTNAME"), r.show);
  P.gh([{ match: "^auth status", stdout: "github.com\n  Token scopes: 'gist', 'repo'\n" }]);
  const scope = migrate(f);
  H.assertHalt(scope, "stop");
  assert.ok(tells(scope, "gh auth refresh -s project"), scope.show);
  P.ghFails();
  for (const host of ["github", "gitlab"]) H.assertHalt(migrate(f, { host }), "stop");
});
caseEnd();

caseBegin("MT-1b-field", "skills/migrate-tracker/scripts/migrate-tracker-driver.js");
for (const [answer, step] of [["delete", "delete-deprecated --apply"], ["keep", "delete-deprecated --keep"]]) {
  test(`MT-1b: the retired field is asked about before anything runs; ${answer}`, () => {
    const f = fixture({ field: FIELD });
    const r = migrate(f);
    H.assertAsk(r, "migrate-tracker.field-delete");
    assert.deepStrictEqual(r.cmds, []);
    const calls = played(f, at(f, "field", answer));
    assert.deepStrictEqual(steps(calls), ["labels", "repair", step, "record-done"]);
  });
}
caseEnd();

caseBegin("MT-4-board", "skills/migrate-tracker/scripts/migrate-tracker-driver.js");
test("MT-4: an absent board is asked about, created, and then finished like a present one", () => {
  const f = fixture({ board: 1 });
  const r = migrate(f);
  H.assertAsk(r, "migrate-tracker.board-create");
  assert.deepStrictEqual(r.cmds, []);
  assert.deepStrictEqual(steps(played(f, at(f, "board", "create"))), ["labels", "ensure-project"]);
  f.set({});
  assert.deepStrictEqual(steps(played(f, at(f, "created", "complete"))), ["repair", "record-done"]);
});
test("MT-4: the retired field of a created board is still asked about", () => {
  const f = fixture({ board: 1 });
  migrate(f);
  at(f, "board", "create");
  f.set({ field: FIELD });
  H.assertAsk(at(f, "created", "complete"), "migrate-tracker.field-delete");
  assert.deepStrictEqual(steps(played(f, at(f, "field", "delete"))), ["repair", "delete-deprecated --apply", "record-done"]);
});
test("MT-4: a skipped or failed board records nothing", () => {
  const f = fixture({ board: 1 });
  migrate(f);
  assert.deepStrictEqual(steps(played(f, at(f, "board", "skip"))), ["labels"]);
  H.assertHalt(at(f, "created", "complete"), "blocked");
  migrate(f);
  at(f, "board", "create");
  H.assertHalt(at(f, "created", "failed"), "stop");
});
caseEnd();

caseBegin("MT-5-failures-and-flags", "skills/migrate-tracker/scripts/migrate-tracker-driver.js");
test("MT-5: a failing repair, delete or label sync leaves nothing recorded", () => {
  for (const [step, wanted] of [["labels", ["labels"]], ["repair", ["labels", "repair"]], ["delete-deprecated.* --apply", ["labels", "repair", "delete-deprecated --apply"]]]) {
    const f = fixture({ field: FIELD });
    migrate(f);
    const r = at(f, "field", "delete");
    f.set({ field: FIELD, steps: { [step]: 1 } });
    assert.deepStrictEqual(steps(played(f, r)), wanted);
  }
});
test("MT-3: a check that neither finds nor misses stops before any command", () => {
  for (const o of [{ board: 2 }, { needs: 1 }, { field: { exit: 1, stdout: "REASON=fixture\n" } }]) assertNoGo(migrate(fixture(o)));
});
test("MT-5: --no-push reaches the record", () => {
  const f = fixture();
  const last = (o) => played(f, migrate(f, o)).pop();
  assert.ok(last({ no_push: true }).includes("--no-push"));
  assert.ok(!last({}).includes("--no-push"));
});
test("MT-dry-run: every step is printed as a dry run and nothing is asked", () => {
  for (const [o, wanted] of [[{ field: FIELD }, ["labels", "repair", "delete-deprecated", "record-done"]],
    [{ board: 1 }, ["labels", "ensure-project", "repair", "delete-deprecated", "record-done"]]]) {
    const f = fixture(o);
    const calls = played(f, migrate(f, { dry_run: true }));
    assert.deepStrictEqual(steps(calls, true), wanted);
    for (const a of calls) assert.ok(a.includes("--dry-run"), a.join(" "));
  }
});
caseEnd();

caseBegin("MT-common-arguments-and-state", "skills/migrate-tracker/scripts/migrate-tracker-driver.js");
test("MT-common: argument errors exit 2", () => {
  const good = ["--at", "start", "--session", "sid-usage"];
  H.assertUsage(P.run, good, ["target", "board", "created", "field"].flatMap((p) => [["--at", p, "--session", "sid-usage"], ["--at", p, "--session", "sid-usage", "--result", "bogus"]]));
});
test("MT-common: an answer to a question nobody asked, a broken state and a bad input are blocked", () => {
  const f = fixture();
  const resume = () => [["board", "create"], ["created", "complete"], ["field", "delete"], ["target", "current"]].map(([p, a]) => at(f, p, a));
  for (const r of resume()) H.assertHalt(r, "blocked");
  migrate(f);
  for (const r of resume()) H.assertHalt(r, "blocked");
  W.breakControl(f.sid);
  for (const r of resume()) H.assertHalt(r, "blocked");
  for (const text of ["{broken", "[]", JSON.stringify({ from: "migrate", root: path.join(W.tmp, "absent"), host: "github" })]) H.assertHalt(at(f, "start", null, text), "blocked");
});
test("MT-common: failing git stops the target of the current directory", () => {
  const f = fixture();
  at(f, "start");
  assertNoGo(P.drive(["--at", "target", "--result", "current", "--session", f.sid], { cwd: f.repo, gitFail: "." }));
});
caseEnd();
