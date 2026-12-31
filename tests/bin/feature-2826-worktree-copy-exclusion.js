"use strict";
// Tests: hooks/lib/worktree-copy.js, bin/worktree-copy-include.js, bin/worker-dispatch/workers/worktree-copy.js
// Tags: feature-2826, feature-2567, worktree-copy, worker-dispatch, recursion-guard, nested-repository, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap: a live /worktree-start in a main repo that already holds linked worktrees is not run.
// #2567: `partial` means a denial or an error the user must look at, never the recursion guard.
// The real dispatcher, copy CLI and notes CLI run against repos under a temp directory.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SB = F.makeBase("f2826ex-");
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const DISPATCH = F.rel("bin/worker-dispatch.js");
const COPY_CLI = F.rel("bin/worktree-copy-include.js");
const HOME = path.join(SB, "home");
const CONF = path.join(SB, "conf");
const PLANS = path.join(SB, "plans");
const WF = path.join(SB, "wf");
for (const d of [HOME, CONF, PLANS, WF]) fs.mkdirSync(d, { recursive: true });
const fwd = (p) => p.replace(/\\/g, "/");

function childEnv() {
  const env = Object.assign({}, process.env, {
    HOME, USERPROFILE: HOME, AGENTS_MAIN_ROOT: CONF, WORKFLOW_PLANS_DIR: fwd(PLANS), WORKFLOW_STATE_DIR: fwd(WF),
  });
  delete env.WORKTREE_BASE_DIR;
  delete env.CLAUDE_CODE_SESSION_ID;
  return env;
}

function put(root, rel, body = "SECRET=1\n") {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
}

// A main repo holding a live linked worktree (a nested repository) beside the new worktree.
function fixture(name, ignore) {
  const main = F.makeRepo(path.join(SB, name, "main"));
  put(main, ".gitignore", ignore);
  put(main, ".worktreeinclude", ".env\n.env.*\n");
  put(main, ".worktree-copyignore", ".env.production\n");
  F.git(["-C", main, "add", "-A"]);
  F.git(["-C", main, "commit", "-q", "--no-verify", "-m", "config"]);
  put(main, ".env");
  const base = path.join(main, ".claude", "worktrees");
  F.addWorktree(main, path.join(base, "old", "main"), `feature/${name}-old`);
  const branch = `feature/${name}`;
  return { name, main, branch, wt: F.addWorktree(main, path.join(base, "new", "main"), branch) };
}

function dispatch({ name, main, wt, branch }) {
  const control = path.join(WF, "f2826ex.control");
  fs.mkdirSync(control, { recursive: true });
  // One-shot payloads, and a row dispatches twice: the entry count makes the name new.
  const payload = path.join(control, `worker-worktree-copy-${name}-${fs.readdirSync(control).length}.json`);
  fs.writeFileSync(payload, JSON.stringify({ worktree_path: fwd(wt), branch, artifact_dir: fwd(PLANS) }));
  const r = F.runNode([DISPATCH, "worktree-copy", fwd(main), fwd(payload)], { cwd: main, env: childEnv(), timeout: 120000 });
  const field = (k) => (new RegExp(`^${k}: "?(.*?)"?$`, "m").exec(r.out) || [])[1] || "";
  const artifact = field("artifact_path");
  assert.ok(fs.existsSync(artifact), `the worker log exists: out=${r.out} err=${r.err}`);
  return { status: field("status"), summary: field("summary"), log: fs.readFileSync(artifact, "utf8") };
}

const countOf = (log, label) => Number((new RegExp(`^${label}: (\\d+)$`, "m").exec(log) || [])[1]);

caseBegin("nested-repository-main-root-is-complete", "bin/worker-dispatch/workers/worktree-copy.js");
test("nested-repository-main-root-is-complete", () => {
  const fx = fixture("e1", ".env\n.env.*\n.claude/\n.worktree-backup/\n");
  put(fx.main, ".worktree-backup/old/.env");
  const r = dispatch(fx);
  assert.equal(r.status, "complete", `summary=${r.summary}\n${r.log}`);
  assert.match(r.summary, /^1 files copied/);
  assert.equal(fs.existsSync(path.join(fx.wt, ".env")), true);
  assert.equal(fs.existsSync(path.join(fx.wt, "WORKTREE_NOTES.md")), true);
  assert.ok(countOf(r.log, "recursion guard blocked") >= 1, `the log counts what the guard stopped:\n${r.log}`);
});
caseEnd();

caseBegin("copy-cli-counts-nested-repository-as-blocked", "bin/worktree-copy-include.js");
test("copy-cli-counts-nested-repository-as-blocked", () => {
  const { main, wt } = fixture("e2", ".env\n.env.*\n.claude/\n");
  const r = F.runNode([COPY_CLI, "--target-main-root", fwd(main), "--worktree-path", fwd(wt)], { cwd: main, env: childEnv() });
  assert.equal(r.rc, 0, r.err);
  const res = JSON.parse(r.out);
  assert.ok(res.recursionBlocked >= 1, `git lists a nested repository despite the pathspec: ${r.out}`);
  assert.deepEqual(res.denied, []);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.copied, [".env"]);
});
caseEnd();

caseBegin("copyignore-denial-beside-nested-repository-is-partial", "bin/worker-dispatch/workers/worktree-copy.js");
test("copyignore-denial-beside-nested-repository-is-partial", () => {
  const fx = fixture("e3", ".env\n.env.*\n.claude/\n");
  put(fx.main, ".env.production");
  const r = dispatch(fx);
  assert.equal(r.status, "partial", `summary=${r.summary}\n${r.log}`);
  assert.match(r.summary, /; 1 copy issue\(s\)/, "only the .env.production denial counts");
  assert.match(r.log, /^ {2}denied: \.env\.production$/m);
  assert.equal(fs.existsSync(path.join(fx.wt, ".env.production")), false);
});
caseEnd();

caseBegin("recursion-roots-leave-the-inventory-counts", "bin/worker-dispatch/workers/worktree-copy.js");
test("recursion-roots-leave-the-inventory-counts", () => {
  const rows = [
    { name: "e4", label: "ignored files in main", ignore: ".env\n.claude/\n.worktree-backup/\n" },
    { name: "e5", label: "untracked files in main", ignore: ".env\n.claude/\n" },
  ];
  for (const { name, label, ignore } of rows) {
    const fx = fixture(name, ignore);
    const before = countOf(dispatch(fx).log, label);
    assert.ok(Number.isInteger(before), `${label} is logged`);
    for (let i = 0; i < 5; i++) put(fx.main, `.worktree-backup/old/f${i}`);
    assert.equal(countOf(dispatch(fx).log, label), before, `${label} must not count .worktree-backup`);
  }
});
caseEnd();
