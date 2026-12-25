"use strict";
// Tests: bin/select-review-scope.js
// Tags: TL2, review-tests, scope-delta, unchanged, cli, real-git, scope:issue-specific, issue-3143, issue-2929, review-baseline, test-review, pwsh-not-required
// #2327 / #3143: the select-review-scope CLI end to end on real fixture repos. The scope is the
// staged tests. #2929: an implementation-only or detail-only change is SCOPE=unchanged /
// REASON=no-change with no REVIEW line; any tests change is a tests-only delta (no large-change);
// the CLI no longer writes the scope-full: unreviewed marker. A round that was never accepted leaves no
// manifest, only the recorded version of what it sent: the CLI then selects the tests changed since that
// version, stays full with no change, and exits 11 when the version cannot be read.
// TL3 gap (what this test does NOT catch):
// - a real /review-tests run consuming the selection (the skill reads these lines; not exercised here)
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const REPO_ROOT = path.join(__dirname, "..", "..");
const CLI = path.join(REPO_ROOT, "bin", "select-review-scope.js");
const fwd = (p) => p.replace(/\\/g, "/");

const restore = isolate();
const stateIo = require(path.join(REPO_ROOT, "hooks", "workflow-state", "state-io.js"));
const { appendEvents } = require(path.join(REPO_ROOT, "hooks", "workflow-state", "state-io", "events.js"));
const { evaluateCompletionApproval } = require(path.join(REPO_ROOT, "hooks", "workflow-state", "completion-approval.js"));
const { computeReviewScopeManifest, fingerprintOfManifest } = require(path.join(REPO_ROOT, "hooks", "workflow-gate", "review-tests-evidence.js"));
const { writeSentRecord } = require(path.join(REPO_ROOT, "bin", "lib", "test-review-input", "index-record.js"));
const store = require(path.join(REPO_ROOT, "bin", "lib", "review-baseline", "store.js"));
const { manifestOf } = require(path.join(REPO_ROOT, "tests", "lib", "review-scope-fixture.js"));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2327-select-covering-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const shFor = (target) => `#!/usr/bin/env bash\n# Tests: ${target}\n# Tags: t\n`;
const detailPath = (sid) => path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-detail.md`);

function recordManifest(fx) {
  const m = computeReviewScopeManifest(fx.repo, { sessionId: fx.sid });
  assert.strictEqual(m.ok, true, JSON.stringify(m));
  appendEvents(fx.sid, [{
    kind: "step_annotation", step: "review_tests", key: "review_scope_manifest",
    value: manifestOf(m), provenance: "observed", origin: "review-tests-complete",
  }]);
}

let seq = 0;
// A fixture repo with `files` staged; `sid` records that staged scope as the review baseline.
// detail: a body -> the detail step is complete and <plans>/<sid>-detail.md holds it.
function fixture(files, { record = true, detail = null } = {}) {
  seq += 1;
  const repo = path.join(TMP, `repo-${seq}`);
  const sid = `f2327-covering-${seq}`;
  gitInit(repo);
  const git = (...args) => {
    const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 30000 });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr || r.error}`);
  };
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "core.autocrlf", "false");
  const write = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), body);
  };
  const stage = (rels) => git("add", "--", ...rels);
  for (const [rel, body] of Object.entries(files)) write(rel, body);
  stage(Object.keys(files));
  stateIo.writeState(sid, stateIo.createInitialState(sid, { cwd: "." }));
  if (detail !== null) {
    fs.mkdirSync(path.dirname(detailPath(sid)), { recursive: true });
    fs.writeFileSync(detailPath(sid), detail);
    // The approval record rides in the same batch, so the completion boundary approves the detail
    // step whatever CONFIRM_DETAIL the global config file holds (session-inherit is hash-exempt).
    const approval = {
      kind: "plan_approval", step: "detail", source: "session-inherit", reason: "fixture",
      artifact_sha256: null, artifact_session_id: null, artifact_hash_status: "not-applicable",
      provenance: "backfilled", origin: "session-inherit",
    };
    const ev = { kind: "step_status", step: "detail", status: "complete", provenance: "backfilled", origin: "session-inherit" };
    appendEvents(sid, [approval, ev], { origin: "session-inherit", provenance: "backfilled" });
    const st = stateIo.readState(sid);
    assert.strictEqual(st && st.steps && st.steps.detail && st.steps.detail.status, "complete", "fixture: detail step is complete");
    const verdict = evaluateCompletionApproval(sid, "detail", st, { gate: "ON" });
    assert.deepStrictEqual([verdict.approved, verdict.source], [true, "session-inherit"], `fixture: detail approved with the gate ON: ${JSON.stringify(verdict)}`);
  }
  // Edit then stage, so the next run sees a new staged OID.
  const change = (rel, body) => { write(rel, body); stage([rel]); };
  const fx = { repo, sid, git, write, change, root: fwd(repo).replace(/\/+$/, "") };
  if (record) recordManifest(fx);
  return fx;
}

function runCli(fx, extraEnv) {
  const env = { ...process.env, ...(extraEnv || {}) };
  const res = spawnSync(process.execPath, [CLI, "--session", fx.sid, "--worktree", fx.root], { env, encoding: "utf8", timeout: 60000 });
  const lines = String(res.stdout || "").split(/\r?\n/).filter((l) => l !== "").sort();
  const errLines = String(res.stderr || "").split(/\r?\n/).filter((l) => l !== "");
  return { res, lines, errLines };
}
const expectLines = (fx, { scope, reason, review = [], inventory = [], deleted = [] }) => [
  `SCOPE=${scope}`, `REASON=${reason}`,
  ...review.map((r) => `REVIEW\t${fx.root}/${r}`),
  ...deleted.map((r) => `DELETED\t${r}`),
  ...inventory.map((r) => `INVENTORY\t${r}`),
].sort();
function assertRun(out, want) {
  assert.strictEqual(out.res.status, 0, `exit ${out.res.status}; stderr=${out.res.stderr}`);
  assert.deepStrictEqual(out.lines, want, `stdout=${out.res.stdout}\nstderr=${out.res.stderr}`);
  assert.ok(!out.lines.some((l) => l.startsWith("SOURCE\t")), `no SOURCE line: ${out.res.stdout}`);
}
// #2929: unchanged carries no REVIEW line; INVENTORY/DELETED lines are left to the implementation.
function assertUnchangedRun(out) {
  assert.strictEqual(out.res.status, 0, `exit ${out.res.status}; stderr=${out.res.stderr}`);
  assert.ok(out.lines.includes("SCOPE=unchanged"), `stdout=${out.res.stdout}`);
  assert.ok(out.lines.includes("REASON=no-change"), `stdout=${out.res.stdout}`);
  assert.ok(!out.lines.some((l) => l.startsWith("REVIEW\t") || l.startsWith("SOURCE\t")), `no REVIEW/SOURCE line: ${out.res.stdout}`);
}

const BASE = { "tests/cover.sh": shFor("hooks/impl.js"), "tests/u1.sh": shFor("bin/u1.sh"), "tests/u2.sh": shFor("bin/u2.sh"), "hooks/impl.js": "1;\n" };
const FOUR = { "tests/a.sh": shFor("bin/a.sh"), "tests/b.sh": shFor("bin/b.sh"), "tests/c.sh": shFor("bin/c.sh"), "tests/d.sh": shFor("bin/d.sh") };

caseBegin("S1-S3-tests-only-scope", "bin/select-review-scope.js");
test("S1: an implementation-only change is no scope change -> unchanged/no-change, no REVIEW", () => {
  const fx = fixture(BASE);
  fx.change("hooks/impl.js", "2;\n");
  assertUnchangedRun(runCli(fx));
});
test("S2: a tests-only change reviews the changed test; the rest is inventory", () => {
  const fx = fixture(BASE);
  fx.change("tests/u1.sh", `${shFor("bin/u1.sh")}echo changed\n`);
  fx.change("hooks/impl.js", "2;\n");
  assertRun(runCli(fx), expectLines(fx, { scope: "delta", reason: "tests-only", review: ["tests/u1.sh"], inventory: ["tests/cover.sh", "tests/u2.sh"] }));
});
test("S3: a tests-only change over half the tests is still a delta (no large-change)", () => {
  const fx = fixture(FOUR);
  for (const r of ["tests/a.sh", "tests/b.sh", "tests/c.sh"]) fx.change(r, `${shFor("bin/x.sh")}echo changed\n`);
  assertRun(runCli(fx), expectLines(fx, { scope: "delta", reason: "tests-only", review: ["tests/a.sh", "tests/b.sh", "tests/c.sh"], inventory: ["tests/d.sh"] }));
});
caseEnd();

caseBegin("S4-S5-record-and-detail", "bin/select-review-scope.js");
test("S4: no recorded manifest, or a v1 record, is full/no-record", () => {
  const fx = fixture(BASE, { record: false });
  assertRun(runCli(fx), expectLines(fx, { scope: "full", reason: "no-record", review: ["tests/cover.sh", "tests/u1.sh", "tests/u2.sh"] }));
  const v1 = fixture(BASE, { record: false });
  const m = computeReviewScopeManifest(v1.repo, { sessionId: v1.sid });
  appendEvents(v1.sid, [{
    kind: "step_annotation", step: "review_tests", key: "review_scope_manifest",
    value: { v: 1, files: m.files }, provenance: "observed", origin: "review-tests-complete",
  }]);
  assertRun(runCli(v1), expectLines(v1, { scope: "full", reason: "no-record", review: ["tests/cover.sh", "tests/u1.sh", "tests/u2.sh"] }));
});
test("S5: a detail plan edited after the recorded review is unchanged/no-change, as before the edit", () => {
  const fx = fixture(BASE, { detail: "# Detail\nstep 1\n" });
  assertUnchangedRun(runCli(fx));
  fs.writeFileSync(detailPath(fx.sid), "# Detail\nstep 1 revised\n");
  assertUnchangedRun(runCli(fx));
});
test("S6: two runs print identical output and leave state, index and dirs unchanged", () => {
  const fx = fixture(BASE);
  fx.change("tests/u1.sh", `${shFor("bin/u1.sh")}echo changed\n`);
  const statePath = stateIo.getStatePath(fx.sid);
  const lsFiles = () => spawnSync("git", ["-C", fx.repo, "ls-files", "-s"], { encoding: "utf8", timeout: 30000 }).stdout;
  const listDir = (dir, skip) => fs.readdirSync(dir, { recursive: true }).map(String)
    .filter((p) => !skip || !p.split(/[\\/]/).includes(skip)).sort();
  const before = { state: fs.readFileSync(statePath, "utf8"), index: lsFiles(), repo: listDir(fx.repo, ".git") };
  const want = expectLines(fx, { scope: "delta", reason: "tests-only", review: ["tests/u1.sh"], inventory: ["tests/cover.sh", "tests/u2.sh"] });
  const first = runCli(fx);
  const second = runCli(fx);
  assertRun(first, want);
  assertRun(second, want);
  assert.strictEqual(second.res.stdout, first.res.stdout, "stdout is not byte-identical between runs");
  assert.strictEqual(fs.readFileSync(statePath, "utf8"), before.state, "the CLI changed the state file");
  assert.strictEqual(lsFiles(), before.index, "the CLI changed the staged index");
  assert.deepStrictEqual(listDir(fx.repo, ".git"), before.repo, "the CLI left entries in the fixture worktree");
});
caseEnd();

// #2842: a full selection leaves the "review not yet run" evidence the WARNINGS_ACCEPTED exit
// reads; a delta selection removes it. Path: <WORKFLOW_STATE_DIR>/<sid>.control/test-review-unreviewed.txt.
const unreviewedPath = (sid) => path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.control`, "test-review-unreviewed.txt");
const markerLines = (sid) => (fs.existsSync(unreviewedPath(sid)) ? fs.readFileSync(unreviewedPath(sid), "utf8").split(/\r?\n/) : null);
// #3143: the marker's fingerprint covers the files and the detail hash.
const fpNow = (fx) => {
  const m = computeReviewScopeManifest(fx.repo, { sessionId: fx.sid });
  return fingerprintOfManifest(m.files, m.detail);
};
caseBegin("U1-U4-unreviewed-marker", "bin/select-review-scope.js");
// #2929: the selection writes no scope-full: marker; the over-limit:<scope> marker is the assemble's.
test("U1: a full (no-record) or unchanged selection writes no unreviewed marker", () => {
  const scenes = [
    ["no-record", () => fixture(BASE, { record: false })],
    ["no-change", () => {
      const fx = fixture(BASE, { detail: "# Detail\nv1\n" });
      fs.writeFileSync(detailPath(fx.sid), "# Detail\nv2\n");
      return fx;
    }],
  ];
  for (const [reason, arrange] of scenes) {
    const fx = arrange();
    const out = runCli(fx);
    assert.strictEqual(out.res.status, 0, `${reason}: ${out.res.stderr}`);
    assert.ok(out.lines.includes(`REASON=${reason}`), `${reason}: fixture reaches the reason: ${out.res.stdout}`);
    assert.strictEqual(markerLines(fx.sid), null, `${reason}: no unreviewed marker (fingerprint ${fpNow(fx)})`);
  }
});
test("U2: a delta selection removes an earlier unreviewed marker", () => {
  const fx = fixture(BASE);
  fx.change("tests/u1.sh", `${shFor("bin/u1.sh")}echo changed\n`);
  fs.mkdirSync(path.dirname(unreviewedPath(fx.sid)), { recursive: true });
  fs.writeFileSync(unreviewedPath(fx.sid), `scope-full:no-record\n${fpNow(fx)}\n`);
  assertRun(runCli(fx), expectLines(fx, { scope: "delta", reason: "tests-only", review: ["tests/u1.sh"], inventory: ["tests/cover.sh", "tests/u2.sh"] }));
  assert.strictEqual(fs.existsSync(unreviewedPath(fx.sid)), false, "delta clears the marker");
});
test("U3: no state, or an empty scope, writes no marker", () => {
  const noState = fixture(BASE, { record: false });
  fs.rmSync(stateIo.getStatePath(noState.sid), { force: true });
  const r1 = runCli(noState);
  assert.strictEqual(r1.res.status, 0, r1.res.stderr);
  assert.strictEqual(fs.existsSync(unreviewedPath(noState.sid)), false, "no state -> no marker");
  const empty = fixture({ "docs/only.md": "doc\n" }, { record: false });
  const r2 = runCli(empty);
  assert.strictEqual(r2.res.status, 0, r2.res.stderr);
  assert.strictEqual(fs.existsSync(unreviewedPath(empty.sid)), false, "empty scope -> no marker");
});
test("U4: a directory at the marker path is left alone: exit 0, the selection unchanged, no diagnostic", () => {
  const fx = fixture(BASE, { record: false });
  fs.mkdirSync(unreviewedPath(fx.sid), { recursive: true });
  fs.writeFileSync(path.join(unreviewedPath(fx.sid), "blocker"), "x");
  const out = runCli(fx);
  assertRun(out, expectLines(fx, { scope: "full", reason: "no-record", review: ["tests/cover.sh", "tests/u1.sh", "tests/u2.sh"] }));
  assert.strictEqual(out.errLines.length, 0, `no marker write, so no diagnostic: ${out.res.stderr}`);
  assert.ok(fs.statSync(unreviewedPath(fx.sid)).isDirectory(), "the blocker is left alone");
});
caseEnd();

// #2842: mid-merge of a mainline that added 60 tests, the merge-incoming tests leave the scope, so
// a branch test change after the recorded review stays a tests-only delta.
function mergeFixture() {
  const fx = fixture({ "README.md": "seed\n" }, { record: false });
  fx.git("checkout", "-q", "-b", "mainline");
  fx.git("commit", "-qm", "base");
  fx.git("checkout", "-q", "-b", "feature");
  for (const [rel, body] of Object.entries(BASE)) fx.write(rel, body);
  fx.git("add", "--", ...Object.keys(BASE));
  recordManifest(fx);
  fx.git("reset", "-q");
  fx.git("checkout", "-q", "mainline");
  for (let i = 1; i <= 60; i += 1) fx.write(`tests/main-${i}.sh`, shFor(`bin/main-${i}.sh`));
  fx.git("add", "--", "tests/main-*.sh");
  fx.git("commit", "-qm", "main");
  // #3193 D4: only commits reachable from origin's default ref are incoming; mainline is that ref.
  fx.git("update-ref", "refs/remotes/origin/mainline", "mainline");
  fx.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/mainline");
  fx.git("checkout", "-q", "feature");
  fx.git("merge", "-q", "--no-commit", "--no-ff", "mainline");
  fx.git("add", "--", ...Object.keys(BASE));
  fx.change("tests/cover.sh", `${shFor("hooks/impl.js")}echo changed\n`);
  return fx;
}
caseBegin("U6-U7-merging-scope", "bin/select-review-scope.js");
test("U6: merging -> delta/tests-only reviewing only the branch's changed test", () => {
  const fx = mergeFixture();
  assertRun(runCli(fx), expectLines(fx, { scope: "delta", reason: "tests-only", review: ["tests/cover.sh"], inventory: ["tests/u1.sh", "tests/u2.sh"] }));
});
test("U7: undecidable merge state -> main's tests stay in scope and join the delta (no large-change)", () => {
  const fx = mergeFixture();
  fs.writeFileSync(path.join(fx.repo, ".git", "MERGE_HEAD"), "not-an-oid\n");
  const out = runCli(fx);
  assert.strictEqual(out.res.status, 0, out.res.stderr);
  assert.ok(out.lines.includes("SCOPE=delta"), out.res.stdout);
  assert.ok(out.lines.includes("REASON=tests-only"), out.res.stdout);
  assert.strictEqual(out.lines.filter((l) => l.startsWith("REVIEW\t")).length, 61, "the 60 main tests and the changed cover.sh are reviewed");
  assert.strictEqual(out.lines.filter((l) => l.startsWith("INVENTORY\t")).length, 2, "u1.sh and u2.sh are inventory");
});
caseEnd();

// #2929: no manifest, only the recorded version of what an unaccepted round sent.
const FORMAT = "test-review";
const echoTest = (text) => `#!/usr/bin/env bash\n# Tests: bin/x.sh\n# Tags: t\necho ${text}\n`;
// A feature branch over one committed test, with an edited and a new test staged and reviewed in one round
// that recorded their version but no manifest.
function reviewedOnce() {
  seq += 1;
  const repo = path.join(TMP, `recorded-${seq}`);
  const sid = `f2929-select-recorded-${seq}`;
  gitInit(repo);
  const git = (...args) => {
    const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 30000 });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr || r.error}`);
    return r.stdout.trim();
  };
  git("symbolic-ref", "HEAD", "refs/heads/main");
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"], ["core.autocrlf", "false"]]) git("config", k, v);
  const stage = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), echoTest(text));
    git("add", "--", rel);
  };
  stage("tests/a.sh", "base");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "feature/x");
  stage("tests/a.sh", "round-one");
  stage("tests/keep.sh", "keep");
  stateIo.writeState(sid, stateIo.createInitialState(sid, { cwd: "." }));
  writeSentRecord(sid, repo, ["tests/a.sh", "tests/keep.sh"]);
  store.recordBaseline({ sid, format: FORMAT, cwd: repo, sent: store.readSent(sid, FORMAT) });
  return { repo, sid, git, stage, root: fwd(repo) };
}
function assertLines(out, want) {
  assert.strictEqual(out.res.status, 0, `exit ${out.res.status}: ${out.res.stderr}`);
  assert.deepStrictEqual(out.lines, [...want].sort(), out.res.stderr);
}

caseBegin("recorded-version-without-a-manifest-selects-the-change", "bin/select-review-scope.js");
const CHANGES = [
  { name: "edited", edit: (fx) => fx.stage("tests/a.sh", "round-two"), review: ["tests/a.sh"], deleted: [], inventory: ["tests/keep.sh"] },
  { name: "added", edit: (fx) => fx.stage("tests/new.sh", "new"), review: ["tests/new.sh"], deleted: [], inventory: ["tests/a.sh", "tests/keep.sh"] },
  { name: "deleted", edit: (fx) => fx.git("rm", "-q", "-f", "tests/a.sh"), review: [], deleted: ["tests/a.sh"], inventory: ["tests/keep.sh"] },
];
for (const c of CHANGES) {
  test(`a test ${c.name} after the recorded version is the whole delta`, () => {
    const fx = reviewedOnce();
    c.edit(fx);
    assertLines(runCli(fx), [
      "SCOPE=delta", "REASON=tests-only",
      ...c.review.map((r) => `REVIEW\t${fx.root}/${r}`),
      ...c.deleted.map((r) => `DELETED\t${r}`),
      ...c.inventory.map((r) => `INVENTORY\t${r}`),
    ]);
  });
}
caseEnd();

caseBegin("recorded-version-without-a-manifest-and-without-a-change-is-full", "bin/select-review-scope.js");
test("an unchanged tree is full / no-record, never unchanged", () => {
  const fx = reviewedOnce();
  assertLines(runCli(fx), ["SCOPE=full", "REASON=no-record", `REVIEW\t${fx.root}/tests/a.sh`, `REVIEW\t${fx.root}/tests/keep.sh`]);
});
caseEnd();

caseBegin("unreadable-recorded-version-without-a-manifest-is-exit-11", "bin/select-review-scope.js");
test("a recorded version whose tree is gone stops the selection", () => {
  const fx = reviewedOnce();
  fx.stage("tests/a.sh", "round-two");
  const tree = fx.git("rev-parse", `refs/agents-review/${fx.sid}/${FORMAT}^{tree}`);
  fs.rmSync(path.join(fx.repo, ".git", "objects", tree.slice(0, 2), tree.slice(2)));
  const { res, lines } = runCli(fx);
  assert.strictEqual(res.status, 11, res.stderr);
  assert.deepStrictEqual(lines, []);
});
caseEnd();
