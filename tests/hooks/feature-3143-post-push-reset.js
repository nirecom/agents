#!/usr/bin/env node
"use strict";
// Tests: hooks/post-push-workflow-reset.js
// Tags: TL2, step-reentry, post-push, workflow-state, hooks, scope:issue-specific, pwsh-not-required
// #3143 S3: the post-push boundary reset of branching_complete (complete -> pending) is one of the
// step_reentry record paths: cause reset, trigger_id delivery:<seq of the pending step_status>.
// The hook wraps markStep in a fail-open try/catch, so a write that throws inside it leaves the step
// complete and the hook silent; the main case catches that by asserting the pending status and the
// event together on the spawned hook, never by trusting its output alone.
// TL3 gap: a live UserPromptSubmit after a real `git push` is not exercised.

const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const X = require("./feature-3143-reentry/fixture");
const { F } = X;
const E = X.env("f3143pp");
after(() => { E.cleanup(); restore(); });

const HOOK = path.join(F.ROOT, "hooks", "post-push-workflow-reset.js");
const git = (args) => spawnSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid"].concat(args),
  { cwd: E.REPO, encoding: "utf8", windowsHide: true });
git(["commit", "--allow-empty", "-m", "fixture"]);
const HEAD = String(git(["rev-parse", "HEAD"]).stdout).trim();

// pushed(tag, current, sha) — a session standing at `current` whose last push was `sha`.
function pushed(tag, current, sha) {
  const sid = X.session(tag, current, [], { cwd: E.REPO });
  F.setTop(sid, { last_pushed_sha: sha });
  return sid;
}
// runHook(sid) -> { status, stdout, stderr } of one spawned UserPromptSubmit run.
function runHook(sid) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ session_id: sid, cwd: E.REPO, hook_event_name: "UserPromptSubmit", prompt: "next task" }),
    env: X.childEnv(E), cwd: E.REPO, encoding: "utf8", timeout: 30000,
  });
  assert.ok(!r.error, `hook did not run: ${r.error && r.error.message}`);
  return { status: r.status, stdout: String(r.stdout), stderr: String(r.stderr) };
}
const pendingSeq = (sid) => X.lastSeq(sid, (e) => e.kind === "step_status" && e.step === "branching_complete" && e.status === "pending");

caseBegin("post-push-records-delivery-reentry", "hooks/post-push-workflow-reset.js");
test("fixture: the repo has a HEAD commit", () => {
  assert.match(HEAD, /^[0-9a-f]{40}$/, "git commit / rev-parse in the fixture repo");
});
test("complete branching_complete at the pushed HEAD: pending plus one delivery step_reentry", () => {
  const sid = pushed("done", "write_tests", HEAD);
  assert.strictEqual(X.statusOf(sid, "branching_complete"), "complete", "fixture: branching_complete is complete");
  const r = runHook(sid);
  assert.match(r.stdout, /Push boundary detected/, `the hook took the boundary branch: ${r.stdout} ${r.stderr}`);
  assert.strictEqual(X.statusOf(sid, "branching_complete"), "pending", "branching_complete is pending");
  const seq = pendingSeq(sid);
  assert.ok(seq > 0, "a pending step_status was written");
  const rec = X.reentries(sid, "branching_complete");
  assert.strictEqual(rec.length, 1, `one step_reentry (a throw swallowed by the hook's try/catch leaves none): ${JSON.stringify(rec)}`);
  assert.strictEqual(rec[0].cause, "reset", JSON.stringify(rec[0]));
  assert.strictEqual(rec[0].trigger_id, `delivery:${seq}`, JSON.stringify(rec[0]));
  assert.strictEqual(X.reentries(sid).length, 1, "no other step gets a step_reentry");
  assert.ok(!F.raw(sid).last_pushed_sha, "last_pushed_sha is cleared");
});
caseEnd();

caseBegin("post-push-skips-non-complete", "hooks/post-push-workflow-reset.js");
test("branching_complete not complete: no step_reentry", () => {
  const sid = pushed("notdone", "branching_complete", HEAD);
  assert.notStrictEqual(X.statusOf(sid, "branching_complete"), "complete", "fixture: branching_complete is not complete");
  runHook(sid);
  assert.strictEqual(X.reentries(sid).length, 0, JSON.stringify(X.reentries(sid)));
});
test("control: HEAD differs from last_pushed_sha: nothing written", () => {
  const sid = pushed("moved", "write_tests", "0".repeat(40));
  const before = X.events(sid).length;
  const r = runHook(sid);
  assert.doesNotMatch(r.stdout, /Push boundary detected/);
  assert.strictEqual(X.events(sid).length, before, "no event written");
  assert.strictEqual(X.statusOf(sid, "branching_complete"), "complete");
});
caseEnd();
