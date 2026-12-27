"use strict";
// Tests: bin/lib/review-baseline/served.js, bin/lib/review-baseline/records.js, bin/lib/test-review-input/delta-render.js
// Tags: TL1, TL2, scope:issue-specific, issue-2929, review-baseline, test-review, served-reconcile, dropped-pending, real-git
// #2929 Step 19-7: which listed tests of a full test review count as reviewed, from the read record of the
// MCP server, the final answer and the current index and worktree. The rest is Dropped and sent again.
// lang-check: ignore -- the non-ASCII path is the fixture under test.
// TL3 gap (what this test does NOT catch):
// - a real codex reading the listed files and declaring UNREVIEWED: lines in its answer
// Closest-to-action mitigation: tests/bin/TL3-codex-reviewer-mcp-fs.sh; bin/check-verification-gate.sh category: wrapper-exec
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const assert = require("node:assert");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const ROOT = path.join(__dirname, "..", "..");
const LIB = path.join(ROOT, "bin", "lib");
const store = require(path.join(LIB, "review-baseline", "store.js"));
const { deltaTargets } = require(path.join(LIB, "test-review-input", "delta-render.js"));
// Required per call: a missing module then fails each case by name instead of the whole file.
const reconcile = (args) => require(path.join(LIB, "review-baseline", "served.js")).reconcileServed(args);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2929-served-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const FORMAT = "test-review";
const A = "tests/a.sh";
const B = "tests/b.sh";
const ODD = "tests/日本 語$(x).sh";
const V1 = "echo one\necho two\n";
const V2 = "echo one\necho changed\n";
const hash = (algo, text) => crypto.createHash(algo).update(text).digest("hex");
// line(rel, bytes) — the server returned the whole diff of <rel> at the version that holds <bytes>.
const line = (rel, bytes) => JSON.stringify({ kind: "diff-returned", path: rel, blob: hash("sha1", `blob ${Buffer.byteLength(bytes)}\0${bytes}`) });
const servedWhole = (rel, bytes) => JSON.stringify({ kind: "served", path: rel, sha256: hash("sha256", bytes) });

let seq = 0;
// fixture(files) — a repo with <files> staged, and the sent record a full round over all of them writes.
function fixture(files = { [A]: V1, [B]: V1 }) {
  seq += 1;
  const repo = path.join(TMP, `repo-${seq}`);
  gitInit(repo);
  const git = (...args) => {
    const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 30000 });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr || r.error}`);
    return r.stdout.trim();
  };
  git("config", "core.autocrlf", "false");
  const write = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), body);
  };
  const stage = (rel, body) => { write(rel, body); git("add", "--", rel); };
  for (const [rel, body] of Object.entries(files)) stage(rel, body);
  const paths = Object.keys(files);
  const sent = {
    entries: Object.fromEntries(paths.map((p) => [p, git("rev-parse", `:${p}`)])),
    modes: Object.fromEntries(paths.map((p) => [p, "100644"])),
    dropped: [], withheld: [], must_read: paths, base_tree: git("write-tree"), head: null,
  };
  const log = path.join(TMP, `read-${seq}.log`);
  const setLog = (...lines) => fs.writeFileSync(log, lines.map((l) => `${l}\n`).join(""));
  setLog(...paths.map((p) => line(p, fs.readFileSync(path.join(repo, p)))));
  return { repo, sid: `f2929-served-${seq}`, git, write, stage, sent, log, setLog };
}
const settle = (fx, more = {}) => reconcile({ cwd: fx.repo, sent: fx.sent, readLog: fx.log, answer: "APPROVED\n", ...more });
const record = (fx, sent) => {
  store.recordBaseline({ sid: fx.sid, format: FORMAT, cwd: fx.repo, sent, meta: { round: 1, scope: "full" } });
  return store.readBaseline({ sid: fx.sid, format: FORMAT, cwd: fx.repo });
};
// withStderr(fn) -> {out, err}: what fn returned and what it warned.
function withStderr(fn) {
  const real = process.stderr.write;
  let err = "";
  process.stderr.write = (chunk) => { err += chunk; return true; };
  try { return { out: fn(), err }; } finally { process.stderr.write = real; }
}

caseBegin("returned-and-unchanged-is-reviewed", "bin/lib/review-baseline/served.js");
for (const { name, act } of [
  { name: "every file was returned", act: () => {} },
  { name: "a file was read twice, first at an older version", act: (fx) => fx.setLog(line(A, V2), line(A, V1), line(B, V1)) },
  { name: "a file missed first and returned later", act: (fx) => fx.setLog(JSON.stringify({ kind: "unserved", path: A, scope: "target", reason: "missing" }), line(A, V1), line(B, V1)) },
  { name: "a file was rewritten with the same bytes", act: (fx) => fx.write(A, V1) },
  { name: "files that are no target were returned too", act: (fx) => fx.setLog(line("bin/x.js", V2), line(A, V1), line(B, V1)) },
  {
    name: "index and worktree differ by the autocrlf conversion only",
    act: (fx) => {
      fx.git("config", "core.autocrlf", "true");
      fx.write(A, V1.replace(/\n/g, "\r\n"));
    },
  },
  { name: "only the worktree changed after the return", act: (fx) => fx.write(A, V2) },
  { name: "the file left the worktree, not the index", act: (fx) => fs.rmSync(path.join(fx.repo, A)) },
]) {
  test(`${name}: nothing is Dropped`, () => {
    const fx = fixture();
    act(fx);
    const out = settle(fx);
    assert.deepStrictEqual(out.dropped, []);
    assert.deepStrictEqual(out.entries, fx.sent.entries);
  });
}
test("a name with spaces, $() and non-ASCII letters is matched as it is", () => {
  assert.deepStrictEqual(settle(fixture({ [ODD]: V1 })).dropped, []);
});
caseEnd();

// The same name on each path that can drop it: git must be asked for it unquoted, and the answer read as UTF-8.
caseBegin("an-odd-name-is-dropped-too", "bin/lib/review-baseline/served.js");
for (const { name, act, more } of [
  { name: "without a read record, the worktree edited", act: (fx) => fx.write(ODD, V2), more: { readLog: null } },
  { name: "the worktree version returned, the index at another", act: (fx) => { fx.write(ODD, V2); fx.setLog(line(ODD, V2)); } },
  { name: "declared in the answer", act: () => {}, more: { answer: `APPROVED\nUNREVIEWED: ${ODD}\n` } },
]) {
  test(`a name with spaces, $() and non-ASCII letters, ${name}: it is Dropped`, () => {
    const fx = fixture({ [ODD]: V1 });
    act(fx);
    assert.deepStrictEqual(settle(fx, more).dropped, [ODD]);
  });
}
caseEnd();

caseBegin("not-returned-or-changed-is-dropped", "bin/lib/review-baseline/served.js");
for (const { name, act } of [
  { name: "no line in the record", act: (fx) => fx.setLog(line(B, V1)) },
  { name: "only an unserved line", act: (fx) => fx.setLog(JSON.stringify({ kind: "unserved", path: A, scope: "target", reason: "binary" }), line(B, V1)) },
  { name: "only a line that the file itself was served, not its diff", act: (fx) => fx.setLog(servedWhole(A, V1), line(B, V1)) },
  { name: "another version was returned than the sent one", act: (fx) => fx.setLog(line(A, V2), line(B, V1)) },
  { name: "the worktree version was returned but the index holds another", act: (fx) => { fx.write(A, V2); fx.setLog(line(A, V2), line(B, V1)); } },
  { name: "the index changed after the return, the worktree did not", act: (fx) => { fx.stage(A, V2); fx.write(A, V1); } },
  { name: "index and worktree moved on from the sent version, and that was returned", act: (fx) => { fx.stage(A, V2); fx.setLog(line(A, V2), line(B, V1)); } },
  { name: "the sent record names another blob", act: (fx) => { fx.sent.entries[A] = "1".repeat(40); } },
  { name: "the file left the index", act: (fx) => fx.git("rm", "-q", "--cached", A) },
]) {
  test(`${name}: that path is Dropped, the other is not`, () => {
    const fx = fixture();
    act(fx);
    assert.deepStrictEqual(settle(fx).dropped, [A]);
  });
}
caseEnd();

caseBegin("declared-unreviewed-is-dropped", "bin/lib/review-baseline/served.js");
for (const { name, answer, dropped } of [
  { name: "one declared path", answer: `APPROVED\n\nUNREVIEWED: ${A}\n`, dropped: [A] },
  { name: "CRLF line ends", answer: `APPROVED\r\nUNREVIEWED: ${A}\r\n`, dropped: [A] },
  { name: "both paths, one of them twice", answer: `NEEDS_REVISION\n1. [HIGH] x\nUNREVIEWED: ${B}\nUNREVIEWED: ${A}\nUNREVIEWED: ${B}`, dropped: [A, B] },
  { name: "in the middle of a concern", answer: `NEEDS_REVISION\n1. [HIGH] the line UNREVIEWED: ${A} is missing\n`, dropped: [] },
  { name: "an added diff line", answer: `NEEDS_REVISION\n+UNREVIEWED: ${A}\n`, dropped: [] },
  { name: "a diff context line", answer: `NEEDS_REVISION\n UNREVIEWED: ${A}\n`, dropped: [] },
  { name: "a quoted line", answer: `NEEDS_REVISION\n> UNREVIEWED: ${A}\n`, dropped: [] },
]) {
  test(`${name}: Dropped is [${dropped}], with no warning`, () => {
    const { out, err } = withStderr(() => settle(fixture(), { answer }));
    assert.deepStrictEqual(out.dropped.slice().sort(), dropped);
    assert.strictEqual(err, "");
  });
}
for (const { name, declared } of [
  { name: "a path that is no target", declared: "tests/other.sh" },
  { name: "a directory of the targets", declared: "tests" },
  { name: "another spelling of a target", declared: `./${A}` },
]) {
  test(`declaring ${name} changes nothing and warns with the path`, () => {
    const { out, err } = withStderr(() => settle(fixture(), { answer: `APPROVED\nUNREVIEWED: ${declared}\n` }));
    assert.deepStrictEqual(out.dropped, []);
    assert.ok(err.includes(declared), `stderr: ${err}`);
  });
}
caseEnd();

caseBegin("without-a-read-record", "bin/lib/review-baseline/served.js");
for (const { name, act, answer = "APPROVED\n", dropped } of [
  { name: "a clean fallback review", act: () => {}, dropped: [] },
  { name: "a declared path", act: () => {}, answer: `APPROVED\nUNREVIEWED: ${A}\n`, dropped: [A] },
  { name: "a worktree edited since the input was built", act: (fx) => fx.write(A, V2), dropped: [A] },
  { name: "an index moved on since the input was built", act: (fx) => fx.stage(A, V2), dropped: [A] },
]) {
  test(`Claude fallback (readLog null), ${name}: Dropped is [${dropped}]`, () => {
    const fx = fixture();
    act(fx);
    assert.deepStrictEqual(settle(fx, { readLog: null, answer }).dropped, dropped);
  });
}
test("a delta (no must_read) leaves the sent record as it was", () => {
  const fx = fixture();
  fx.sent.must_read = [];
  assert.deepStrictEqual(settle(fx, { readLog: null }).dropped, []);
  assert.deepStrictEqual(settle(fx, { readLog: null }).entries, fx.sent.entries);
});
for (const { name, act } of [
  { name: "is missing", act: (fx) => fs.rmSync(fx.log) },
  { name: "holds a torn line", act: (fx) => fs.writeFileSync(fx.log, `${line(A, V1)}\n{"kind":"ser`) },
]) {
  test(`a read record that ${name} is an error, never an empty record`, () => {
    const fx = fixture();
    act(fx);
    assert.throws(() => settle(fx), (e) => e instanceof store.BaselineError);
  });
}
caseEnd();

caseBegin("records-of-a-grouped-review", "bin/lib/review-baseline/served.js");
const returned = (rel, blob) => JSON.stringify({ kind: "diff-returned", path: rel, blob });
const droppedAfter = (fx, ...log) => { fx.setLog(...log); return settle(fx).dropped; };
test("a returned diff counts as read only when its blob is the one sent", () => {
  const fx = fixture();
  assert.deepStrictEqual(droppedAfter(fx, returned(A, fx.sent.entries[A]), line(B, V1)), []);
  assert.deepStrictEqual(droppedAfter(fx, returned(A, "1".repeat(40)), line(B, V1)), [A]);
});
test("a line of an unknown kind is passed over, with or without a path, and proves nothing", () => {
  const fx = fixture();
  const unknown = [{ kind: "served-plan", name: "outline", from: 1, to: 1, total: 1 }, { kind: "kind-of-tomorrow", path: A }].map((r) => JSON.stringify(r));
  assert.deepStrictEqual(droppedAfter(fx, ...unknown, line(A, V1), line(B, V1)), []);
  assert.deepStrictEqual(droppedAfter(fx, ...unknown, line(B, V1)), [A]);
});
for (const bad of ['{"path":"tests/a.sh"}', '{"kind":5}', "null", '"served"', '{"kind":"diff-returned","path":"tests/a.sh"}', '{"kind":"diff-returned","blob":"1"}', '{"kind":"served-plan"']) {
  test(`the line ${bad} is still an error`, () => {
    const fx = fixture();
    fx.setLog(line(A, V1), line(B, V1), bad);
    assert.throws(() => settle(fx), (e) => e instanceof store.BaselineError);
  });
}
caseEnd();

caseBegin("must-read-survives-the-sent-record", "bin/lib/review-baseline/records.js");
test("writeSent then readSent keeps must_read", () => {
  const fx = fixture();
  store.writeSent(fx.sid, FORMAT, fx.sent);
  assert.deepStrictEqual(store.readSent(fx.sid, FORMAT).must_read, [A, B]);
});
caseEnd();

caseBegin("dropped-never-enters-the-first-record", "bin/lib/review-baseline/served.js");
test("the first full records the returned path only, and what the index held besides the targets", () => {
  const fx = fixture();
  fx.stage("bin/x.js", "1\n");
  fx.sent.base_tree = fx.git("write-tree");
  fx.setLog(line(B, V1));
  const rec = record(fx, settle(fx));
  assert.deepStrictEqual(Object.keys(rec.entries).sort(), ["bin/x.js", B]);
  assert.deepStrictEqual(store.readDropped(fx.sid, FORMAT).record.paths, [A]);
});
test("a path withheld when the input was built stays Dropped and out of the record", () => {
  const fx = fixture();
  fx.sent.must_read = [B];
  fx.sent.dropped = [A];
  const rec = record(fx, settle(fx));
  assert.deepStrictEqual(Object.keys(rec.entries), [B]);
  assert.deepStrictEqual(store.readDropped(fx.sid, FORMAT).record.paths, [A]);
});
test("a deleted test is settled without having been read", () => {
  const fx = fixture();
  fx.git("rm", "-q", "--cached", A);
  Object.assign(fx.sent, { must_read: [B], base_tree: fx.git("write-tree") });
  fx.sent.entries[A] = "-";
  const out = settle(fx);
  assert.deepStrictEqual(out.dropped, []);
  assert.deepStrictEqual(Object.keys(record(fx, out).entries), [B]);
});
test("with an earlier record a Dropped path keeps its earlier version", () => {
  const fx = fixture();
  const first = record(fx, settle(fx));
  fx.stage(A, V2);
  fx.sent.entries[A] = fx.git("rev-parse", `:${A}`);
  fx.sent.base_tree = fx.git("write-tree");
  assert.strictEqual(record(fx, settle(fx)).entries[A], first.entries[A]);
});
caseEnd();

caseBegin("a-dropped-path-is-sent-whole-next", "bin/lib/test-review-input/delta-render.js");
for (const manifest of [false, true]) {
  test(`the next delta carries the whole body, manifest ${manifest ? "holding" : "without"} its oid`, () => {
    const fx = fixture();
    fx.setLog(line(B, V1));
    record(fx, settle(fx));
    if (manifest) {
      const io = require(path.join(ROOT, "hooks", "workflow-state", "state-io.js"));
      const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events.js"));
      const { latestRecordedManifest } = require(path.join(ROOT, "hooks", "workflow-gate", "review-scope-delta.js"));
      const { manifestOf } = require("../lib/review-scope-fixture");
      io.writeState(fx.sid, io.createInitialState(fx.sid, { cwd: "." }));
      appendEvents(fx.sid, [{
        kind: "step_annotation", step: "review_tests", key: "review_scope_manifest",
        value: manifestOf({ files: fx.sent.entries }), provenance: "observed", origin: "review-tests-complete",
      }]);
      assert.strictEqual(latestRecordedManifest(io.readState(fx.sid).events).files[A], fx.sent.entries[A], "fixture: the manifest holds the oid");
    }
    assert.deepStrictEqual(deltaTargets(fx.repo, fx.sid, [A]), [{ rel: A, body: V1, info: "" }]);
  });
}
caseEnd();
