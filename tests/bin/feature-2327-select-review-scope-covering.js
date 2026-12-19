"use strict";
// Tests: bin/select-review-scope.js
// Tags: TL2, review-tests, scope-delta, large-change, detail-changed, cli, real-git, scope:issue-specific, issue-3143
// #2327 / #3143: the select-review-scope CLI end to end on real fixture repos. The scope is the
// staged tests plus the detail-plan hash: an implementation-only change is no change (full
// explicit-rereview, no SOURCE line), a tests-only change is a delta unless it exceeds the
// large-change ratio, and a changed detail plan re-reviews every test (full detail-changed).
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

const BASE = { "tests/cover.sh": shFor("hooks/impl.js"), "tests/u1.sh": shFor("bin/u1.sh"), "tests/u2.sh": shFor("bin/u2.sh"), "hooks/impl.js": "1;\n" };
const FOUR = { "tests/a.sh": shFor("bin/a.sh"), "tests/b.sh": shFor("bin/b.sh"), "tests/c.sh": shFor("bin/c.sh"), "tests/d.sh": shFor("bin/d.sh") };

caseBegin("S1-S3-tests-only-scope", "bin/select-review-scope.js");
test("S1: an implementation-only change is no scope change -> full/explicit-rereview, no SOURCE", () => {
  const fx = fixture(BASE);
  fx.change("hooks/impl.js", "2;\n");
  assertRun(runCli(fx), expectLines(fx, { scope: "full", reason: "explicit-rereview", review: ["tests/cover.sh", "tests/u1.sh", "tests/u2.sh"] }));
});
test("S2: a tests-only change reviews the changed test; the rest is inventory", () => {
  const fx = fixture(BASE);
  fx.change("tests/u1.sh", `${shFor("bin/u1.sh")}echo changed\n`);
  fx.change("hooks/impl.js", "2;\n");
  assertRun(runCli(fx), expectLines(fx, { scope: "delta", reason: "tests-only", review: ["tests/u1.sh"], inventory: ["tests/cover.sh", "tests/u2.sh"] }));
});
test("S3: a tests-only change over half the tests is a full large-change review", () => {
  const fx = fixture(FOUR);
  for (const r of ["tests/a.sh", "tests/b.sh", "tests/c.sh"]) fx.change(r, `${shFor("bin/x.sh")}echo changed\n`);
  assertRun(runCli(fx), expectLines(fx, { scope: "full", reason: "large-change", review: Object.keys(FOUR).sort() }));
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
test("S5: a detail plan edited after the recorded review is full/detail-changed", () => {
  const fx = fixture(BASE, { detail: "# Detail\nstep 1\n" });
  assertRun(runCli(fx), expectLines(fx, { scope: "full", reason: "explicit-rereview", review: ["tests/cover.sh", "tests/u1.sh", "tests/u2.sh"] }));
  fs.writeFileSync(detailPath(fx.sid), "# Detail\nstep 1 revised\n");
  assertRun(runCli(fx), expectLines(fx, { scope: "full", reason: "detail-changed", review: ["tests/cover.sh", "tests/u1.sh", "tests/u2.sh"] }));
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
test("U1: every full reason writes scope-full:<REASON> pinned to the current fingerprint", () => {
  const scenes = [
    ["no-record", () => fixture(BASE, { record: false })],
    ["large-change", () => {
      const fx = fixture(FOUR);
      for (const r of ["tests/a.sh", "tests/b.sh", "tests/c.sh"]) fx.change(r, `${shFor("bin/x.sh")}echo changed\n`);
      return fx;
    }],
    ["detail-changed", () => {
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
    const lines = markerLines(fx.sid);
    assert.ok(lines, `${reason}: the unreviewed marker is written`);
    assert.strictEqual(lines[0], `scope-full:${reason}`, `${reason}: line 1`);
    assert.strictEqual(lines[1], fpNow(fx), `${reason}: line 2 is the current fingerprint`);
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
test("U4: a marker write failure is fail-open: exit 0, the selection unchanged, one stderr line", () => {
  const fx = fixture(BASE, { record: false });
  fs.mkdirSync(unreviewedPath(fx.sid), { recursive: true });
  fs.writeFileSync(path.join(unreviewedPath(fx.sid), "blocker"), "x");
  const out = runCli(fx);
  assertRun(out, expectLines(fx, { scope: "full", reason: "no-record", review: ["tests/cover.sh", "tests/u1.sh", "tests/u2.sh"] }));
  assert.strictEqual(out.errLines.length, 1, `one diagnostic line: ${out.res.stderr}`);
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
test("U7: undecidable merge state -> main's tests stay in scope and the change is full/large-change", () => {
  const fx = mergeFixture();
  fs.writeFileSync(path.join(fx.repo, ".git", "MERGE_HEAD"), "not-an-oid\n");
  const out = runCli(fx);
  assert.strictEqual(out.res.status, 0, out.res.stderr);
  assert.ok(out.lines.includes("SCOPE=full"), out.res.stdout);
  assert.ok(out.lines.includes("REASON=large-change"), out.res.stdout);
  assert.strictEqual(out.lines.filter((l) => l.startsWith("REVIEW\t")).length, 63, "all 63 staged tests are reviewed");
});
caseEnd();
