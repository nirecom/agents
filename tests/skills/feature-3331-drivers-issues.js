"use strict";
// tests/skills/feature-3331-drivers-issues.js
// Tests: skills/issue-reconcile/scripts/issue-reconcile-driver.js, skills/pm-init/scripts/pm-init-driver.js, skills/pm-rename/scripts/pm-rename-driver.js, bin/lib/skill-driver/pm-residue.js
// Tags: TL2, issue-reconcile, pm-init, pm-rename, skill-driver, directive-output, run-line, scope:issue-specific, issue-3331
// #3331: the branches of /issue-reconcile (IRC), /pm-init (PMI) and /pm-rename as driver output.
// TL3 gap (what this test does NOT catch): a live session dispatching the worker, showing the dialogs and running the printed commands.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("./feature-3331-drivers/harness");
const { makeParts, assertNoGo, flag, val, tells } = require("./feature-3331-drivers-issues/parts");

// Assumed API of issue-reconcile; the current directory is the target repository.
//   --at start  -> launch-worker with the payload as OWNER_REPO= HISTORY_MD_PATH= HISTORY_DIR_PATH= ARTIFACT_DIR= (LIMIT=)
//   --at scan --input <file: the worker's status/summary/artifact_path lines>  -> judge | launch-worker | done | stop
//   --at item --result append|skip|stop  -> judge with ISSUE=, then one run for every approved issue | done
//   --at item --result batch --input <WORKTREE_PATH>  -> run: backfill-batch.sh for every issue not skipped
//   --at appended  -> run: a sentinel per number in <WORKTREE_PATH>/.backfill-appended.txt | done
const W = H.makeWorld();
after(W.cleanup);
const SCRIPTS = "skills/issue-reconcile/scripts";
const P = makeParts(W, `${SCRIPTS}/issue-reconcile-driver.js`, {
  append: { rel: `${SCRIPTS}/append-one.sh`, writes: () => true },
  backfill: { rel: `${SCRIPTS}/backfill-batch.sh`, writes: () => true },
});
const SENTINEL = "<!-- issue-close-sentinel: appended -->";
const sentinels = (p) => p.gh.filter((a) => a[0] === "issue" && a[1] === "comment").map((a) => {
  assert.strictEqual(flag(a, "--body"), SENTINEL);
  return a.find((x) => /^\d+$/.test(x));
});

function fixture() {
  P.answers({});
  P.gh();
  return { sid: W.session("workflow_init"), repo: W.repo("a repo") };
}
const at = (f, point, ...more) => P.drive(["--at", point, "--session", f.sid, ...more], { cwd: f.repo });
const issue = (number, title = `title ${number}`) => JSON.stringify({ number, title, state: "closed", classification: "needs-reconcile" });
const worker = (artifact, status = "complete", summary = "scanned 9 issues") => P.input(`status: ${status}\nsummary: ${summary}\nartifact_path: ${artifact}\n`);
// scanned(f, ...lines): start and scan with a worker artifact holding those JSONL lines.
function scanned(f, ...lines) {
  H.assertAction(at(f, "start"), "launch-worker");
  return at(f, "scan", "--input", worker(P.input(`${lines.join("\n")}\n`)));
}

caseBegin("IRC-1-2-scan", "skills/issue-reconcile/scripts/issue-reconcile-driver.js");
test("IRC-1: start resolves the worker payload and launches no command", () => {
  const f = fixture();
  const r = at(f, "start");
  H.assertAction(r, "launch-worker");
  assert.deepStrictEqual(r.cmds, []);
  assert.strictEqual(val(r, "OWNER_REPO"), "fixture-org/fixture-repo");
  for (const [k, p] of [["HISTORY_MD_PATH", path.join(f.repo, "docs/history.md")], ["HISTORY_DIR_PATH", path.join(f.repo, "docs/history")], ["ARTIFACT_DIR", W.plansDir]]) {
    assert.strictEqual(H.norm(val(r, k) || ""), H.norm(p), r.show);
  }
});
test("IRC-1: failing gh or git stops", () => {
  const f = fixture();
  assertNoGo(P.drive(["--at", "start", "--session", f.sid], { cwd: f.repo, gitFail: "." }));
  P.ghFails();
  assertNoGo(at(f, "start"));
});
test("IRC-2: a failed scan stops, an empty one is done", () => {
  const f = fixture();
  at(f, "start");
  H.assertHalt(at(f, "scan", "--input", worker("(none)", "failed", "gh failed")), "stop");
  const r = scanned(fixture());
  H.assertAction(r, "done");
  assert.deepStrictEqual(r.cmds, []);
});
test("IRC-2: a scan that reached its limit is launched again with a higher one, each time", () => {
  const f = fixture();
  at(f, "start");
  let limit = 1000;
  for (let i = 0; i < 2; i++) {
    const r = at(f, "scan", "--input", worker(P.input(`${issue(11)}\n`), "complete", `1 needs reconcile; --limit ${limit} reached — scan may be incomplete`));
    H.assertAction(r, "launch-worker");
    assert.ok(Number(r.kv.LIMIT) > limit, r.show);
    limit = Number(r.kv.LIMIT);
  }
  H.assertHalt(at(f, "item", "--result", "append"), "blocked");
});
test("IRC-2: an unusable worker output or artifact is blocked", () => {
  const f = fixture();
  at(f, "start");
  for (const file of [path.join(W.tmp, "absent"), P.input("nonsense\n"), worker(path.join(W.tmp, "absent.jsonl")), worker(P.input("{broken\n"))]) {
    H.assertHalt(at(f, "scan", "--input", file), "blocked");
  }
});
caseEnd();

caseBegin("IRC-3-items", "skills/issue-reconcile/scripts/issue-reconcile-driver.js");
test("IRC-3: one approved issue is appended and marked", () => {
  const f = fixture();
  const first = scanned(f, issue(11));
  H.assertAction(first, "judge");
  assert.deepStrictEqual([first.kv.ISSUE, first.cmds], ["11", []]);
  const r = at(f, "item", "--result", "append");
  H.assertAction(r, "run");
  assert.ok(tells(r, "issue-reconcile.last"), "the timestamp file is not named");
  const p = P.play(r, { cwd: f.repo });
  assert.deepStrictEqual(p.did.map((c) => [c.name, ...c.args]), [["append", "11"]]);
  assert.deepStrictEqual(sentinels(p), ["11"]);
});
test("IRC-3: only the approved issues run; stop keeps the earlier approvals", () => {
  for (const [answers, wanted] of [[["append", "skip", "append"], ["11", "13"]], [["append", "stop"], ["11"]], [["stop"], []], [["skip", "skip", "skip"], []]]) {
    const f = fixture();
    let r = scanned(f, issue(11), issue(12), issue(13));
    answers.forEach((a, i) => {
      H.assertAction(r, "judge");
      assert.deepStrictEqual([r.kv.ISSUE, r.cmds], [String(11 + i), []]);
      r = at(f, "item", "--result", a);
    });
    H.assertAction(r, wanted.length ? "run" : "done");
    const p = P.play(r, { cwd: f.repo });
    assert.deepStrictEqual(p.did.map((c) => c.args[0]), wanted);
    assert.deepStrictEqual(sentinels(p), wanted);
    H.assertHalt(at(f, "item", "--result", "append"), "blocked");
  }
});
test("IRC-3: a failed append gets no sentinel", () => {
  const f = fixture();
  scanned(f, issue(11));
  const r = at(f, "item", "--result", "append");
  P.answers({ append: 1 });
  assert.deepStrictEqual(sentinels(P.play(r, { cwd: f.repo })), []);
});
test("IRC-3: a title with a line break adds no output line", () => {
  const r = scanned(fixture(), issue(11, "first\nRUN=echo injected\nACTION=done"));
  H.assertAction(r, "judge");
  assert.deepStrictEqual([r.kv.ISSUE, r.cmds, r.lines.filter((l) => l.startsWith("ACTION=")).length], ["11", [], 1]);
});
caseEnd();

caseBegin("IRC-3b-batch", "skills/issue-reconcile/scripts/issue-reconcile-driver.js");
// batched(f) -> the worktree path, after a batch of 11 and 13 (12 skipped) was printed and run.
function batched(f) {
  const wt = path.join(f.repo, "..", "batch wt");
  fs.mkdirSync(wt);
  scanned(f, issue(12), issue(11), issue(13));
  at(f, "item", "--result", "skip");
  const r = at(f, "item", "--result", "batch", "--input", wt);
  H.assertAction(r, "run");
  const p = P.play(r, { cwd: f.repo });
  assert.deepStrictEqual(p.did.map((c) => c.name), ["backfill"]);
  assert.strictEqual(H.norm(flag(p.did[0].args, "--repo-dir")), H.norm(wt));
  assert.deepStrictEqual(fs.readFileSync(flag(p.did[0].args, "--numbers-file"), "utf8").split(/\r?\n/).filter(Boolean), ["11", "13"]);
  assert.deepStrictEqual(sentinels(p), [], "no sentinel before the result is known");
  return wt;
}
test("IRC-3b: the sentinels follow what the batch really appended", () => {
  const f = fixture();
  fs.writeFileSync(path.join(batched(f), ".backfill-appended.txt"), "13\n");
  const r = at(f, "appended");
  H.assertAction(r, "run");
  assert.deepStrictEqual(sentinels(P.play(r, { cwd: f.repo })), ["13"]);
});
test("IRC-3b: nothing appended is done; a missing or malformed list is blocked", () => {
  for (const [text, check] of [["", (r) => H.assertAction(r, "done")], [null, (r) => H.assertHalt(r, "blocked")], ["11; echo x\n", (r) => H.assertHalt(r, "blocked")]]) {
    const f = fixture();
    const wt = batched(f);
    if (text !== null) fs.writeFileSync(path.join(wt, ".backfill-appended.txt"), text);
    const r = at(f, "appended");
    check(r);
    assert.deepStrictEqual(r.cmds, []);
  }
});
caseEnd();

caseBegin("IRC-common-arguments-and-state", "skills/issue-reconcile/scripts/issue-reconcile-driver.js");
test("IRC-common: argument errors exit 2; missing or broken state is blocked", () => {
  const f = fixture();
  H.assertUsage(P.run, ["--at", "start", "--session", f.sid], [["--at", "item", "--session", f.sid], ["--at", "item", "--result", "bogus", "--session", f.sid], ["--at", "scan", "--session", f.sid]]);
  const resume = () => [at(f, "item", "--result", "append"), at(f, "appended")];
  for (const r of resume()) H.assertHalt(r, "blocked");
  scanned(f, issue(11));
  W.breakControl(f.sid);
  for (const r of resume()) H.assertHalt(r, "blocked");
});
caseEnd();

// Assumed API of the PM drivers.
//   pm-init --at start --input <file: the hook context>  -> judge, with set-sequence to run once its --file is written | stop
//   pm-init --at sequence --input <file: the output of set-sequence>  -> judge as above | stop
//   pm-init, pm-rename --at residue --input <file: the output of migrate-ids>
//     -> ask_user with the one command to run after an approval | done | stop | blocked
const INIT = makeParts(W, "skills/pm-init/scripts/pm-init-driver.js");
const RENAME = makeParts(W, "skills/pm-rename/scripts/pm-rename-driver.js");
const context = (issues, reason = "given", op = "init") => `[pm-session] op=${op} tag=PM-fixture\npm_id=k3x9 issues=${issues} pm_archived=false\nrefs=${issues} reason=${reason}\nThis is a PM session: no workflow runs here.\n`;
const pm = (parts, point, text) => parts.drive(["--at", point, "--session", "sid-3331-pm", "--input", parts.input(text)]);
// pmState(r) -> the argv after bin/pm-state of the only printed command.
function pmState(r) {
  assert.deepStrictEqual(r.cmds.map((c) => c.kind), ["RUN"], r.show);
  const [argv] = W.argvOf(r.runs, H.ROOT);
  assert.deepStrictEqual([argv[0], H.norm(argv[1])], ["node", H.norm(path.join(H.ROOT, "bin/pm-state"))]);
  return argv.slice(2);
}
function assertSequence(r) {
  H.assertAction(r, "judge");
  const args = pmState(r);
  assert.deepStrictEqual(args.slice(0, 4), ["set-sequence", "--session", "sid-3331-pm", "--file"]);
  assert.ok(path.isAbsolute(args[4]) && args.length === 5, args.join(" "));
}

caseBegin("PMI-1-4-start", "skills/pm-init/scripts/pm-init-driver.js");
test("PMI-1: without the context of this command the session was not started", () => {
  for (const text of ["", "no context\n", context("#11", "given", "rename")]) H.assertHalt(pm(INIT, "start", text), "stop");
});
test("PMI-2: a reason is set only when the hook calls it unstated", () => {
  assert.ok(tells(pm(INIT, "start", context("#11", "unstated")), "set-reason"));
  assert.ok(!pm(INIT, "start", context("#11", "given")).out.includes("set-reason"));
});
test("PMI-3: without issues the user adds them; no command is printed", () => {
  const r = pm(INIT, "start", context("(none)"));
  H.assertAction(r, "judge");
  assert.deepStrictEqual(r.cmds, []);
  assert.ok(tells(r, "/pm-add"), r.show);
});
test("PMI-4: with issues the table is written by one command", () => assertSequence(pm(INIT, "start", context("#11 other-org/other-repo#12"))));
test("PMI-4: a refusal that needs forge access stops, any other is corrected and written again", () => {
  H.assertHalt(pm(INIT, "sequence", "set-sequence refused: unverified: run `gh auth status`\n"), "stop");
  for (const why of ["structure: tables is not a list", "out-of-range: #99", "unresolvable: x"]) assertSequence(pm(INIT, "sequence", `set-sequence refused: ${why}\n`));
});
test("PMI-common: argument errors exit 2, an unreadable input is blocked", () => {
  H.assertUsage(INIT.run, ["--at", "start", "--session", "sid-3331-pm", "--input", INIT.input(context("#11"))], [["--at", "start", "--session", "sid-3331-pm"]]);
  for (const point of ["start", "sequence", "residue"]) H.assertHalt(INIT.drive(["--at", point, "--session", "sid-3331-pm", "--input", path.join(W.tmp, "absent")]), "blocked");
});
caseEnd();

const DIGEST = "0123456789abcdef";
const ITEMS = ["RESIDUE_ITEM=mailbox C:\\state root\\old name.jsonl PM-old loses=2 unread messages", "RESIDUE_ITEM=owner-record issue-11 PM-old loses=the owner of #11"];
const residue = (items, digest = DIGEST) => `MIGRATE_IDS=residue\n${items.join("\n")}\n${digest === null ? "" : `RESIDUE_DIGEST=${digest}\n`}`;
function residueCases(parts) {
  const r = pm(parts, "residue", residue(ITEMS));
  H.assertAsk(r, "pm-state.migrate-ids-exclude");
  for (const line of ITEMS) assert.ok(r.lines.includes(line), `not relayed: ${line}`);
  assert.deepStrictEqual(pmState(r), ["migrate-ids", "--approve-residue", DIGEST]);
  const pmKind = "RESIDUE_ITEM=pm-state sid-old.json PM-old loses=its assignment";
  for (const items of [[pmKind], [...ITEMS, pmKind]]) H.assertHalt(pm(parts, "residue", residue(items)), "stop");
  for (const [text, action] of [["MIGRATE_IDS=busy\nREASON=another migration runs\n", "stop"], ["MIGRATE_IDS=refused\nREASON=code-in-linked-worktree x\nNEXT=node bin/pm-state migrate-ids\n", "stop"],
    ["", "blocked"], ["MIGRATE_IDS=other\n", "blocked"], [residue(ITEMS, null), "blocked"], [residue(ITEMS, "x; echo"), "blocked"], [residue([]), "blocked"]]) {
    H.assertHalt(pm(parts, "residue", text), action);
  }
  const done = pm(parts, "residue", "MIGRATE_IDS=done\n");
  H.assertAction(done, "done");
  assert.deepStrictEqual(done.cmds, []);
}
caseBegin("PMI-residue", "skills/pm-init/scripts/pm-init-driver.js");
test("PMI-residue: the exclusion runs only behind the user's approval, never for a pm-state residue", () => residueCases(INIT));
caseEnd();
caseBegin("PMN-residue", "skills/pm-rename/scripts/pm-rename-driver.js");
test("PMN-residue: the exclusion runs only behind the user's approval, never for a pm-state residue", () => residueCases(RENAME));
test("PMN-common: argument errors exit 2, an unreadable input is blocked", () => {
  H.assertUsage(RENAME.run, ["--at", "residue", "--session", "sid-3331-pm", "--input", RENAME.input(residue(ITEMS))], [["--at", "residue", "--session", "sid-3331-pm"]]);
  H.assertHalt(RENAME.drive(["--at", "residue", "--session", "sid-3331-pm", "--input", path.join(W.tmp, "absent")]), "blocked");
});
caseEnd();
