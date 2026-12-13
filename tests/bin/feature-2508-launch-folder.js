"use strict";
// Tests: bin/vscode-cc-repair/cli.js, bin/vscode-cc-repair/prune/incremental.js
// Tags: TL2, bin, vscode, prune, incremental, launch-folder, linked-worktree, scope:issue-specific
// #2508 S10: --launch-folder <linked worktree> resolves the main worktree (dirname of the
// common dir), finds the session-store dir named encodeCwd(main) case-insensitively and
// classifies it in full on every incremental run, so a stub there is displaced even when the
// stamp is fresh and the dir did not change; without --launch-folder the same stub is kept;
// no matching dir reports launch-dir=not-found.
// TL3 gap: a real VS Code launch from a linked worktree (fixture-approximated with git worktree).
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const restoreIsolation = isolate();
const X = require("../lib/vscode-cc-repair-fixture");
const { encodeCwd } = require(path.join(X.REPO, "hooks", "lib", "transcript-paths.js"));
after(() => {
  restoreIsolation();
  X.cleanup();
});

const git = (cwd, args) => cp.execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=/dev/null"].concat(args), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
// repoPair(env) -> {main, linked}: a real main worktree and one linked worktree of it.
function repoPair(env) {
  const main = path.join(env.dir, "main-repo");
  fs.mkdirSync(main);
  git(main, ["init", "-q"]);
  git(main, ["config", "core.hooksPath", "/dev/null"]);
  git(main, ["commit", "-q", "--allow-empty", "-m", "init"]);
  const linked = path.join(env.dir, "linked-wt");
  git(main, ["worktree", "add", "-q", "-b", "wt", linked]);
  return { main: fs.realpathSync.native(main), linked: fs.realpathSync.native(linked) };
}
function primed(tag) {
  const env = X.mkEnv(tag);
  const r = X.run(env, X.incArgs(env));
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(X.rootEntry(env), "the priming run writes the stamp");
  return env;
}
function ageTree(dir, ms) {
  for (const n of fs.readdirSync(dir)) X.age(path.join(dir, n), ms);
  X.age(dir, ms);
}
// oldStubIn(env, dirName) -> stub path in projects/<dirName>, with its real copy elsewhere, all aged.
function oldStubIn(env, dirName, append) {
  const old = Date.now() - 2 * X.HOUR;
  const id = crypto.randomUUID();
  const realDir = path.join(env.projects, "real-home");
  X.session(realDir, id, "real");
  ageTree(realDir, old);
  const dir = path.join(env.projects, dirName);
  const stub = X.session(dir, id, "stub");
  ageTree(dir, old);
  if (append) fs.appendFileSync(stub, `${JSON.stringify({ type: "custom-title", sessionId: id, customTitle: "Alpha" })}\n`);
  assert.ok(fs.statSync(dir).mtimeMs < old + X.MIN, "the stub's dir keeps its old mtime");
  return stub;
}
const runInc = (env, extra) => {
  const r = X.run(env, X.incArgs(env).concat(extra || []));
  assert.strictEqual(r.code, 0, r.err);
  const m = X.modeLine(r.out);
  assert.ok(m, `prune-mode line: ${r.out}`);
  assert.strictEqual(m.mode, "incremental", "the stamp is fresh");
  return m;
};

caseBegin("launch-dir-found-and-classified-in-full", "bin/vscode-cc-repair/prune/incremental.js");
test("launch-dir-found-and-classified-in-full", () => {
  const env = primed("found");
  const { main, linked } = repoPair(env);
  const stub = oldStubIn(env, encodeCwd(main).toUpperCase());
  const control = runInc(env);
  assert.strictEqual(control.launchDir, "none", "no --launch-folder -> launch-dir=none");
  assert.ok(fs.existsSync(stub), "control: the unchanged dir's stub is kept without --launch-folder");
  const m = runInc(env, ["--launch-folder", linked]);
  assert.strictEqual(m.launchDir, "found", "the main worktree's dir is matched case-insensitively");
  assert.ok(X.displaced(stub), "the launch dir's old stub is displaced although the stamp is fresh");
});
caseEnd();

caseBegin("append-made-stub-in-launch-dir-caught", "bin/vscode-cc-repair/prune/incremental.js");
test("append-made-stub-in-launch-dir-caught", () => {
  const env = primed("append");
  const { main, linked } = repoPair(env);
  const stub = oldStubIn(env, encodeCwd(main), true);
  assert.ok(fs.existsSync(stub));
  const m = runInc(env, ["--launch-folder", linked]);
  assert.strictEqual(m.launchDir, "found");
  assert.ok(X.displaced(stub), "a stub grown by append (dir mtime unchanged) is caught in the launch dir");
});
caseEnd();

// S14 (3): the first incremental run finds no real copy, so the launch dir's stub stays; a real
// copy then appears by an append to an existing file in another, unchanged dir; the second
// incremental run displaces the launch dir's stub.
caseBegin("real-copy-made-by-append-elsewhere-displaces-launch-stub", "bin/vscode-cc-repair/prune/incremental.js");
test("real-copy-made-by-append-elsewhere-displaces-launch-stub", () => {
  const env = primed("append-elsewhere");
  const { main, linked } = repoPair(env);
  const old = Date.now() - 2 * X.HOUR;
  const id = crypto.randomUUID();
  const otherDir = path.join(env.projects, "other-home");
  const other = X.session(otherDir, id, "stub");
  ageTree(otherDir, old);
  const launchDir = path.join(env.projects, encodeCwd(main));
  const stub = X.session(launchDir, id, "stub");
  ageTree(launchDir, old);
  const first = runInc(env, ["--launch-folder", linked]);
  assert.strictEqual(first.launchDir, "found");
  assert.ok(fs.existsSync(stub), "first run: no real copy anywhere, so the launch dir's stub is kept");
  assert.ok(fs.existsSync(other), "first run: the other stub is kept too");
  fs.appendFileSync(other, `${JSON.stringify({ type: "user", sessionId: id, message: { role: "user", content: "hello" } })}\n`);
  assert.ok(fs.statSync(otherDir).mtimeMs < old + X.MIN, "the append leaves the other dir's mtime old");
  const second = runInc(env, ["--launch-folder", linked]);
  assert.strictEqual(second.launchDir, "found");
  assert.ok(X.displaced(stub), "second run: the launch dir's stub is displaced via the appended real copy");
  assert.ok(fs.existsSync(other), "the real copy itself stays");
});
caseEnd();

caseBegin("launch-dir-not-found", "bin/vscode-cc-repair/cli.js");
test("launch-dir-not-found", () => {
  const env = primed("not-found");
  const { linked } = repoPair(env);
  const stub = oldStubIn(env, "some-other-project");
  const m = runInc(env, ["--launch-folder", linked]);
  assert.strictEqual(m.launchDir, "not-found", "no session-store dir matches the main worktree");
  assert.ok(fs.existsSync(stub), "an unrelated unchanged dir is still not classified");
});
caseEnd();
