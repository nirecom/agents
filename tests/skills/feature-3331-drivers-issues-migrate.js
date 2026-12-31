"use strict";
// tests/skills/feature-3331-drivers-issues-migrate.js
// Tests: skills/migrate-issues/scripts/migrate-issues-driver.js, bin/lib/skill-driver/migrate-target.js
// Tags: TL2, migrate-issues, skill-driver, directive-output, run-line, irreversible-gate, scope:issue-specific, issue-3331
// #3331: the branches of /migrate-issues (MI) as driver output; no live stage may be printed ahead of its gate.
// TL3 gap (what this test does NOT catch): real issues created by the canary stages, and a live session showing the gates.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const H = require("./feature-3331-drivers/harness");
const { makeStubGh } = require("../lib/gh-scripted-stub");
const { makeParts, assertNoGo, tells } = require("./feature-3331-drivers-issues/parts");

// Assumed API. The driver itself runs needs.js and preview-and-capture.sh, which change nothing.
//   --at start --input <json {root, host, from: "migrate", dry_run}>  -> ask_user (target), or from /migrate as `target yes`
//   --at target --result yes|no  -> ask_user (self-migration or dry-run gate) | done | stop; no asks for the path again
//   --at self --result proceed|abort  -> ask_user (dry-run gate) | stop
//   --at gate --result proceed|abort  -> run: the first live stage | stop
//   --at stage --result proceed|abort|failed  -> run: up to the next gated stage | done | stop
const W = H.makeWorld();
after(W.cleanup);
const SCRIPTS = "skills/migrate-issues/scripts";
const P = makeParts(W, `${SCRIPTS}/migrate-issues-driver.js`, {
  needs: { rel: `${SCRIPTS}/needs.js`, writes: () => false },
  preview: { rel: `${SCRIPTS}/preview-and-capture.sh`, writes: () => false },
  orchestrate: { rel: "bin/github-issues/migration/orchestrate.sh", writes: () => true },
});
const glab = makeStubGh(path.join(W.tmp, "glab"), {}, "glab");
const PATH = `${glab.bin}${path.delimiter}${W.gh.env.PATH}`;

const STAGES = ["--from-step 1 --stage canary-1", "--from-step 2 --stage canary-2", "--from-step 2 --stage full",
  "--from-step 3 --stage canary-1", "--from-step 3 --stage canary-2", "--from-step 3 --stage full", "--from-step 4"];
// One output per gate: a stage without a gate comes with the stage after it.
const OUTPUTS = [[0], [1], [2, 3], [4], [5, 6]].map((o) => o.map((i) => STAGES[i]));
const preview = (self = 0) => `export MIGRATE_ACK_UP_TO_ISSUE_N=42\nexport MIGRATE_ACK_SELF_COUNT_AT_ACK=3\nexport MIGRATE_SELF_REPO_DETECTED=${self}\n`;
const PREVIEW = { stdout: preview(), stderr: "[dry-run] fixture preview of 9 issues\n" };

function fixture(o = {}) {
  P.gh();
  const set = (s) => P.answers(Object.assign({ needs: 10, preview: PREVIEW }, s));
  set(o);
  const repo = W.repo("a repo");
  W.git(repo, "remote", "add", "origin", "https://github.com/fixture-org/fixture-repo.git");
  return { repo, set, sid: W.session("workflow_init") };
}
const at = (f, point, result, input) => P.drive(["--at", point, "--session", f.sid, ...(result ? ["--result", result] : []), ...(input ? ["--input", P.input(input)] : [])], { cwd: W.neutral, env: { PATH } });
const start = (f, more) => at(f, "start", null, Object.assign({ root: f.repo, host: "github" }, more));
const migrate = (f, more) => start(f, Object.assign({ from: "migrate" }, more));
const names = (r) => r.did.map((c) => c.name);
// played(f, r) -> the stage arguments of each orchestrate.sh call, checked for the target and the acknowledged values.
function played(f, r) {
  H.assertAction(r, "run");
  return P.play(r, { cwd: W.neutral, env: { PATH } }).did.map((c) => {
    assert.strictEqual(c.name, "orchestrate");
    assert.strictEqual(H.norm(c.args[0]), H.norm(f.repo));
    assert.deepStrictEqual([c.env.MIGRATE_ACK_EXISTING_ISSUES, c.env.MIGRATE_ACK_UP_TO_ISSUE_N, c.env.MIGRATE_ACK_SELF_COUNT_AT_ACK], ["1", "42", "3"]);
    return c.args.slice(1).join(" ");
  });
}
function assertAskOnly(r, source) {
  H.assertAsk(r, source);
  assert.deepStrictEqual(r.cmds, [], "a command was printed before the answer");
  assert.ok(!r.out.includes("orchestrate.sh"), r.show);
}

caseBegin("MI-1-target", "skills/migrate-issues/scripts/migrate-issues-driver.js");
test("MI-1: alone, the target is confirmed before the preview; from /migrate it is not asked", () => {
  const f = fixture();
  const r = start(f);
  assertAskOnly(r, "migrate-issues.target-confirm");
  assert.ok(!names(r).includes("preview"));
  const yes = at(f, "target", "yes");
  assertAskOnly(yes, "migrate-issues.dry-run-gate");
  assert.deepStrictEqual(yes.did.filter((c) => c.name === "preview").map((c) => H.norm(c.args[0])), [H.norm(f.repo)]);
  const from = migrate(fixture());
  assertAskOnly(from, "migrate-issues.dry-run-gate");
  assert.ok(names(from).includes("preview"));
});
test("MI-1: a refused target is not previewed, and leads to no stage", () => {
  const f = fixture();
  start(f);
  const r = at(f, "target", "no");
  assert.strictEqual(r.code, 0, r.show);
  assert.ok(r.kv.ACTION && !["run", "done"].includes(r.kv.ACTION), r.show);
  assert.deepStrictEqual([r.cmds, names(r).includes("preview")], [[], false]);
  H.assertHalt(at(f, "gate", "proceed"), "blocked");
});
test("MI-1: a migrated repository is done without a preview; an unreadable setting stops", () => {
  const r = migrate(fixture({ needs: 0 }));
  H.assertAction(r, "done");
  assert.deepStrictEqual([r.cmds, names(r).includes("preview")], [[], false]);
  assertNoGo(migrate(fixture({ needs: 1 })));
});
test("MI-preflight: missing forge access stops before the preview", () => {
  const f = fixture();
  P.gh([{ match: "^auth status", stdout: "github.com\n  Token scopes: 'gist', 'repo'\n" }]);
  assertNoGo(migrate(f));
  P.ghFails();
  for (const host of ["github", "gitlab"]) {
    const r = migrate(f, { host });
    assertNoGo(r);
    assert.ok(!names(r).includes("preview"));
  }
});
caseEnd();

caseBegin("MI-2-3-preview-and-gate", "skills/migrate-issues/scripts/migrate-issues-driver.js");
test("MI-2: the agents repository itself needs its own confirmation", () => {
  const own = { preview: { stdout: preview(1), stderr: "WARNING: SELF_REPO_DETECTED\n" } };
  const f = fixture(own);
  assertAskOnly(migrate(f), "migrate-issues.self-migration");
  H.assertHalt(at(f, "gate", "proceed"), "blocked");
  assertAskOnly(at(f, "self", "proceed"), "migrate-issues.dry-run-gate");
  assert.deepStrictEqual(played(f, at(f, "gate", "proceed")), OUTPUTS[0]);
  const g = fixture(own);
  migrate(g);
  H.assertHalt(at(g, "self", "abort"), "stop");
  H.assertHalt(at(g, "gate", "proceed"), "blocked");
});
test("MI-2: a failed or incomplete preview stops", () => {
  const line = (n) => preview().split("\n").filter((l) => !l.includes(n)).join("\n");
  for (const p of [{ exit: 1, stdout: preview(), stderr: "fixture" }, { stdout: "" }, { stdout: line("UP_TO") }, { stdout: line("SELF_COUNT") }, { stdout: line("DETECTED") },
    { stdout: preview().replace("42", "$(x)") }]) {
    assertNoGo(migrate(fixture({ preview: p })));
  }
});
test("MI-3: a dry run reports the preview and never reaches a stage", () => {
  const f = fixture();
  const r = migrate(f, { dry_run: true });
  H.assertAction(r, "done");
  assert.deepStrictEqual(r.cmds, []);
  assert.ok(`${r.out}${r.err}`.includes("fixture preview of 9 issues"), r.show);
  H.assertHalt(at(f, "gate", "proceed"), "blocked");
});
test("MI-3: existing issues change the question of the gate", () => {
  const warned = migrate(fixture({ preview: { stdout: preview(), stderr: `${PREVIEW.stderr}WARNING: Target repo already has issues (latest seen: #42).\n` } }));
  H.assertAsk(warned, "migrate-issues.dry-run-gate");
  assert.notStrictEqual(warned.kv.QUESTION, migrate(fixture()).kv.QUESTION);
});
test("MI-3: an aborted gate stops for good", () => {
  const f = fixture();
  migrate(f);
  H.assertHalt(at(f, "gate", "abort"), "stop");
  for (const p of ["gate", "stage"]) H.assertHalt(at(f, p, "proceed"), "blocked");
});
caseEnd();

caseBegin("MI-4-10-stages", "skills/migrate-issues/scripts/migrate-issues-driver.js");
test("MI-4..10: the 7 stages come in order, none printed past a gate that is still open", () => {
  const f = fixture();
  migrate(f);
  OUTPUTS.forEach((wanted, i) => {
    const r = at(f, i === 0 ? "gate" : "stage", "proceed");
    assert.deepStrictEqual(played(f, r), wanted);
    assert.deepStrictEqual([...new Set(r.cmds.map((c) => c.kind))], ["RUN"]);
    assert.strictEqual(tells(r, "migrate-issues.stage-gate"), i < OUTPUTS.length - 1, r.show);
  });
  const end = at(f, "stage", "proceed");
  H.assertAction(end, "done");
  assert.deepStrictEqual(end.cmds, []);
});
test("MI-4..10: a failing stage holds back the ones behind it, and a gate answered twice prints no stage again", () => {
  const f = fixture();
  migrate(f);
  at(f, "gate", "proceed");
  H.assertHalt(at(f, "gate", "proceed"), "blocked");
  at(f, "stage", "proceed");
  const r = at(f, "stage", "proceed");
  f.set({ orchestrate: 1 });
  assert.deepStrictEqual(played(f, r), [STAGES[2]]);
  H.assertHalt(at(f, "stage", "failed"), "stop");
  H.assertHalt(at(f, "stage", "proceed"), "blocked");
});
test("MI-4..10: an abort at any gate stops, and goes on only through a new preview", () => {
  for (let n = 0; n < 4; n++) {
    const f = fixture();
    migrate(f);
    at(f, "gate", "proceed");
    for (let i = 0; i < n; i++) at(f, "stage", "proceed");
    H.assertHalt(at(f, "stage", "abort"), "stop");
    H.assertHalt(at(f, "stage", "proceed"), "blocked");
  }
});
caseEnd();

caseBegin("MI-common-arguments-and-state", "skills/migrate-issues/scripts/migrate-issues-driver.js");
test("MI-common: argument errors exit 2", () => {
  const good = ["--at", "start", "--session", "sid-usage", "--input", P.input({ root: W.neutral, host: "github" })];
  H.assertUsage(P.run, good, [["--at", "start", "--session", "sid-usage"], ...["target", "self", "gate", "stage"].flatMap((p) => [["--at", p, "--session", "sid-usage"], ["--at", p, "--session", "sid-usage", "--result", "bogus"]])]);
});
test("MI-common: an answer without its question, a broken state and a bad input are blocked", () => {
  const f = fixture();
  const resume = () => [["target", "yes"], ["self", "proceed"], ["gate", "proceed"], ["stage", "proceed"]].map(([p, a]) => at(f, p, a));
  for (const r of resume()) H.assertHalt(r, "blocked");
  start(f);
  H.assertHalt(at(f, "gate", "proceed"), "blocked");
  W.breakControl(f.sid);
  for (const r of resume()) H.assertHalt(r, "blocked");
  for (const text of ["{broken", "[]", JSON.stringify({ host: "github" }), JSON.stringify({ root: path.join(W.tmp, "absent"), host: "github" })]) H.assertHalt(at(f, "start", null, text), "blocked");
});
caseEnd();
