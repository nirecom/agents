"use strict";
// tests/skills/feature-3331-worktree-start-driver.js
// Tests: skills/worktree-start/scripts/worktree-start-driver.js, bin/lib/skill-driver/worker-payload.js
// Tags: TL2, worktree-start, skill-driver, directive-output, run-line, worktree-reuse, scope:issue-specific, issue-3331
// #3331: the branches of /worktree-start (WS-a..WS-g of the plan) as driver output.
// TL3 gap (what this test does NOT catch):
// - a live session running the printed commands and calling EnterWorktree
// - the user being told to start the new session inside WORKTREE_PATH= when EnterWorktree does not exist
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("./feature-3331-drivers/harness");
const { make } = require("./feature-3331-worktree-start-driver/commands");

// Assumed API. The current directory is the target repository.
//   --at fit [--result fits|unfit] (--session <sid> | --headless <label>)  covers fit, name, reuse and create.
//     no --result -> judge; unfit -> stop; fits -> run, relaying the KEY=value lines of derive-worktree-name.sh.
//     The last RUN= of fits dispatches worktree-copy on a payload the driver published (a new one per call).
//   --at copy --result complete|partial|failed|confirm|abort --session <sid>  covers copy and codegraph.
//     -> enter (with WORKTREE_PATH=) | ask_user | stop. confirm and abort answer the ask_user of this point.
//     Without a session: --headless <label> --input <WORKTREE_PATH> in place of --session.
//   --at enter --result unavailable --session <sid>  -> stop with WORKTREE_PATH=, when EnterWorktree does not exist.
const DERIVE = "skills/worktree-start/scripts/derive-worktree-name.sh";
const TASK = "12-fixture-task";
const BRANCH = `feature/${TASK}`;

const W = H.makeWorld();
after(W.cleanup);
const derive = W.script("derive");
const run = W.driver("skills/worktree-start/scripts/worktree-start-driver.js", { stubs: { [DERIVE]: derive.text } });

const deriveLines = (wt) => [`TASK_NAME=${TASK}`, "BRANCH_TYPE=feature", "REPO_NAME=repo", `WORKTREE_BASE=${H.fwd(path.join(wt, "..", ".."))}`, `WORKTREE_PATH=${wt}`];

// fixture() -> a repo and a session; wt is the worktree path the name script prints for it.
function fixture() {
  const repo = W.repo("it's a repo");
  const wt = H.fwd(path.join(repo, "..", "wt base", TASK, "repo"));
  derive.set({ stdout: `${deriveLines(wt).join("\n")}\n` });
  return { repo, wt, sid: W.session("branching_complete") };
}
const fit = (f, o) => run(["--at", "fit", "--result", "fits", "--session", f.sid], Object.assign({ cwd: f.repo }, o));
const at = (f, point, result, gate = "on") => run(["--at", point, "--result", result, "--session", f.sid], { cwd: f.repo, env: { CONFIRM_WORKTREE: gate } });
const register = (f, wt = f.wt, branch = BRANCH) => W.git(f.repo, "worktree", "add", "-q", wt, "-b", branch);

const { named, tools, assertHandsOver } = make(W, run, BRANCH);
const COPY = "RUN worker-dispatch.js";

function assertCreates(r, f, sid = f.sid) {
  H.assertAction(r, "run");
  const add = named(r).slice(-2)[0];
  assert.deepStrictEqual([add.kind, add.tool, ...add.args.map((a, i) => (i === 2 ? H.norm(a) : a))],
    ["RUN", "git", "worktree", "add", H.norm(f.wt), "-b", BRANCH], r.show);
  assertHandsOver(r, f, sid);
}
function assertReuses(r, f) {
  H.assertAction(r, "run");
  assert.deepStrictEqual(tools(r), ["RUN_CONTINUE bugfix-signal", COPY], r.show);
  assertHandsOver(r, f, f.sid);
}
function assertEnters(r, f) {
  H.assertAction(r, "enter");
  assert.strictEqual(H.norm(r.kv.WORKTREE_PATH || ""), H.norm(f.wt), r.show);
}

caseBegin("WS-a-fit-and-headless", "skills/worktree-start/scripts/worktree-start-driver.js");
test("WS-a: without a judgment the driver asks for one", () => {
  const f = fixture();
  const r = run(["--at", "fit", "--session", f.sid], { cwd: f.repo });
  H.assertAction(r, "judge");
  assert.deepStrictEqual(r.cmds, []);
});
test("WS-a: a task that does not fit stops before a name is derived", () => {
  const f = fixture();
  H.assertHalt(run(["--at", "fit", "--result", "unfit", "--session", f.sid], { cwd: f.repo }), "stop");
  assert.deepStrictEqual(derive.calls(), []);
});
test("WS-a: --headless hands its label to the name script and needs no session", () => {
  const f = fixture();
  const r = run(["--at", "fit", "--result", "fits", "--headless", "it's a label"], { cwd: f.repo });
  assertCreates(r, f, null);
  assert.deepStrictEqual(derive.calls(), [["--headless", "it's a label"]]);
  assert.deepStrictEqual(tools(r), ["RUN_CONTINUE worktree-ignore-ensure", "RUN git", COPY], "no session, no bug-fix signal");
  const copied = (result) => run(["--at", "copy", "--result", result, "--headless", "it's a label", "--input", f.wt], { cwd: f.repo, env: { CONFIRM_WORKTREE: "on" } });
  assertEnters(copied("complete"), f);
  H.assertHalt(copied("failed"), "stop");
});
test("WS-a: a headless run in a session proceeds past a confirm gate that is on", () => {
  const f = fixture();
  assertCreates(run(["--at", "fit", "--result", "fits", "--session", f.sid, "--headless", "label"], { cwd: f.repo }), f);
  assertEnters(at(f, "copy", "complete", "on"), f);
});
caseEnd();

caseBegin("WS-b-reuse", "skills/worktree-start/scripts/worktree-start-driver.js");
test("WS-b: the session's own clean worktree is reused without an add, a second time as well", () => {
  const f = fixture();
  register(f);
  assertReuses(fit(f), f);
  assertReuses(fit(f), f);
  assertEnters(at(f, "copy", "complete", "off"), f);
});
test("WS-b: the registered path is recognized in another spelling", { skip: !H.WIN }, () => {
  const f = fixture();
  register(f);
  for (const spelled of [f.wt.toUpperCase(), f.wt.replace(/\//g, "\\"), f.wt.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`), `${f.wt}/`]) {
    derive.set({ stdout: `${deriveLines(spelled).join("\n")}\n` });
    assertReuses(fit(f), f);
  }
});
for (const [label, breakIt] of [
  ["on another branch", (f) => register(f, f.wt, "fix/other")],
  ["locked", (f) => { register(f); W.git(f.repo, "worktree", "lock", f.wt); }],
  ["prunable", (f) => { register(f); fs.rmSync(f.wt, { recursive: true, force: true }); }],
  ["dirty", (f) => { register(f); fs.writeFileSync(path.join(f.wt, "work.txt"), "in flight\n"); }],
]) {
  test(`WS-b: a registered worktree that is ${label} stops`, () => {
    const f = fixture();
    breakIt(f);
    H.assertHalt(fit(f), "stop");
  });
}
for (const [label, gitFail] of [["worktree list", "worktree list"], ["status", "\\bstatus\\b"]]) {
  test(`WS-b: a failing git ${label} stops and shows git's message`, () => {
    const f = fixture();
    register(f);
    const r = fit(f, { gitFail });
    H.assertHalt(r, "stop");
    assert.ok((r.out + r.err).includes(H.GIT_FAILURE), r.show);
  });
}
caseEnd();

caseBegin("WS-c-collision", "skills/worktree-start/scripts/worktree-start-driver.js");
test("WS-c: the branch checked out at another path stops", () => {
  const f = fixture();
  register(f, path.join(f.repo, "..", "elsewhere"));
  H.assertHalt(fit(f), "stop");
});
test("WS-c: an existing path without a registration stops and is left as it was", () => {
  const f = fixture();
  fs.mkdirSync(f.wt, { recursive: true });
  fs.writeFileSync(path.join(f.wt, "leftover.txt"), "keep\n");
  H.assertHalt(fit(f), "stop");
  assert.deepStrictEqual(fs.readdirSync(f.wt), ["leftover.txt"]);
});
caseEnd();

caseBegin("WS-d-create-commands", "skills/worktree-start/scripts/worktree-start-driver.js");
test("WS-d: the ignore registration may fail, the add may not, in this order", () => {
  const f = fixture();
  const r = fit(f);
  assertCreates(r, f);
  assert.deepStrictEqual(tools(r), ["RUN_CONTINUE bugfix-signal", "RUN_CONTINUE worktree-ignore-ensure", "RUN git", COPY]);
  const [signal, ignore] = named(r);
  assert.deepStrictEqual(signal.args, ["--session", f.sid]);
  assert.deepStrictEqual([ignore.args[0], H.norm(ignore.args[1])], ["--repo", H.norm(f.repo)]);
  for (const line of deriveLines(f.wt)) assert.ok(r.lines.includes(line), `not relayed: ${line}`);
});
test("WS-d: a worktree path with backslashes reaches git whole", { skip: !H.WIN }, () => {
  const f = fixture();
  derive.set({ stdout: `${deriveLines(f.wt.replace(/\//g, "\\")).join("\n")}\n` });
  assertCreates(fit(f), f);
});
test("WS-d: the driver creates, registers, dispatches and records nothing itself", () => {
  const f = fixture();
  const exclude = path.join(f.repo, ".git", "info", "exclude");
  const before = [W.workflowSteps(f.sid), fs.readFileSync(exclude, "utf8"), W.git(f.repo, "worktree", "list")];
  H.assertAction(fit(f), "run");
  H.assertAction(at(f, "copy", "complete", "off"), "enter");
  assert.deepStrictEqual([W.workflowSteps(f.sid), fs.readFileSync(exclude, "utf8"), W.git(f.repo, "worktree", "list")], before);
  assert.ok(!fs.existsSync(f.wt));
  assert.deepStrictEqual(fs.readdirSync(W.controlDir(f.sid)).filter((n) => n.endsWith(".dispatched")), []);
});
caseEnd();

caseBegin("WS-e-copy-result-by-gate", "skills/worktree-start/scripts/worktree-start-driver.js");
test("WS-e: gate proceed lets complete and partial go on, partial with a warning, and stops failed", () => {
  const f = fixture();
  fit(f);
  const complete = at(f, "copy", "complete", "off");
  const partial = at(f, "copy", "partial", "off");
  assertEnters(complete, f);
  assertEnters(partial, f);
  const warning = partial.lines.filter((l) => !complete.lines.includes(l) && /^[A-Z][A-Z0-9_]*=[^=]+$/.test(l));
  assert.ok(warning.length > 0, `a partial copy must not read like a complete one\n${partial.show}`);
  H.assertHalt(at(f, "copy", "failed", "off"), "stop");
});
for (const result of ["complete", "partial"]) {
  test(`WS-e: gate ask puts the ${result} copy to the user, who confirms or aborts`, () => {
    const f = fixture();
    fit(f);
    for (const [answer, check] of [["confirm", (r) => assertEnters(r, f)], ["abort", (r) => H.assertHalt(r, "stop")]]) {
      const asked = at(f, "copy", result, "on");
      H.assertAsk(asked, `worktree-start.copy-${result}`);
      assert.deepStrictEqual(asked.cmds, [], "nothing runs before the answer");
      check(at(f, "copy", answer, "on"));
    }
  });
}
test("WS-e: gate ask stops a failed copy without asking", () => {
  const f = fixture();
  fit(f);
  H.assertHalt(at(f, "copy", "failed", "on"), "stop");
});
test("WS-e: a confirmation nobody was asked for is refused", () => {
  const f = fixture();
  fit(f);
  H.assertHalt(at(f, "copy", "confirm", "on"), "blocked");
});
test("WS-e: a session whose step has no confirm gate is blocked", () => {
  const f = fixture();
  f.sid = W.session("push_branch");
  fit(f);
  H.assertHalt(at(f, "copy", "complete", "off"), "blocked");
});
caseEnd();

caseBegin("WS-f-name-script", "skills/worktree-start/scripts/worktree-start-driver.js");
for (const [label, answer] of [
  ["a failing name script", { exit: 1, stdout: "WORKTREE_PATH=/unused\n", stderr: "fixture derive failure" }],
  ["a missing WORKTREE_PATH=", { exit: 0, stdout: `TASK_NAME=${TASK}\nBRANCH_TYPE=feature\nREPO_NAME=repo\n`, stderr: "fixture derive failure" }],
]) {
  test(`WS-f: ${label} stops and shows its stderr`, () => {
    const f = fixture();
    derive.set(answer);
    const r = fit(f);
    H.assertHalt(r, "stop");
    assert.ok((r.out + r.err).includes("fixture derive failure"), r.show);
  });
}
test("WS-f: a failing bug-fix signal does not hold back the commands after it", () => {
  const f = fixture();
  const r = fit(f);
  assert.strictEqual(tools(r)[0], "RUN_CONTINUE bugfix-signal");
  assertCreates(r, f);
});
caseEnd();

caseBegin("WS-g-codegraph-and-enter", "skills/worktree-start/scripts/worktree-start-driver.js");
test("WS-g: the index build comes with the enter action, so its result decides nothing", () => {
  const f = fixture();
  fit(f);
  const r = at(f, "copy", "complete", "off");
  assertEnters(r, f);
  const cmds = named(r);
  assert.deepStrictEqual(cmds.map((c) => [c.kind, c.tool, ...c.args.slice(0, 2), H.norm(c.args[2])]),
    [["RUN_CONTINUE", "codegraph-lifecycle.js", "init", "--path", H.norm(f.wt)]]);
});
test("WS-g: without EnterWorktree the driver stops and names the worktree for a new session", () => {
  const f = fixture();
  fit(f);
  at(f, "copy", "complete", "off");
  const r = at(f, "enter", "unavailable");
  H.assertHalt(r, "stop");
  assert.deepStrictEqual(r.lines.filter((l) => l.startsWith("WORKTREE_PATH=")).length, 1, r.show);
  assert.strictEqual(H.norm(r.kv.WORKTREE_PATH), H.norm(f.wt));
});
caseEnd();

caseBegin("WS-common-arguments-and-state", "skills/worktree-start/scripts/worktree-start-driver.js");
test("WS-common: argument errors exit 2", () => {
  const good = ["--at", "fit", "--result", "fits", "--session", "sid-usage"];
  H.assertUsage(run, good, ["fit", "copy", "enter"].map((p) => ["--at", p, "--result", "bogus", "--session", "sid-usage"])
    .concat([["--at", "copy", "--session", "sid-usage"], ["--at", "enter", "--session", "sid-usage"]]));
});
test("WS-common: a session without driver state is blocked", () => {
  const f = fixture();
  H.assertHalt(at(f, "copy", "complete", "off"), "blocked");
  H.assertHalt(at(f, "enter", "unavailable"), "blocked");
});
test("WS-common: a broken state file is blocked, never read as an empty one", () => {
  const f = fixture();
  fit(f);
  W.breakControl(f.sid);
  H.assertHalt(at(f, "copy", "complete", "off"), "blocked");
  H.assertHalt(at(f, "enter", "unavailable"), "blocked");
});
caseEnd();
