"use strict";
// Fixture of tests/hooks/feature-3143-review-scope.js: a git repo with staged files, a seeded session, and the
// readers of the review scope. The caller pins the state and plans dirs and passes its temp dir.
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { gitInit } = require("../../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const ev = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-evidence.js"));
const { checkReviewTests } = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-checker.js"));
const { reopenReviewTestsAfterWriteCode } = require(path.join(ROOT, "hooks", "workflow-state", "review-tests-reopen.js"));
const stateIo = require(path.join(ROOT, "hooks", "workflow-state", "state-io.js"));
const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events.js"));
const CLI = path.join(ROOT, "bin", "select-review-scope.js");
const { recordGlossaryCheck } = require(path.join(ROOT, "tests", "lib", "glossary-check-record.js"));
const { manifestOf } =require(path.join(ROOT, "tests", "lib", "review-scope-fixture.js"));

const INHERIT = { origin: "session-inherit", provenance: "backfilled" };
const HEX16 = /^[0-9a-f]{16}$/;
const T1 = { "tests/a.sh": "#!/usr/bin/env bash\n# Tests: hooks/impl.js\n", "hooks/impl.js": "1;\n" };
const IMPL_ONLY = { "hooks/impl.js": "1;\n" };

const detailPath = (sid) => path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-detail.md`);
const stepOf = (sid, step) => { const s = stateIo.readState(sid); return (s && s.steps && s.steps[step]) || {}; };

let seq = 0;
// A fixture repo with `files` staged and a seeded session. detail: "complete" | "skipped" | null
// (pending); detailBody: the plan written to <plans>/<sid>-detail.md (null = no file).
function makeFixture(tmp, files, { detail = null, detailBody = null } = {}) {
  seq += 1;
  const repo = path.join(tmp, `repo-${seq}`).replace(/\\/g, "/");
  const sid = `f3143-scope-${seq}`;
  gitInit(repo);
  const git = (...a) => {
    const r = spawnSync("git", ["-C", repo, "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", timeout: 30000 });
    if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr || r.error}`);
    return r.stdout.trim();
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
  return { repo, sid, git, change, manifest, current, record };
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
const runCli = (fx, env = {}) => spawnSync(process.execPath, [CLI, "--session", fx.sid, "--worktree", fx.repo],
  { encoding: "utf8", timeout: 60000, env: { ...process.env, ...env } });
// The commit gate's block message. The staged tests get a current glossary_check first, so review_tests is
// judged on its review scope.
function blockMessage(fx) {
  const glossary = recordGlossaryCheck(fx.sid, "review_tests", fx.repo);
  assert.strictEqual(glossary.code, 0, `fixture: glossary_check recorded: ${glossary.out}${glossary.err}`);
  const { collectIncompleteSteps } = require(path.join(ROOT, "hooks", "workflow-gate", "commit-gate-steps.js"));
  const { buildIncompleteStepsMessage } = require(path.join(ROOT, "hooks", "workflow-gate", "incomplete-steps-message.js"));
  const { getSkippableSteps } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "session-fields.js"));
  const r = collectIncompleteSteps({
    state: stateIo.readState(fx.sid), commitSnapshot: null, sessionId: fx.sid, repoDir: fx.repo,
    docsOnly: false, isWip: false, skippable: getSkippableSteps(fx.sid),
  });
  return buildIncompleteStepsMessage(r.incomplete, r.incompleteReasons, false);
}

module.exports = { ROOT, ev, HEX16, T1, IMPL_ONLY, detailPath, stepOf, makeFixture, completeReviewTests, fresh, gate, reopen, runCli, blockMessage };
