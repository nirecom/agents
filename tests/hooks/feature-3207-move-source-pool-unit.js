"use strict";
// Tests: hooks/lib/test-gates/move-source-pool.js, hooks/lib/test-gates/move-source-pool/guidance.js, hooks/lib/test-gates/move-source-pool/kinds.js, hooks/lib/test-gates/move-source-pool/pool.js, hooks/lib/test-gates/move-source-pool/worktree.js, hooks/pre-commit.d/checks/tests-frontmatter/source-pool.js
// Tags: TL2, hooks, pre-commit, test-language-match, scope:issue-specific
// #3207 (f): the move-source pool in isolation. createPool computes each kind on first use, counts
// HEAD minus after per key (never below 0), keeps every item per test language, takes nothing from
// A rows, tests/_archive/ or tests/lib/, is empty while merging or when a source blob is unreadable
// (one stderr line), and carries file-level state only from a D row or a shrunk M row.
// worktreeRows lists the working tree's rows and new paths; source-pool.js keeps one pool per snapshot.
// TL3 gap (what this test does NOT catch):
// - the gates consuming the pool (feature-3207-move-source-pool*.js cover that end to end)
// Mitigation: the gate-level entrypoints of this issue.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f3207-unit-"));
const NEUTRAL = path.join(ROOT, "cwd");
const DECOY = path.join(ROOT, "decoy");
fs.mkdirSync(NEUTRAL);
fs.mkdirSync(DECOY);
process.env.AGENTS_MAIN_ROOT = DECOY;
for (const k of ["CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID", "GIT_DIR", "GIT_WORK_TREE"]) delete process.env[k];
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const C = require("./feature-3207-move-source-pool/common");
const { CHECKOUT, POOL_LIB, sh, MM_HDR, git, writeRel, once } = C;
const { mkRepo } = C.make({ ROOT, NEUTRAL, gitInit });
const PCD = path.join(CHECKOUT, "hooks", "pre-commit.d");
const SOURCE_POOL = path.join(PCD, "checks", "tests-frontmatter", "source-pool.js");

// load(file) — the module, or a failing assertion naming why it cannot load (the RED before #3207).
function load(file) {
  try {
    return require(file);
  } catch (e) {
    assert.fail(`${path.basename(file)} loads: ${e.message}`);
  }
  return null;
}

const root = once(() => mkRepo());
const KEY = "case:bin/foo.js";
const B = (s) => Buffer.from(s, "utf8");
const TWO_J = sh(MM_HDR, [["j1", "bin/foo.js"], ["j2", "bin/foo.js"]]);
const MARKERLESS = sh("bin/foo.sh, bin/bar.sh", [["one"], ["two"]], { noMarkers: true });

// pool(spec, o) — createPool over spec ({rel: {status, head, after}}) with counting readers.
function pool(spec, o = {}) {
  const P = load(POOL_LIB);
  const calls = { head: 0, after: 0 };
  const rows = Object.entries(spec).map(([p, s]) => ({ path: p, status: s.status }));
  const headOf = (p) => {
    calls.head += 1;
    if (o.headThrows) throw new Error("fixture: blob not read");
    return spec[p] && spec[p].head != null ? B(spec[p].head) : null;
  };
  const afterOf = (p) => {
    calls.after += 1;
    return spec[p] && spec[p].after != null ? B(spec[p].after) : null;
  };
  return { pool: P.createPool({ root: root(), rows, headOf, afterOf, merging: !!o.merging }), calls };
}

caseBegin("create-pool-lazy", "hooks/lib/test-gates/move-source-pool.js");
test("createPool reads no blob until a kind is first asked for", () => {
  const { pool: p, calls } = pool({ "tests/bin/old.sh": { status: "D", head: TWO_J } });
  assert.deepStrictEqual(calls, { head: 0, after: 0 });
  assert.ok(p.has("lmCase", "bash", KEY));
  assert.ok(calls.head > 0, JSON.stringify(calls));
});
caseEnd();

caseBegin("unreadable-head-empty-pool", "hooks/lib/test-gates/move-source-pool.js");
test("an unreadable source HEAD blob gives an empty pool and exactly one stderr line", () => {
  const real = process.stderr.write;
  let err = "";
  process.stderr.write = (chunk, ...rest) => {
    err += String(chunk);
    return typeof rest[rest.length - 1] === "function" ? (rest[rest.length - 1](), true) : true;
  };
  let has;
  try {
    const { pool: p } = pool({ "tests/bin/old.sh": { status: "D", head: TWO_J } }, { headThrows: true });
    has = p.has("lmCase", "bash", KEY);
  } finally {
    process.stderr.write = real;
  }
  assert.strictEqual(has, false);
  assert.strictEqual(err.split(/\r?\n/).filter((l) => l.trim()).length, 1, `stderr=[${err}]`);
});
caseEnd();

caseBegin("grown-m-row-leaks-no-file-state", "hooks/lib/test-gates/move-source-pool.js");
test("file-level state comes from a D row, never from an M row whose code grew", () => {
  const grown = MARKERLESS.replace("echo two\n", "echo two\necho three\n");
  const m = pool({ "tests/bin/old.sh": { status: "M", head: MARKERLESS, after: grown } }).pool;
  assert.strictEqual(m.has("cmMarkerless", "bash"), false);
  const bare = sh("bin/foo.sh", [["a", "bin/foo.sh"]], { noHarness: true });
  assert.strictEqual(pool({ "tests/bin/old.sh": { status: "M", head: bare, after: bare + "echo more\n" } }).pool.has("fmHarnessless", "bash"), false);
  assert.strictEqual(pool({ "tests/bin/old.sh": { status: "D", head: MARKERLESS } }).pool.has("cmMarkerless", "bash"), true);
  assert.strictEqual(pool({ "tests/bin/old.sh": { status: "D", head: bare } }).pool.has("fmHarnessless", "bash"), true);
});
caseEnd();

caseBegin("lm-case-head-minus-after", "hooks/lib/test-gates/move-source-pool.js");
test("lmCase per key is HEAD minus after, never below zero", () => {
  const head = sh(MM_HDR, [["j1", "bin/foo.js"], ["j2", "bin/foo.js"], ["p1", "bin/foo.py"]]);
  const aft = sh(MM_HDR, [["j1", "bin/foo.js"], ["p1", "bin/foo.py"], ["p2", "bin/foo.py"]]);
  const { pool: p } = pool({ "tests/bin/old.sh": { status: "M", head, after: aft } });
  assert.ok(p.take("lmCase", "bash", KEY, 1));
  assert.strictEqual(p.has("lmCase", "bash", KEY), false);
  assert.strictEqual(p.has("lmCase", "bash", "case:bin/foo.py"), false);
});
caseEnd();

caseBegin("take-has-remaining", "hooks/lib/test-gates/move-source-pool.js");
test("take consumes one unit per call, has follows it, remaining changes with it", () => {
  const { pool: p } = pool({ "tests/bin/old.sh": { status: "D", head: TWO_J } });
  const before = JSON.stringify(p.remaining("lmCase", "bash"));
  assert.ok(p.has("lmCase", "bash", KEY));
  assert.ok(p.take("lmCase", "bash", KEY, 1));
  assert.notStrictEqual(JSON.stringify(p.remaining("lmCase", "bash")), before);
  assert.ok(p.has("lmCase", "bash", KEY));
  assert.ok(p.take("lmCase", "bash", KEY, 1));
  assert.strictEqual(p.has("lmCase", "bash", KEY), false);
  assert.ok(!p.take("lmCase", "bash", KEY, 1));
});
caseEnd();

caseBegin("merging-empty-pool", "hooks/lib/test-gates/move-source-pool.js");
test("a pool built while merging is empty and reads no blob", () => {
  const { pool: p, calls } = pool({ "tests/bin/old.sh": { status: "D", head: TWO_J } }, { merging: true });
  assert.strictEqual(p.has("lmCase", "bash", KEY), false);
  assert.strictEqual(calls.head, 0);
});
caseEnd();

caseBegin("a-rows-not-sources", "hooks/lib/test-gates/move-source-pool.js");
test("an A row is never a move source", () => {
  const { pool: p } = pool({ "tests/bin/new.sh": { status: "A", head: TWO_J, after: TWO_J } });
  assert.strictEqual(p.has("lmCase", "bash", KEY), false);
});
caseEnd();

caseBegin("archive-and-lib-excluded", "hooks/lib/test-gates/move-source-pool.js");
test("rows under tests/_archive/ and tests/lib/ are not move sources", () => {
  const { pool: p } = pool({
    "tests/_archive/old.sh": { status: "D", head: TWO_J }, "tests/lib/old.sh": { status: "D", head: TWO_J },
  });
  assert.strictEqual(p.has("lmCase", "bash", KEY), false);
});
caseEnd();

caseBegin("per-language-pools", "hooks/lib/test-gates/move-source-pool.js");
test("a bash source fills the bash pool only", () => {
  const { pool: p } = pool({ "tests/bin/old.sh": { status: "D", head: TWO_J } });
  assert.strictEqual(p.has("lmCase", "pytest", KEY), false);
  assert.strictEqual(p.has("lmCase", "js", KEY), false);
  assert.strictEqual(p.has("lmCase", "bash", KEY), true);
});
caseEnd();

caseBegin("lm-header-only-from-dropped-mismatch", "hooks/lib/test-gates/move-source-pool.js");
test("lmHeader holds a source's header tokens only when its mismatch count dropped", () => {
  const dropped = pool({ "tests/bin/old.sh": { status: "D", head: TWO_J } }).pool;
  assert.strictEqual(dropped.has("lmHeader", "bash", "bin/foo.js"), true);
  const edited = TWO_J.replace("echo j1\n", "echo j1-changed\n");
  const same = pool({ "tests/bin/old.sh": { status: "M", head: TWO_J, after: edited } }).pool;
  assert.strictEqual(same.has("lmHeader", "bash", "bin/foo.js"), false);
});
caseEnd();

caseBegin("worktree-rows", "hooks/lib/test-gates/move-source-pool.js");
test("worktreeRows lists D/M rows against HEAD and the new paths (A rows and untracked files)", () => {
  const P = load(POOL_LIB);
  const repo = mkRepo({ "tests/bin/gone.sh": TWO_J, "tests/bin/kept.sh": TWO_J });
  fs.rmSync(path.join(repo, "tests", "bin", "gone.sh"));
  writeRel(repo, "tests/bin/kept.sh", TWO_J + "echo more\n");
  writeRel(repo, "tests/bin/staged.sh", TWO_J);
  git(repo, "add", "--", "tests/bin/staged.sh");
  writeRel(repo, "tests/bin/untracked.sh", TWO_J);
  const { rows, added } = P.worktreeRows(repo, process.env);
  const st = Object.fromEntries(rows.map((r) => [r.path, r.status]));
  assert.strictEqual(st["tests/bin/gone.sh"], "D", JSON.stringify(rows));
  assert.strictEqual(st["tests/bin/kept.sh"], "M", JSON.stringify(rows));
  assert.deepStrictEqual([...added].sort(), ["tests/bin/staged.sh", "tests/bin/untracked.sh"]);
});
caseEnd();

caseBegin("guidance-one-wording-per-layer", "hooks/lib/test-gates/move-source-pool/guidance.js");
test("the commit-time and edit-time guidance differ, and the facade re-exports both unchanged", () => {
  const G = load(path.join(path.dirname(POOL_LIB), "move-source-pool", "guidance.js"));
  const P = load(POOL_LIB);
  assert.match(G.MOVE_SOURCE_GUIDANCE, /in the same commit/);
  assert.match(G.MOVE_SOURCE_GUIDANCE_EDIT, /trim or git mv the source first/);
  assert.notStrictEqual(G.MOVE_SOURCE_GUIDANCE, G.MOVE_SOURCE_GUIDANCE_EDIT);
  assert.strictEqual(P.MOVE_SOURCE_GUIDANCE, G.MOVE_SOURCE_GUIDANCE);
  assert.strictEqual(P.MOVE_SOURCE_GUIDANCE_EDIT, G.MOVE_SOURCE_GUIDANCE_EDIT);
});
caseEnd();

caseBegin("source-pool-cached-per-snapshot","hooks/pre-commit.d/checks/tests-frontmatter/source-pool.js");
test("source-pool.js returns one pool per snapshot (WeakMap cache) and a new one for a new snapshot", async () => {
  const SP = load(SOURCE_POOL);
  const fns = Object.values(SP).filter((v) => typeof v === "function");
  assert.strictEqual(fns.length, 1, `one exported function: ${Object.keys(SP)}`);
  const repo = mkRepo({ "tests/bin/old.sh": TWO_J });
  git(repo, "mv", "tests/bin/old.sh", "tests/bin/renamed.sh");
  const env = process.env;
  const context = await require(path.join(PCD, "context.js")).buildContext({ cfgDir: CHECKOUT, repoTop: repo, env, isTTY: false });
  const snap = async () => require(path.join(PCD, "snapshot.js")).createSnapshot({ repoTop: context.repoTop, env });
  const s1 = await snap();
  const s2 = await snap();
  const arg = (snapshot) => ({ context, snapshot, files: snapshot.files() });
  const a = fns[0](arg(s1));
  assert.ok(a && typeof a.take === "function", "a pool object");
  assert.strictEqual(fns[0](arg(s1)), a);
  assert.notStrictEqual(fns[0](arg(s2)), a);
});
caseEnd();
