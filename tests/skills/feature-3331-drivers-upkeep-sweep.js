"use strict";
// tests/skills/feature-3331-drivers-upkeep-sweep.js
// Tests: skills/sweep/scripts/sweep-driver.js, skills/sweep-plans/scripts/sweep-plans-driver.js
// Tags: TL2, sweep, sweep-plans, skill-driver, directive-output, approval-gate, scope:issue-specific, issue-3331
// #3331: the locked-worktree fallback of /sweep (SW-2a..d) and the human gate of /sweep-plans (SP-3) as driver output.
// TL3 gap (what this test does NOT catch): a live session where the hook honours the OFF / ON sentinels, and the real approval dialog.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("./feature-3331-drivers/harness");
const { makeParts, assertNoGo, assertBadInput, flag } = require("./feature-3331-drivers-upkeep/parts");

// Assumed API.
//   sweep:       --at start --input <the stdout of /sweep-branches>  -> run | done | stop
//   sweep-plans: --at answer --result all|nothing|tokens --input <json {output, tokens?, flags?}>  -> run | stop | blocked
//                output is the stdout of pass 1, tokens the words the user typed, flags the user's own flags.
const W = H.makeWorld();
after(W.cleanup);
const P = makeParts(W, ["sweep", "sweep-plans"]);
const OFF = /^<<WORKFLOW_ENFORCE_WORKTREE_OFF: .+>>$/;
const ON = /^<<WORKFLOW_ENFORCE_WORKTREE_ON: .+>>$/;

// locked(names) -> a main repo and one dirty linked worktree per name, on branch feature/<n>.
function locked(...names) {
  const main = W.repo("main repo");
  const trees = names.map((name, i) => {
    const dir = H.fwd(path.join(path.dirname(main), name));
    W.git(main, "worktree", "add", "-q", "-b", `feature/${i}`, dir);
    fs.writeFileSync(path.join(dir, "dirty.txt"), "x");
    return { dir, branch: `feature/${i}`, line: `WORKTREE-LOCKED: branch=feature/${i} wt=${dir}` };
  });
  return { main, trees };
}
const sweep = (text, o) => P.drive("sweep", ["--at", "start", "--session", W.session("workflow_init"), "--input", P.input(text)], o);
const branches = (dir) => W.git(dir, "for-each-ref", "--format=%(refname:short)", "refs/heads/feature").split("\n").filter(Boolean);

caseBegin("SW-locked-worktrees", "skills/sweep/scripts/sweep-driver.js");
test("SW-2: no locked line needs no command", () => {
  for (const text of ["", "Deleted: feature/a\nNOTE: branch=x wt=/y\n", "INFO: worktree /a b is fresh; skipping WORKTREE-LOCKED\n"]) {
    const r = sweep(text, { cwd: W.neutral });
    H.assertAction(r, "done");
    assert.deepStrictEqual(r.cmds, []);
  }
});
test("SW-2: one locked worktree goes with its branch between the two sentinels", () => {
  const { main, trees: [t] } = locked("it's a tree");
  const r = sweep(`Kept: feature/z\n${t.line}\n`, { cwd: main });
  H.assertAction(r, "run");
  const argv = P.argv(r);
  assert.match(argv[0][1], OFF);
  assert.match(argv[3][1], ON);
  assert.deepStrictEqual(argv.map((a) => a[0]), ["echo", "git", "git", "echo"]);
  assert.strictEqual(H.norm(argv[1][argv[1].indexOf("-C") + 1]), H.norm(main));
  assert.ok(fs.existsSync(t.dir), "the driver itself removed the worktree");
  assert.deepStrictEqual(branches(main), ["feature/0"]);
  P.play(r, { cwd: W.neutral });
  assert.ok(!fs.existsSync(t.dir));
  assert.deepStrictEqual(branches(main), []);
});
test("SW-2: a failing removal does not keep the later ones; a run inside a linked worktree targets the main one", () => {
  const { main, trees } = locked("tree one", "tree two", "tree three");
  const gone = `WORKTREE-LOCKED: branch=feature/none wt=${H.fwd(path.join(W.tmp, "no such tree"))}`;
  const r = sweep([gone, trees[0].line, trees[1].line, ""].join("\r\n"), { cwd: trees[2].dir });
  P.play(r, { cwd: trees[2].dir });
  assert.deepStrictEqual(trees.map((t) => fs.existsSync(t.dir)), [false, false, true]);
  assert.deepStrictEqual(branches(main), ["feature/2"]);
});
test("SW-2d: ON comes back when every git command failed", () => {
  const { main, trees: [t] } = locked("tree");
  const out = P.play(sweep(`${t.line}\n`, { cwd: main }), { cwd: main, gitFail: "." }).out.split("\n").filter(Boolean);
  assert.match(out[0], OFF);
  assert.match(out[out.length - 1], ON);
  assert.deepStrictEqual([fs.existsSync(t.dir), branches(main)], [true, [t.branch]], "git did not fail");
});
test("SW-2: an unknown worktree path removes no worktree, only the branch", () => {
  const { main } = locked();
  W.git(main, "branch", "feature/0");
  const r = sweep("WORKTREE-LOCKED: branch=feature/0 wt=(unknown)\n", { cwd: main });
  assert.deepStrictEqual(P.argv(r).map((a) => [a[0], a.includes("worktree")]), [["echo", false], ["git", false], ["echo", false]], r.show);
  P.play(r, { cwd: main });
  assert.deepStrictEqual(branches(main), []);
});
test("SW-2b: without a main worktree the enforcement is never switched off", () => {
  const { main, trees: [t] } = locked("tree");
  H.assertHalt(sweep(`${t.line}\n`, { cwd: W.neutral }), "stop");
  H.assertHalt(sweep(`${t.line}\n`, { cwd: main, gitFail: "." }), "stop");
});
test("SW-common: argument errors exit 2, an unreadable input is blocked", () => {
  const base = ["--at", "start", "--session", "sid-usage"];
  H.assertUsage(P.runner("sweep"), [...base, "--input", P.input("")], [base, [...base, "--input", P.input(""), "--result", "ok"]]);
  H.assertHalt(P.drive("sweep", [...base, "--input", path.join(W.tmp, "absent")]), "blocked");
});
caseEnd();

const GATE = "0123456789abcdef0123456789abcdef";
const ROWS = ["alpha-1\t2\t1\t2026-01-02", "beta_2\t1\t0\t2026-01-03", "@empty\t1\t0\t2026-01-04"];
const block = (o = {}) => [
  "Deleted: gamma-cache.json", "outside-3\t1\t0\t2026-01-05", "<<<APPROVAL-GATE-SP3", `# gate-id: ${o.gate === undefined ? GATE : o.gate}`,
  "# Only the tokens below can be approved.", "token\tplan files\tuser-requested files\tnewest", ...(o.rows || ROWS), ">>>", ""].join("\n");
const FLAGS = ["--include-plan-and-user-requested", "--sweep-age-days", "45"];
const approvedFile = (sid) => path.join(W.plansDir, `${sid}-sweep-plans-approved-sessions.txt`);
const answer = (sid, result, input) => P.drive("sweep-plans", ["--at", "answer", "--session", sid, "--result", result, "--input", P.input(input)]);
const newSid = () => W.session("workflow_init");
// assertNothing(sid, r): neither a command nor an approval file.
function assertNothing(sid, r) {
  assertNoGo(r);
  assert.ok(!fs.existsSync(approvedFile(sid)), `an approval file was written\n${r.show}`);
}

caseBegin("SP-3-answers", "skills/sweep-plans/scripts/sweep-plans-driver.js");
test("SP-3: an approval writes exactly the approved tokens and prints the one gated deletion", () => {
  for (const [result, tokens, want] of [["all", undefined, ["alpha-1", "beta_2", "@empty"]], ["tokens", ["beta_2"], ["beta_2"]], ["tokens", ["@empty", "alpha-1"], ["@empty", "alpha-1"]]]) {
    const sid = newSid();
    const r = answer(sid, result, { output: block(), tokens, flags: FLAGS });
    H.assertAction(r, "run");
    const [argv, ...rest] = P.argv(r);
    assert.deepStrictEqual(rest, []);
    assert.strictEqual(H.norm(argv[1]), H.norm(path.join(H.ROOT, "bin/sweep-plans.sh")));
    assert.ok(argv.includes("--include-plan-and-user-requested"));
    assert.deepStrictEqual(["--gate-session", "--gate-id", "--sweep-age-days"].map((f) => flag(argv, f)), [sid, GATE, "45"]);
    assert.strictEqual(H.norm(flag(argv, "--approved-sessions-file")), H.norm(approvedFile(sid)));
    assert.deepStrictEqual(fs.readFileSync(approvedFile(sid), "utf8").split("\n").filter(Boolean).sort(), want.sort());
  }
});
test("SP-3: without an age the default one stays", () => {
  const r = answer(newSid(), "all", { output: block(), flags: [FLAGS[0]] });
  assert.ok(!P.argv(r)[0].includes("--sweep-age-days"), r.show);
});
test("SP-3: a refusal, no block and a bad token leave neither command nor approval", () => {
  for (const [result, input] of [
    ["nothing", { output: block() }],
    ["all", { output: "Deleted: gamma-cache.json\n" }],
    ["all", { output: "" }],
    ["all", { output: block({ rows: [] }) }],
    ["all", { output: block({ gate: "$(id)" }) }],
    ["all", { output: block({ gate: "" }) }],
    ["all", { output: block().replace(">>>\n", "") }],
    ["all", { output: block({ rows: ["../x\t1\t0\t2026-01-02"] }) }],
    ["tokens", { output: block(), tokens: ["alpha-1", "unknown"] }],
    ["tokens", { output: block(), tokens: [] }],
    ["tokens", { output: block() }],
    ...["token", "#", ">>>", "outside-3", "alpha", "alpha-1\nbeta_2", ""].map((t) => ["tokens", { output: block(), tokens: [t] }]),
  ]) {
    const sid = newSid();
    assertNothing(sid, answer(sid, result, input));
  }
});
test("SP-3: a refusal after an approval takes the approval file away", () => {
  const sid = newSid();
  answer(sid, "all", { output: block() });
  assertNothing(sid, answer(sid, "nothing", { output: block() }));
});
test("SP-3: with the real script only the approved session goes", () => {
  const sid = newSid();
  const files = ["20200101-000001-intent.md", "20200101-000002-intent.md"].map((n) => path.join(W.plansDir, n));
  for (const f of files) { fs.writeFileSync(f, "# x\n"); fs.utimesSync(f, 1e9, 1e9); }
  const first = W.spawn("bash", [H.fwd(path.join(H.ROOT, "bin/sweep-plans.sh")), ...FLAGS, "--gate-session", sid]);
  assert.ok(first.out.includes("<<<APPROVAL-GATE-SP3"), first.show);
  const r = answer(sid, "tokens", { output: first.out, tokens: ["20200101-000001"], flags: FLAGS });
  H.assertAction(r, "run");
  assert.deepStrictEqual(files.map((f) => fs.existsSync(f)), [true, true], "deleted before the approved command ran");
  P.play(r);
  assert.deepStrictEqual(files.map((f) => fs.existsSync(f)), [false, true]);
});
test("SP-common: argument errors exit 2, an unusable input is blocked", () => {
  const base = ["--at", "answer", "--session", "sid-usage"];
  const file = P.input({ output: block() });
  H.assertUsage(P.runner("sweep-plans"), [...base, "--result", "all", "--input", file], [[...base, "--input", file], [...base, "--result", "all"], [...base, "--result", "bogus", "--input", file]]);
  assertBadInput(P, (f) => P.drive("sweep-plans", [...base, "--result", "all", "--input", f]), [[], { output: 1 }, { output: block(), flags: "--x" }]);
});
caseEnd();
