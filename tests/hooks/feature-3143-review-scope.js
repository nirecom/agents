"use strict";
// Tests: hooks/workflow-gate/review-tests-evidence.js, hooks/workflow-state/review-tests-reopen.js, hooks/workflow-gate/review-tests-checker.js, bin/select-review-scope.js, hooks/workflow-gate/review-scope-delta.js
// Tags: TL2, review-tests, review-scope, detail-hash, fingerprint, reopen, commit-gate, real-git, scope:issue-specific, issue-3143, issue-2929
// #3143 S6: the review scope is the staged tests plus the detail-plan hash (manifest v3). An
// impl-only change leaves review_tests fresh; a test or detail change makes it stale, which the
// commit gate blocks; since #2929 write_code no longer reopens review_tests on stale. A complete
// detail step whose plan cannot be read fails closed (fingerprint-unavailable); a v1 record is missing.
// TL3 gap (what this test does NOT catch):
// - a real /write-code -> /review-tests loop in a live session reacting to the reopen notice
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3143-scope-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const ev = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-evidence.js"));
const { checkReviewTests } = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-checker.js"));
const { reopenReviewTestsAfterWriteCode } = require(path.join(ROOT, "hooks", "workflow-state", "review-tests-reopen.js"));
const { decideReviewScope } = require(path.join(ROOT, "hooks", "workflow-gate", "review-scope-delta.js"));
const stateIo = require(path.join(ROOT, "hooks", "workflow-state", "state-io.js"));
const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events.js"));
const CLI = path.join(ROOT, "bin", "select-review-scope.js");
const { seedManifest, manifestOf } = require(path.join(ROOT, "tests", "lib", "review-scope-fixture.js"));

const INHERIT = { origin: "session-inherit", provenance: "backfilled" };
const HEX16 = /^[0-9a-f]{16}$/;
const detailPath = (sid) => path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-detail.md`);
const stepOf = (sid, step) => { const s = stateIo.readState(sid); return (s && s.steps && s.steps[step]) || {}; };

let seq = 0;
// A fixture repo with `files` staged and a seeded session. detail: "complete" | "skipped" | null
// (pending); detailBody: the plan written to <plans>/<sid>-detail.md (null = no file).
function fixture(files, { detail = null, detailBody = null } = {}) {
  seq += 1;
  const repo = path.join(TMP, `repo-${seq}`).replace(/\\/g, "/");
  const sid = `f3143-scope-${seq}`;
  gitInit(repo);
  const git = (...a) => {
    const r = spawnSync("git", ["-C", repo, ...a], { encoding: "utf8", timeout: 30000 });
    if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr || r.error}`);
  };
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "core.autocrlf", "false");
  const change = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), body);
    git("add", "--", rel);
  };
  for (const [rel, body] of Object.entries(files)) change(rel, body);
  stateIo.writeState(sid, stateIo.createInitialState(sid, { cwd: "." }));
  if (detailBody !== null) {
    fs.mkdirSync(path.dirname(detailPath(sid)), { recursive: true });
    fs.writeFileSync(detailPath(sid), detailBody);
  }
  if (detail === "complete") {
    // An approval record keeps the completion independent of the ambient CONFIRM_DETAIL gate.
    appendEvents(sid, [{ kind: "plan_approval", step: "detail", reason: "fixture approval", source: "session-inherit", artifact_sha256: null, artifact_session_id: null, artifact_hash_status: "not-applicable", ...INHERIT }], INHERIT);
  }
  if (detail) {
    appendEvents(sid, [{ kind: "step_status", step: "detail", status: detail, ...INHERIT }], INHERIT);
    assert.strictEqual(stepOf(sid, "detail").status, detail, `fixture: detail is ${detail}`);
  }
  const manifest = () => ev.computeReviewScopeManifest(repo, { sessionId: sid });
  const current = () => ev.computeReviewScopeFingerprint(repo, { sessionId: sid });
  const record = () => {
    const m = manifest();
    assert.strictEqual(m.ok, true, JSON.stringify(m));
    return manifestOf(m);
  };
  return { repo, sid, change, manifest, current, record };
}
// review_tests recorded complete with `rec` as its review_scope_manifest.
function completeReviewTests(fx, rec) {
  appendEvents(fx.sid, [
    { kind: "step_annotation", step: "review_tests", key: "review_scope_manifest", value: rec, ...INHERIT },
    { kind: "step_status", step: "review_tests", status: "complete", ...INHERIT },
  ], INHERIT);
  assert.strictEqual(stepOf(fx.sid, "review_tests").status, "complete", "fixture: review_tests is complete");
}
const fresh = (fx, rec) => ev.evaluateReviewScopeFreshness({ status: "complete", review_scope_manifest: rec }, fx.current());
const gate = (fx, rec) => checkReviewTests("review_tests", { status: "complete", review_scope_manifest: rec },
  { docsOnly: false, writeTestsEvidenceBypassed: false, repoDir: fx.repo, sessionId: fx.sid });
const reopen = (fx) => reopenReviewTestsAfterWriteCode(fx.sid, fx.repo, "sentinel");

const T1 = { "tests/a.sh": "#!/usr/bin/env bash\n# Tests: hooks/impl.js\n", "hooks/impl.js": "1;\n" };
const IMPL_ONLY = { "hooks/impl.js": "1;\n" };

caseBegin("impl-only-fresh-test-change-stale", "hooks/workflow-gate/review-tests-evidence.js");
test("the manifest holds staged tests only and detail none when the detail step is pending", () => {
  const fx = fixture(T1);
  const m = fx.manifest();
  assert.strictEqual(m.ok, true, JSON.stringify(m));
  assert.deepStrictEqual(Object.keys(m.files), ["tests/a.sh"], "impl paths leave the manifest");
  assert.strictEqual(m.detail, "none");
});
test("an impl-only change after the record stays fresh; a test change goes stale", () => {
  const fx = fixture(T1);
  const rec = fx.record();
  fx.change("hooks/impl.js", "2;\n");
  assert.deepStrictEqual(fresh(fx, rec), { fresh: true, reason: "match" });
  fx.change("tests/a.sh", "#!/usr/bin/env bash\n# Tests: hooks/impl.js\necho changed\n");
  assert.deepStrictEqual(fresh(fx, rec), { fresh: false, reason: "stale" });
});
caseEnd();

caseBegin("detail-hash-in-manifest", "hooks/workflow-gate/review-tests-evidence.js");
test("a skipped detail step gives detail none with no error", () => {
  const fx = fixture(T1, { detail: "skipped" });
  const m = fx.manifest();
  assert.strictEqual(m.ok, true, JSON.stringify(m));
  assert.strictEqual(m.detail, "none");
});
test("a complete detail step gives a 16-hex hash that moves with the plan text", () => {
  const fx = fixture(T1, { detail: "complete", detailBody: "# Detail\nv1\n" });
  const m1 = fx.manifest();
  assert.strictEqual(m1.ok, true, JSON.stringify(m1));
  assert.match(m1.detail, HEX16);
  fs.writeFileSync(detailPath(fx.sid), "# Detail\nv2\n");
  const m2 = fx.manifest();
  assert.match(m2.detail, HEX16);
  assert.notStrictEqual(m2.detail, m1.detail);
});
test("a changed detail of a complete step is stale, and decideReviewScope says unchanged / no-change (#2929)", () => {
  const fx = fixture(T1, { detail: "complete", detailBody: "# Detail\nv1\n" });
  const rec = fx.record();
  fs.writeFileSync(detailPath(fx.sid), "# Detail\nv2\n");
  assert.deepStrictEqual(fresh(fx, rec), { fresh: false, reason: "stale" });
  const r = decideReviewScope(rec, fx.manifest());
  assert.strictEqual(r.scope, "unchanged", JSON.stringify(r));
  assert.strictEqual(r.reason, "no-change");
});
test("C3: with 0 test files a detail change still moves the (non-null) fingerprint", () => {
  const fx = fixture(IMPL_ONLY, { detail: "complete", detailBody: "# Detail\nv1\n" });
  const before = fx.current();
  assert.strictEqual(before.ok, true, JSON.stringify(before));
  assert.strictEqual(before.testCount, 0);
  assert.match(String(before.fingerprint), HEX16, "files empty but detail set -> fingerprint not null");
  fs.writeFileSync(detailPath(fx.sid), "# Detail\nv2\n");
  const afterFp = fx.current().fingerprint;
  assert.match(String(afterFp), HEX16);
  assert.notStrictEqual(afterFp, before.fingerprint);
});
test("the fingerprint is null only for empty files with detail none", () => {
  const fx = fixture(IMPL_ONLY);
  const c = fx.current();
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  assert.strictEqual(c.fingerprint, null);
});
caseEnd();

caseBegin("detail-unreadable-fails-closed", "hooks/workflow-gate/review-tests-checker.js");
test("a complete detail step with an absent or unreadable plan blocks with fingerprint-unavailable", () => {
  const absent = fixture(T1, { detail: "complete" });
  const dir = fixture(T1, { detail: "complete" });
  fs.mkdirSync(detailPath(dir.sid), { recursive: true });
  for (const [label, fx] of [["absent", absent], ["directory", dir]]) {
    assert.deepStrictEqual(fx.manifest(), { ok: false, error: "detail-unreadable" }, label);
    assert.strictEqual(fx.current().ok, false, label);
    assert.deepStrictEqual(gate(fx, seedManifest({})),{ action: "block", reason: "fingerprint-unavailable" }, label);
  }
});
test("no sessionId is detail-unreadable", () => {
  const fx = fixture(T1);
  assert.deepStrictEqual(ev.computeReviewScopeManifest(fx.repo), { ok: false, error: "detail-unreadable" });
});
caseEnd();

caseBegin("v1-record-is-missing", "hooks/workflow-gate/review-tests-evidence.js");
test("a v1 record reads as missing and blocks with fingerprint-missing", () => {
  const fx = fixture(T1);
  const v1 = { v: 1, files: fx.manifest().files };
  assert.deepStrictEqual(fresh(fx, v1), { fresh: false, reason: "missing" });
  assert.deepStrictEqual(gate(fx, v1), { action: "block", reason: "fingerprint-missing" });
});
caseEnd();

// #2929: select-review-scope no longer writes the unreviewed marker (the assemble's exit 21 writes
// over-limit:<scope>); the manifest and current fingerprints still agree.
caseBegin("select-review-scope-fingerprint-matches", "bin/select-review-scope.js");
test("C4: select-review-scope writes no unreviewed marker; the manifest fingerprint is the current one", () => {
  for (const opts of [{}, { detail: "complete", detailBody: "# Detail\nv1\n" }]) {
    const fx = fixture(T1, opts);
    const res = spawnSync(process.execPath, [CLI, "--session", fx.sid, "--worktree", fx.repo], { encoding: "utf8", timeout: 60000 });
    assert.strictEqual(res.status, 0, res.stderr);
    assert.ok(/^REASON=no-record$/m.test(res.stdout), res.stdout);
    const marker = path.join(process.env.WORKFLOW_STATE_DIR, `${fx.sid}.control`, "test-review-unreviewed.txt");
    assert.strictEqual(fs.existsSync(marker), false, `no marker: ${JSON.stringify(opts)}`);
    const m = fx.manifest();
    assert.strictEqual(ev.fingerprintOfManifest(m.files, m.detail), fx.current().fingerprint, JSON.stringify(opts));
  }
});
caseEnd();

const runCli = (fx) => spawnSync(process.execPath, [CLI, "--session", fx.sid, "--worktree", fx.repo], { encoding: "utf8", timeout: 60000 });

caseBegin("select-review-scope-detail-unreadable", "bin/select-review-scope.js");
test("C1: a complete detail step with no plan makes the CLI fail closed (exit 4, no SCOPE)", () => {
  const fx = fixture(T1, { detail: "complete" });
  const res = runCli(fx);
  assert.strictEqual(res.status, 4, res.stderr);
  assert.ok(/review-scope manifest failed: detail-unreadable/.test(res.stderr), res.stderr);
  assert.ok(!/^SCOPE=/m.test(res.stdout), res.stdout);
});
test("C2: write_code reopen with an unreadable plan reports write-code-unavailable and reopens review_tests", () => {
  const fx = fixture(T1, { detail: "complete", detailBody: "# Detail\nv1\n" });
  completeReviewTests(fx, fx.record());
  fs.rmSync(detailPath(fx.sid), { force: true });
  assert.deepStrictEqual(reopen(fx), { kind: "review-tests-reopened", detail: "write-code-unavailable" });
  assert.strictEqual(stepOf(fx.sid, "review_tests").status, "pending");
});
test("C3: 0 staged tests with a complete detail is no-record with a non-null fingerprint and no marker (#2929)", () => {
  const fx = fixture(IMPL_ONLY, { detail: "complete", detailBody: "# Detail\nv1\n" });
  const res = runCli(fx);
  assert.strictEqual(res.status, 0, res.stderr);
  assert.ok(/^REASON=no-record$/m.test(res.stdout), res.stdout);
  const marker = path.join(process.env.WORKFLOW_STATE_DIR, `${fx.sid}.control`, "test-review-unreviewed.txt");
  assert.strictEqual(fs.existsSync(marker), false, "no unreviewed marker");
  assert.match(String(fx.current().fingerprint), HEX16);
});
caseEnd();

caseBegin("zero-tests-only-detail-changed", "hooks/workflow-state/review-tests-reopen.js");
// #2929 Step 13: a stale scope records review_delta_due instead of reopening review_tests.
const assertNotReopened = (fx, label) => {
  const res = reopen(fx);
  assert.notStrictEqual(res.kind, "review-tests-reopened", `${label}: ${JSON.stringify(res)}`);
  assert.strictEqual(stepOf(fx.sid, "review_tests").status, "complete", `${label}: review_tests stays complete`);
};
test("(1) 0 tests, only the detail changed: stale, commit gate blocks, review_tests is not reopened", () => {
  const fx = fixture(IMPL_ONLY, { detail: "complete", detailBody: "# Detail\nv1\n" });
  const rec = fx.record();
  completeReviewTests(fx, rec);
  fs.writeFileSync(detailPath(fx.sid), "# Detail\nv2\n");
  assert.deepStrictEqual(fresh(fx, rec), { fresh: false, reason: "stale" });
  assert.deepStrictEqual(gate(fx, rec), { action: "block", reason: "stale-fingerprint" });
  assertNotReopened(fx, "detail-only");
});
caseEnd();

caseBegin("zero-tests-detail-none", "hooks/workflow-state/review-tests-reopen.js");
test("(2) 0 tests, detail none: fresh, no reopen, the commit gate passes", () => {
  const fx = fixture(IMPL_ONLY);
  const rec = fx.record();
  completeReviewTests(fx, rec);
  fx.change("hooks/impl.js", "2;\n");
  assert.strictEqual(fresh(fx, rec).fresh, true);
  assert.deepStrictEqual(gate(fx, rec), { action: "skip" });
  assert.deepStrictEqual(reopen(fx), {});
  assert.strictEqual(stepOf(fx.sid, "review_tests").status, "complete");
});
caseEnd();

caseBegin("zero-tests-detail-unchanged", "hooks/workflow-gate/review-tests-checker.js");
test("(3) 0 tests, detail complete and unchanged: fresh, no reopen, the commit gate passes", () => {
  const fx = fixture(IMPL_ONLY, { detail: "complete", detailBody: "# Detail\nv1\n" });
  const rec = fx.record();
  completeReviewTests(fx, rec);
  fx.change("hooks/impl.js", "2;\n");
  assert.deepStrictEqual(fresh(fx, rec), { fresh: true, reason: "match" });
  assert.deepStrictEqual(gate(fx, rec), { action: "skip" });
  assert.deepStrictEqual(reopen(fx), {});
});
caseEnd();

caseBegin("test-change-blocks-commit-gate", "hooks/workflow-gate/review-tests-checker.js");
test("a staged test change after a passing review blocks the commit gate with stale-fingerprint", () => {
  const fx = fixture(T1);
  const rec = fx.record();
  completeReviewTests(fx, rec);
  assert.deepStrictEqual(gate(fx, rec), { action: "skip" }, "control: the unchanged scope passes");
  fx.change("tests/a.sh", "#!/usr/bin/env bash\n# Tests: hooks/impl.js\necho changed\n");
  assert.deepStrictEqual(gate(fx, rec), { action: "block", reason: "stale-fingerprint" });
});
caseEnd();

caseBegin("test-change-reopens-review-tests", "hooks/workflow-state/review-tests-reopen.js");
test("a staged test change after a passing review leaves review_tests complete (review_delta_due, #2929)", () => {
  const fx = fixture(T1);
  completeReviewTests(fx, fx.record());
  fx.change("tests/a.sh", "#!/usr/bin/env bash\n# Tests: hooks/impl.js\necho changed\n");
  assertNotReopened(fx, "test-change");
});
caseEnd();

caseBegin("recorded-test-deletion-with-complete-detail-goes-stale", "hooks/workflow-state/review-tests-reopen.js");
test("C1: staging the deletion of a recorded test (detail complete) is stale and blocks the gate; no reopen (#2929)", () => {
  const fx = fixture(T1, { detail: "complete", detailBody: "# Detail\nv1\n" });
  const git = (...a) => {
    const r = spawnSync("git", ["-C", fx.repo, "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", timeout: 30000 });
    assert.strictEqual(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
  };
  git("commit", "-q", "-m", "base");
  fx.change("tests/a.sh", "#!/usr/bin/env bash\n# Tests: hooks/impl.js\necho reviewed\n");
  const rec = fx.record();
  assert.deepStrictEqual(Object.keys(rec.files), ["tests/a.sh"], "fixture: the reviewed test is recorded");
  completeReviewTests(fx, rec);
  assert.deepStrictEqual(gate(fx, rec), { action: "skip" }, "control: the recorded scope passes");
  git("rm", "-q", "-f", "--", "tests/a.sh");
  assert.deepStrictEqual(fresh(fx, rec), { fresh: false, reason: "stale" });
  assert.deepStrictEqual(gate(fx, rec), { action: "block", reason: "stale-fingerprint" });
  assertNotReopened(fx, "deletion");
});
caseEnd();
