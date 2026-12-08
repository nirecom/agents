"use strict";
// tests/hooks/feature-3225-same-content-head.js
// Tests: hooks/lib/same-content-head.js
// Tags: TL2, scope:issue-specific, issue-3225, pm-review, git, table-driven, fail-closed, security, timeout, origin-only-target
// #3225 decisions 5-10: sameContentHead(cwd, oldSha, headSha, opts) -> {same, reason, detail} says whether HEAD
// carries the same PR change as the SHA a PM OK / user row was recorded on. Real git repos with main and
// origin/main; the run / gitVersion / repoObjectDir / writeObjectDir / budgetMs / remainingMs seams drive the
// failure paths. Each case loads the module itself, so a missing module fails case by case.
// TL3 gap (what this test does NOT catch):
// - an old git binary on a real host (macOS Apple git 2.39, Ubuntu 22.04 git 2.34); only the version seam is used
// - the real workflow-gate decision time limit around the call (remainingMs is a seam here)
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3225s-"));
// targetRefCandidates() reads DEFAULT_BRANCHES at call time; pin it so a developer's env cannot move a verdict.
const SAVED_DEFAULT_BRANCHES = process.env.DEFAULT_BRANCHES;
process.env.DEFAULT_BRANCHES = "main,master";
after(() => {
  if (SAVED_DEFAULT_BRANCHES === undefined) delete process.env.DEFAULT_BRANCHES; else process.env.DEFAULT_BRANCHES = SAVED_DEFAULT_BRANCHES;
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const S = require("./feature-3225-same-content-head/fixture");
const G = S.make(TMP);
const show = (v) => JSON.stringify(v);
const sch = (...a) => S.lib().sameContentHead(...a);
const GIT_REPO_ENV = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR"];
const norm = (p) => path.resolve(String(p || "")).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

// expect(res, want, what): reason is one of want and `same` follows the reason class.
function expect(res, want, what) {
  const wants = [].concat(want);
  assert.ok(res && typeof res === "object", `${what}: a result object ${show(res)}`);
  assert.ok(wants.includes(res.reason), `${what}: reason ${show(res)}, want ${wants.join("|")}`);
  assert.strictEqual(res.same, S.SAME.includes(res.reason), `${what}: same follows the reason ${show(res)}`);
}
// counter(dir, hook) -> {run, calls}: the run seam, counting each git call and running real git unless hook answers.
// Assumed seam shape: run(args, {cwd, env, timeout}) -> a spawnSync-like {status, stdout, stderr, error}.
function counter(dir, hook) {
  const calls = [];
  const run = (args, o) => {
    const a = (args || []).map(String);
    const opts = o || {};
    calls.push({ args: a, opts });
    const h = hook ? hook(a, opts, calls.length) : null;
    if (h) return h;
    return spawnSync("git", a, { cwd: opts.cwd || dir, env: opts.env || process.env, encoding: "utf8", timeout: opts.timeout, windowsHide: true });
  };
  return { run, calls };
}
const isMergeTree = (a) => a.includes("merge-tree");

caseBegin("#3225 sameContentHead truth table (decision 10)", "hooks/lib/same-content-head.js");
const TABLE = [
  ["sha-equal: HEAD is the recorded SHA (B1 / T2)", "same", "sha-equal", 0],
  ["tree-equal: message-only amend (PR #3248)", "amend", "tree-equal", 1],
  ["whitespace-only change is not the same content", "whitespace", "tree-differs", 6],
  ["lines moved is not the same content", "lineMove", "tree-differs", 6],
  ["T1 commit added after the OK", "t1", "tree-differs", 6],
  ["R1 clean rebase", "r1", "rebased-clean", 6],
  ["R2 rebase that also changed the PR", "r2", "tree-differs", 6],
  ["R3 rebase with a hand-resolved conflict", "r3", "merge-conflict", 6],
  ["M1 main merged in without conflict or edit", "m1", "rebased-clean", 6],
  ["M2 merge commit plus an extra edit", "m2", "tree-differs", 6],
  ["B2 rebased onto a non-protected branch", "b2", "tree-differs", 6],
  ["B3 rebased onto another protected branch", "b3", ["tree-differs", "no-merge-base"], 6],
  ["L1 local-only target (origin/main absent), rebased onto unpushed local main", "l1", "no-merge-base", 6],
  ["L2 rebased onto a local main ahead of origin/main", "l2", "tree-differs", 6],
  ["L3 local main lags origin/main; judged against origin/main", "l3", "rebased-clean", 6],
  ["G1 recorded SHA not in the repo", "g1", "unreadable", 1],
  ["G2 recorded SHA without a merge base", "g2", "no-merge-base", 6],
];
for (const [name, kind, want, maxCalls] of TABLE) {
  test(`#3225 ${name} -> ${[].concat(want).join("|")}`, () => {
    const f = G.build(kind);
    const c = counter(f.dir);
    expect(sch(f.dir, f.old, f.head, { run: c.run }), want, name);
    assert.ok(c.calls.length <= maxCalls, `${name}: at most ${maxCalls} git calls, got ${c.calls.length}: ${show(c.calls.map((x) => x.args))}`);
    if (kind === "same") assert.strictEqual(c.calls.length, 0, "sha-equal calls no git");
    if (kind === "amend") assert.strictEqual(c.calls.length, 1, "tree-equal calls git once");
  });
}
test("#3225 G2 without any resolvable target ref (DEFAULT_BRANCHES names none) -> no-merge-base", () => {
  const f = G.build("r1");
  const old = process.env.DEFAULT_BRANCHES;
  process.env.DEFAULT_BRANCHES = "no-such-branch";
  try { expect(sch(f.dir, f.old, f.head), "no-merge-base", "no target ref"); } finally {
    if (old === undefined) delete process.env.DEFAULT_BRANCHES; else process.env.DEFAULT_BRANCHES = old;
  }
});
test("#3225 the default path (no seams) agrees with the table, and a second call gives the same answer", () => {
  for (const [kind, want] of [["amend", "tree-equal"], ["r1", "rebased-clean"], ["t1", "tree-differs"]]) {
    const f = G.build(kind);
    const a = sch(f.dir, f.old, f.head);
    expect(a, want, `${kind} (default path)`);
    assert.deepStrictEqual(sch(f.dir, f.old, f.head), a, `${kind}: idempotent`);
  }
});
caseEnd();

caseBegin("#3225 sameContentHead refuses malformed SHAs without calling git", "hooks/lib/same-content-head.js");
test("#3225 invalid-input: a value that is not 40 lowercase hex never reaches git", () => {
  const f = G.build("amend");
  const bad = [null, undefined, "", 123, "abc", "a".repeat(39), "a".repeat(41), "A".repeat(40), "g".repeat(40),
    `-${"a".repeat(39)}`, `--output=${"a".repeat(31)}`, `${"a".repeat(40)}\n`, `${"a".repeat(39)};`, `HEAD~1${"a".repeat(34)}`];
  for (const v of bad) {
    for (const [old, head] of [[v, f.head], [f.old, v]]) {
      const c = counter(f.dir);
      expect(sch(f.dir, old, head, { run: c.run }), "invalid-input", `old=${show(old)} head=${show(head)}`);
      assert.strictEqual(c.calls.length, 0, `no git call for ${show(v)}`);
    }
  }
});
caseEnd();

caseBegin("#3225 merge-tree writes only to an isolated object dir (decision 7)", "hooks/lib/same-content-head.js");
// withTmp(value, fn): os.tmpdir() follows TMPDIR (POSIX) and TEMP / TMP (Windows).
function withTmp(value, fn) {
  const keys = ["TMPDIR", "TEMP", "TMP"];
  const saved = keys.map((k) => [k, process.env[k]]);
  for (const k of keys) process.env[k] = value;
  try { return fn(); } finally { for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
test("#3225 (i) a write side that is a regular file fails a merge that needs a new tree -> merge-error, not tree-differs", () => {
  const f = G.build("r2");
  const file = path.join(TMP, "not-a-dir-i");
  fs.writeFileSync(file, "x");
  expect(sch(f.dir, f.old, f.head, { writeObjectDir: file }), "merge-error", "R2 with a broken write side");
});
test("#3225 (ii) a read side that does not exist -> merge-error (G3)", () => {
  const f = G.build("r1");
  expect(sch(f.dir, f.old, f.head, { repoObjectDir: path.join(TMP, "no-such-objects") }), "merge-error", "R1 with a missing read side");
});
test("#3225 (iii) a merge whose result tree already exists needs no write -> rebased-clean with a broken write side", () => {
  const f = G.build("r1");
  const file = path.join(TMP, "not-a-dir-iii");
  fs.writeFileSync(file, "x");
  expect(sch(f.dir, f.old, f.head, { writeObjectDir: file }), "rebased-clean", "R1 with a broken write side");
});
test("#3225 (iv) the repo object store is unchanged and no temp dir is left behind", () => {
  const f = G.build("r2");
  const before = G.g(f.dir, "count-objects", "-v");
  const tmp = fs.mkdtempSync(path.join(TMP, "own-tmp-"));
  const res = withTmp(tmp, () => sch(f.dir, f.old, f.head));
  expect(res, "tree-differs", "R2 on the default path");
  assert.strictEqual(G.g(f.dir, "count-objects", "-v"), before, "git count-objects is unchanged");
  assert.deepStrictEqual(fs.readdirSync(tmp), [], "the temp object dir is removed");
});
test("#3225 (v) the temp dir cannot be created -> merge-error", () => {
  const f = G.build("r1");
  const file = path.join(TMP, "tmp-is-a-file");
  fs.writeFileSync(file, "x");
  expect(withTmp(file, () => sch(f.dir, f.old, f.head)), "merge-error", "mkdtemp fails");
});
test("#3225 merge-tree child env: inherited repo variables removed, write side isolated, read side the repo objects", () => {
  const f = G.build("r1");
  let mt = null;
  const c = counter(f.dir, (a, o) => {
    if (isMergeTree(a)) { mt = { args: a, env: o.env }; return null; }
    const env = Object.assign({}, o.env || process.env);
    for (const k of GIT_REPO_ENV) delete env[k];
    return spawnSync("git", a, { cwd: o.cwd || f.dir, env, encoding: "utf8", timeout: o.timeout, windowsHide: true });
  });
  const saved = GIT_REPO_ENV.map((k) => [k, process.env[k]]);
  for (const k of GIT_REPO_ENV) process.env[k] = path.join(TMP, `bogus-${k}`);
  let res;
  try { res = sch(f.dir, f.old, f.head, { run: c.run }); } finally {
    for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  expect(res, "rebased-clean", "R1 with bogus inherited GIT_* variables");
  assert.ok(mt && mt.env && typeof mt.env === "object", `merge-tree ran with an explicit env: ${show(mt && mt.args)}`);
  assert.ok(mt.args.includes("--write-tree") && mt.args.some((x) => x.startsWith("--merge-base=")), show(mt.args));
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) assert.strictEqual(mt.env[k], undefined, `${k} removed`);
  const objects = norm(path.join(f.dir, ".git", "objects"));
  assert.strictEqual(norm(mt.env.GIT_ALTERNATE_OBJECT_DIRECTORIES), objects, "read side is the repo objects");
  assert.ok(mt.env.GIT_OBJECT_DIRECTORY && norm(mt.env.GIT_OBJECT_DIRECTORY) !== objects &&
    !norm(mt.env.GIT_OBJECT_DIRECTORY).includes("bogus-"), `write side is a fresh temp dir: ${mt.env.GIT_OBJECT_DIRECTORY}`);
});
test("#3225 linked worktree: the read side is the common <repo>/.git/objects, the write side a temp dir", () => {
  const f = G.build("r1");
  G.g(f.dir, "checkout", "-q", "--detach");
  const wt = path.join(TMP, "r1-linked-wt");
  G.g(f.dir, "worktree", "add", "-q", wt, "feature");
  let mt = null;
  const c = counter(wt, (a, o) => { if (isMergeTree(a)) mt = { args: a, env: o.env }; return null; });
  expect(sch(wt, f.old, f.head, { run: c.run }), "rebased-clean", "R1 from a linked worktree");
  assert.ok(mt && mt.env && typeof mt.env === "object", "merge-tree ran with an explicit env");
  const objects = norm(path.join(f.dir, ".git", "objects"));
  assert.strictEqual(norm(mt.env.GIT_ALTERNATE_OBJECT_DIRECTORIES), objects, "read side is the common objects dir");
  assert.ok(mt.env.GIT_OBJECT_DIRECTORY && norm(mt.env.GIT_OBJECT_DIRECTORY) !== objects, `write side is a temp dir: ${mt.env.GIT_OBJECT_DIRECTORY}`);
});
caseEnd();

caseBegin("#3225 git version gate (decision 8)", "hooks/lib/same-content-head.js");
test("#3225 version table: 2.40 and later merge, older or unparsable versions are git-too-old before merge-tree", () => {
  const f = G.build("r1");
  // Assumed seam shape: gitVersion() -> the raw stdout of `git version`.
  const rows = [
    ["git version 2.53.0.windows.1", true], ["git version 2.43.0", true], ["git version 2.40.0", true],
    ["git version 2.39.5 (Apple Git-154)", false], ["git version 2.34.1", false], ["git version unknown", false], ["", false],
  ];
  for (const [v, ok] of rows) {
    const c = counter(f.dir);
    const res = sch(f.dir, f.old, f.head, { run: c.run, gitVersion: () => v });
    expect(res, ok ? "rebased-clean" : "git-too-old", show(v));
    if (!ok) assert.ok(!c.calls.some((x) => isMergeTree(x.args)), `${show(v)}: merge-tree is not run`);
  }
});
test("#3225 merge-tree exit codes: 129 -> git-too-old, 128 and others -> merge-error", () => {
  const f = G.build("r1");
  for (const [status, want] of [[129, "git-too-old"], [128, "merge-error"], [2, "merge-error"], [null, ["merge-error", "timeout"]]]) {
    const c = counter(f.dir, (a) => (isMergeTree(a) ? { status, stdout: "", stderr: `fixture exit ${status}` } : null));
    expect(sch(f.dir, f.old, f.head, { run: c.run, gitVersion: () => "git version 2.53.0" }), want, `merge-tree exit ${status}`);
  }
});
test("#3225 git-too-old carries the host's git version in detail (the gate's message quotes it)", () => {
  const f = G.build("r1");
  const res = sch(f.dir, f.old, f.head, { run: counter(f.dir).run, gitVersion: () => "git version 2.39.5 (Apple Git-154)" });
  expect(res, "git-too-old", "old git");
  assert.ok(String(res.detail || "").includes("2.39.5"), `detail names the version: ${show(res)}`);
});
caseEnd();

caseBegin("#3225 time budget (decision 9)", "hooks/lib/same-content-head.js");
test("#3225 constants: SAME_CONTENT_BUDGET_MS is 3000 and the source declares failOpenOnTimeout: true", () => {
  assert.strictEqual(S.lib().SAME_CONTENT_BUDGET_MS, 3000);
  const src = fs.readFileSync(path.join(S.ROOT, S.LIB), "utf8");
  assert.match(src, /failOpenOnTimeout\s*:\s*true/, "limited-child-process keeps the lib's own timeout");
});
test("#3225 remainingMs 0 / 900 / 1050 (below MIN_SLICE_MS after the 1000ms margin) -> timeout with no git call", () => {
  const f = G.build("t1");
  for (const left of [0, 900, 1050]) {
    const c = counter(f.dir);
    expect(sch(f.dir, f.old, f.head, { run: c.run, remainingMs: () => left }), "timeout", `remaining ${left}`);
    assert.strictEqual(c.calls.length, 0, `remaining ${left}: no git call`);
  }
});
test("#3225 every git call gets a slice within the budget and the decision time limit minus 1000ms", () => {
  const f = G.build("r1");
  const c = counter(f.dir);
  expect(sch(f.dir, f.old, f.head, { run: c.run, budgetMs: 3000, remainingMs: () => 2000 }), "rebased-clean", "slices");
  assert.ok(c.calls.length > 0);
  for (const x of c.calls) assert.ok(Number.isInteger(x.opts.timeout) && x.opts.timeout >= 100 && x.opts.timeout <= 1000, `slice ${x.opts.timeout} for ${show(x.args)}`);
});
test("#3225 the time limit running out after step 3 stops further git calls -> timeout", () => {
  const f = G.build("r1");
  const c = counter(f.dir);
  const res = sch(f.dir, f.old, f.head, { run: c.run, remainingMs: () => (c.calls.length >= 3 ? 0 : 60000) });
  expect(res, "timeout", "exhausted mid-way");
  assert.strictEqual(c.calls.length, 3, `no git call after the limit ran out: ${show(c.calls.map((x) => x.args))}`);
});
test("#3225 a hanging git returns timeout within the budget", () => {
  const f = G.build("r1");
  const c = counter(f.dir, (a, o) => spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { timeout: o.timeout || 2000, windowsHide: true }));
  const t0 = Date.now();
  const res = sch(f.dir, f.old, f.head, { run: c.run, budgetMs: 800 });
  const took = Date.now() - t0;
  expect(res, "timeout", "hang");
  assert.ok(took < 2500, `returned within the 800ms budget (+ slack): ${took}ms`);
  for (const x of c.calls) assert.ok(x.opts.timeout > 0 && x.opts.timeout <= 800, `slice ${x.opts.timeout}`);
});
caseEnd();

caseBegin("#3225 a git replace ref cannot fake the same content", "hooks/lib/same-content-head.js");
test("#3225 replace ref mapping HEAD onto the recorded commit -> still tree-differs, every git call sets GIT_NO_REPLACE_OBJECTS=1", () => {
  const f = G.build("t1");
  const oldTree = G.g(f.dir, "rev-parse", `${f.old}^{tree}`);
  G.g(f.dir, "replace", f.head, f.old);
  assert.strictEqual(G.g(f.dir, "rev-parse", `${f.head}^{tree}`), oldTree, "fixture: plain git now sees the recorded tree at HEAD");
  const c = counter(f.dir);
  const res = sch(f.dir, f.old, f.head, { run: c.run });
  expect(res, "tree-differs", "T1 behind a forged replace ref");
  assert.strictEqual(res.same, false, `not the same content: ${show(res)}`);
  assert.ok(c.calls.length > 0, "git was called");
  for (const x of c.calls) assert.strictEqual(x.opts.env && x.opts.env.GIT_NO_REPLACE_OBJECTS, "1", `GIT_NO_REPLACE_OBJECTS for ${show(x.args)}`);
  expect(sch(f.dir, f.old, f.head), "tree-differs", "T1 behind a forged replace ref (default path)");
});
caseEnd();
