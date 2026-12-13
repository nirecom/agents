"use strict";
// Tests: bin/vscode-cc-repair/prune.js, bin/vscode-cc-repair/prune/incremental.js
// Tags: TL2, bin, vscode, prune, incremental, plan-groups, scope:issue-specific, multi-root, scan-error
// #2508 S7/S9: an incremental run classifies only session files in dirs changed since the
// stamp's baseMs, finds their real copies anywhere in the root (an unchanged dir included),
// and leaves stubs in unchanged dirs alone; the lstat path (M <= 3) and the readdir index
// (M >= 4) reach the same verdicts; planGroups(groups), extracted from planPruneRoots, plans
// a listSessionFiles grouping exactly as planPruneRoots does. Copy search runs for stub names
// only, across every root; a non-ENOENT lstat failure is a scan error that holds the stamp.
// TL3 gap: the real ~/.claude/projects tree and NTFS ctime behaviour (fixture-approximated).
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const restoreIsolation = isolate();
const X = require("../lib/vscode-cc-repair-fixture");
after(() => {
  restoreIsolation();
  X.cleanup();
});

const sid = () => crypto.randomUUID();
// ageTree(dir, ms): files first, then the dir itself, so the dir mtime stays old.
function ageTree(dir, ms) {
  for (const n of fs.readdirSync(dir)) X.age(path.join(dir, n), ms);
  X.age(dir, ms);
}
// primed(tag) -> env with a stamp written by an incremental run over an empty store.
function primed(tag) {
  const env = X.mkEnv(tag);
  const r = X.run(env, X.incArgs(env));
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(X.rootEntry(env), "the priming run writes the stamp");
  return env;
}
const incremental = (env, args) => {
  const r = X.run(env, args || X.incArgs(env));
  assert.strictEqual(r.code, 0, r.err);
  const m = X.modeLine(r.out);
  assert.ok(m, `prune-mode line: ${r.out}`);
  assert.strictEqual(m.mode, "incremental", `the fresh stamp gives an incremental run: ${r.out}`);
  return Object.assign(m, { out: r.out });
};
const scannedOf = (out) => Number((/^prune-summary: .* scanned=(\d+) /m.exec(out) || [])[1]);
// primedTwo(tag) -> {env, b, args}: two session-store roots (env.projects, b), both stamped.
function primedTwo(tag) {
  const env = X.mkEnv(tag);
  const b = path.join(env.dir, "projects-b");
  fs.mkdirSync(b);
  const args = X.multiIncArgs([env.projects, b]);
  const r = X.run(env, args);
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(Object.keys((X.readStamp(env) || {}).roots || {}).length, 2, "the priming run stamps both roots");
  return { env, b, args };
}

caseBegin("changed-dir-stub-displaced-unchanged-dir-stub-kept", "bin/vscode-cc-repair/prune/incremental.js");
test("changed-dir-stub-displaced-unchanged-dir-stub-kept", () => {
  const env = primed("changed");
  const old = Date.now() - 2 * X.HOUR;
  const [a, b] = [sid(), sid()];
  const realDir = path.join(env.projects, "real-home");
  X.session(realDir, a, "real");
  X.session(realDir, b, "real");
  ageTree(realDir, old);
  const oldDir = path.join(env.projects, "old-dir");
  const oldStub = X.session(oldDir, a, "stub");
  ageTree(oldDir, old);
  const newStub = X.session(path.join(env.projects, "new-dir"), b, "stub");
  const m = incremental(env);
  assert.ok(m.changedDirs >= 1, `the new dir counts as changed: ${m.changedDirs}`);
  assert.ok(X.displaced(newStub), "the changed dir's stub is displaced (its real copy sits in an unchanged dir)");
  assert.ok(fs.existsSync(oldStub), "the unchanged dir's stub is not looked at");
  const full = X.run(env, X.pruneArgs(env));
  assert.strictEqual(full.code, 0, full.err);
  assert.ok(X.displaced(oldStub), "control: a full prune displaces the old stub, so the fixture is a real prune case");
});
caseEnd();

caseBegin("old-mtime-file-in-changed-dir-caught-by-ctime", "bin/vscode-cc-repair/prune/incremental.js");
test("old-mtime-file-in-changed-dir-caught-by-ctime", () => {
  const env = primed("ctime");
  const old = Date.now() - 2 * X.HOUR;
  const id = sid();
  const realDir = path.join(env.projects, "real-home");
  X.session(realDir, id, "real");
  ageTree(realDir, old);
  const changed = path.join(env.projects, "changed");
  const stub = X.session(changed, id, "stub");
  X.age(stub, old);
  incremental(env);
  assert.ok(X.displaced(stub), "a file with an old mtime but a fresh ctime/birthtime in a changed dir is classified");
});
caseEnd();

caseBegin("lstat-and-index-lookups-agree", "bin/vscode-cc-repair/prune/incremental.js");
test("lstat-and-index-lookups-agree", () => {
  // M = count + 1 stubs in the changed dir (the lone stub included): 2, 3 take lstat; 5, 7 the index.
  for (const count of [1, 2, 4, 6]) {
    const env = primed(`lookup-${count}`);
    const old = Date.now() - 2 * X.HOUR;
    const ids = Array.from({ length: count }, sid);
    const realDir = path.join(env.projects, "real-home");
    for (const id of ids) X.session(realDir, id, "real");
    X.session(realDir, sid(), "real");
    ageTree(realDir, old);
    const changed = path.join(env.projects, "changed");
    const stubs = ids.map((id) => X.session(changed, id, "stub"));
    const lone = X.session(changed, sid(), "stub");
    incremental(env);
    for (const p of stubs) assert.ok(X.displaced(p), `M=${count + 1}: ${path.basename(p)} displaced`);
    assert.ok(fs.existsSync(lone), `M=${count + 1}: a stub with no real copy is kept`);
  }
});
caseEnd();

caseBegin("plan-groups-matches-plan-prune-roots", "bin/vscode-cc-repair/prune.js");
test("plan-groups-matches-plan-prune-roots", () => {
  const prune = require(path.join(X.REPO, "bin", "vscode-cc-repair", "prune.js"));
  const { caseFoldPath } = require(path.join(X.REPO, "bin", "vscode-cc-repair", "primitives.js"));
  assert.strictEqual(typeof prune.planGroups, "function", "prune.js exports planGroups");
  const env = X.mkEnv("plan-groups");
  const [a, b, c, d] = [sid(), sid(), sid(), sid()];
  X.session(path.join(env.projects, "p1"), a, "real");
  X.session(path.join(env.projects, "p2"), a, "stub");
  X.session(path.join(env.projects, "p2"), b, "stub");
  X.session(path.join(env.projects, "p3"), b, "stub");
  X.session(path.join(env.projects, "p1"), c, "real");
  X.session(path.join(env.projects, "p3"), c, "real");
  X.session(path.join(env.projects, "p3"), d, "stub");
  const expected = prune.planPruneRoots({ roots: [env.projects] });
  const groups = new Map();
  for (const e of prune.listSessionFiles(env.projects).entries) {
    const k = caseFoldPath(path.basename(e.file));
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  const got = prune.planGroups(Array.from(groups.values()));
  const plan = Array.isArray(got) ? got : got && got.plan;
  assert.ok(Array.isArray(plan), "planGroups returns a plan (array or {plan})");
  const view = (p) => p.map((x) => ({ file: x.file, action: x.action, reason: x.reason, realCopies: x.realCopies, via: x.via ? x.via.file : null }));
  assert.ok(expected.plan.some((x) => x.action === "prune-candidate"), "the fixture yields a prune candidate");
  assert.deepStrictEqual(view(plan), view(expected.plan));
  if (!Array.isArray(got) && got.groups !== undefined) assert.strictEqual(got.groups, expected.groups);
});
caseEnd();

caseBegin("multi-root-copy-search-spans-roots", "bin/vscode-cc-repair/prune/incremental.js");
test("multi-root-copy-search-spans-roots", () => {
  const { env, b, args } = primedTwo("multi");
  const [covered, uncovered] = [sid(), sid()];
  const bHome = path.join(b, "b-home");
  X.session(bHome, covered, "real");
  const bStub = X.session(bHome, uncovered, "stub");
  ageTree(bHome, Date.now() - 2 * X.HOUR);
  const newDir = path.join(env.projects, "a-new");
  const s1 = X.session(newDir, covered, "stub");
  const s2 = X.session(newDir, uncovered, "stub");
  const m = incremental(env, args);
  assert.strictEqual(m.searched, 2, "both fresh stub names are searched");
  assert.ok(X.displaced(s1), "root A's stub is displaced via its real copy in root B's unchanged dir");
  assert.ok(fs.existsSync(s2) && fs.existsSync(bStub), "root B holds only a stub of the other session: no false prune");
  assert.strictEqual(scannedOf(m.out), 4, `root B's two copies join the two fresh stubs: ${m.out}`);
  assert.match(m.out, / scan-errors=0 /, "names absent from a dir (ENOENT) are not scan errors");
});
caseEnd();

caseBegin("fresh-non-stub-file-triggers-no-copy-search", "bin/vscode-cc-repair/prune/incremental.js");
test("fresh-non-stub-file-triggers-no-copy-search", () => {
  const env = primed("non-stub");
  const id = sid();
  const oldDir = path.join(env.projects, "old-dir");
  const oldStub = X.session(oldDir, id, "stub");
  ageTree(oldDir, Date.now() - 2 * X.HOUR);
  X.session(path.join(env.projects, "new-dir"), id, "real");
  const m = incremental(env);
  assert.strictEqual(m.searched, 0, "a fresh real file is not a stub, so no name is searched");
  assert.strictEqual(scannedOf(m.out), 1, `only the fresh file is looked at: ${m.out}`);
  assert.ok(fs.existsSync(oldStub), "the unchanged dir's stub is not reached through the fresh real file");
  const full = X.run(env, X.pruneArgs(env));
  assert.strictEqual(full.code, 0, full.err);
  assert.ok(X.displaced(oldStub), "control: a full prune pairs the two, so the fixture is a real prune case");
});
caseEnd();

// The failure is injected by a --require preload that makes fs.lstatSync throw EACCES for one
// path tail: a permission denial cannot be produced portably (chmod is a no-op on Windows).
caseBegin("non-enoent-lstat-failure-is-a-scan-error-holding-the-stamp", "bin/vscode-cc-repair/prune/incremental.js");
test("non-enoent-lstat-failure-is-a-scan-error-holding-the-stamp", () => {
  const preload = path.join(path.dirname(X.NEUTRAL), "lstat-eacces.js");
  fs.writeFileSync(preload, [
    '"use strict";',
    'const fs = require("fs");',
    "const orig = fs.lstatSync;",
    "const tail = process.env.F2508_EACCES_TAIL;",
    "fs.lstatSync = function (p, ...rest) {",
    '  if (tail && String(p).endsWith(tail)) { const e = new Error("EACCES: injected"); e.code = "EACCES"; throw e; }',
    "  return orig.call(this, p, ...rest);",
    "};",
  ].join("\n"));
  for (const where of ["new-dir", "real-home"]) {
    const env = primed(`eacces-${where}`);
    const id = sid();
    const realDir = path.join(env.projects, "real-home");
    X.session(realDir, id, "real");
    ageTree(realDir, Date.now() - 2 * X.HOUR);
    const stub = X.session(path.join(env.projects, "new-dir"), id, "stub");
    const before = X.stampText(env);
    const r = X.run(env, X.incArgs(env), { F2508_EACCES_TAIL: path.join(where, `${id}.jsonl`) }, ["--require", preload]);
    const m = X.modeLine(r.out);
    assert.ok(m && m.mode === "incremental", `${where}: incremental run: ${r.out}${r.err}`);
    assert.match(r.out, /^scan-error {2}\S+ {2}reason=EACCES$/m, `${where}: the lstat failure is reported as a scan error`);
    assert.strictEqual(X.stampText(env), before, `${where}: the stamp is not advanced`);
    assert.ok(fs.existsSync(stub), `${where}: the stub is not displaced`);
  }
});
caseEnd();

caseBegin("multi-root-full-fallback-groups-across-roots", "bin/vscode-cc-repair/prune/incremental.js");
test("multi-root-full-fallback-groups-across-roots", () => {
  const { env, b, args } = primedTwo("multi-full");
  const s = X.readStamp(env);
  const bKey = Object.keys(s.roots).find((k) => k.toLowerCase().endsWith("projects-b"));
  assert.ok(bKey, `root B has a stamp entry: ${Object.keys(s.roots)}`);
  s.roots[bKey].fullScanMs = Date.now() - 48 * X.HOUR;
  fs.writeFileSync(X.stampPath(env), JSON.stringify(s));
  const old = Date.now() - 2 * X.HOUR;
  const id = sid();
  const bHome = path.join(b, "b-home");
  X.session(bHome, id, "real");
  ageTree(bHome, old);
  const aOld = path.join(env.projects, "a-old");
  const stub = X.session(aOld, id, "stub");
  ageTree(aOld, old);
  const r = X.run(env, args);
  assert.strictEqual(r.code, 0, r.err);
  const m = X.modeLine(r.out);
  assert.ok(m && m.mode === "full" && m.reason === "interval", `root B past its interval sends every root to the full scan: ${r.out}`);
  assert.ok(X.displaced(stub), "root A's unchanged-dir stub is grouped with root B's real copy");
  const next = X.readStamp(env);
  assert.strictEqual(Object.keys(next.roots).length, 2);
  for (const [k, e] of Object.entries(next.roots)) assert.ok(e.fullScanMs >= r.t0, `${k}: the full scan advances fullScanMs`);
});
caseEnd();
