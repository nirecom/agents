"use strict";
// Tests: bin/workflow/run-tests-merge-notice, hooks/workflow-gate/run-tests-approval-checker.js
// Tags: TL2, run-tests, baseline-unobserved, merge-to-main, notice, read-only, scope:issue-specific, issue-3193, issue-3093
// #3193 D6 / #3093 S10: after the default branch is merged into the branch, run-tests-merge-notice prints one
// NOTICE= line when the commit gate's own re-computation finds the block accept's scope / digest stale, and
// nothing otherwise (a HEAD that only moved is no longer announced). It is read-only.
// TL3 gap (what this test does NOT catch):
// - /merge-to-main MM-3 actually running the CLI after a failed gh pr merge and relaying the NOTICE line
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3193-notice-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const stateIo = require(path.join(ROOT, "hooks", "workflow-state", "state-io.js"));
const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events.js"));
const BLOCK_BASIS = "baseline-block-accepted";
const CLI = path.join(ROOT, "bin", "workflow", "run-tests-merge-notice");
// The #3093 block-accept fixture: a git repo with an inside test, scope / digest from the test-diff-scope CLI.
const X = require("./feature-3093-block-accept/fixture");
after(() => X.cleanup());

const INHERIT = { origin: "session-inherit", provenance: "backfilled" };
let seq = 0;
// session(basis): run_tests complete with completion_basis `basis`; null leaves run_tests pending.
function session(basis) {
  const sid = `f3193-notice-${++seq}`;
  stateIo.writeState(sid, stateIo.createInitialState(sid, { cwd: "." }));
  if (basis) {
    appendEvents(sid, [
      { kind: "step_annotation", step: "run_tests", key: "completion_basis", value: basis, ...INHERIT },
      { kind: "step_status", step: "run_tests", status: "complete", ...INHERIT },
    ], INHERIT);
    const st = stateIo.readState(sid).steps.run_tests;
    assert.deepStrictEqual([st.status, st.completion_basis], ["complete", basis], "fixture: run_tests seeded");
  }
  return sid;
}
const notice = (sid, cwd) => spawnSync(process.execPath, [CLI, "--session", sid], { encoding: "utf8", cwd: cwd || TMP, env: process.env, timeout: 60000 });
const noticeLines = (out) => String(out || "").split(/\r?\n/).filter((l) => l.startsWith("NOTICE="));
const snapshot = () => {
  const dir = process.env.WORKFLOW_STATE_DIR;
  return Object.fromEntries(fs.readdirSync(dir, { recursive: true }).sort().map((rel) => {
    const abs = path.join(dir, String(rel));
    return [String(rel), fs.statSync(abs).isFile() ? fs.readFileSync(abs, "utf8") : "<dir>"];
  }));
};

// blockAccepted() -> {sid, dir}: run_tests completed by the block accept of tests/t-in.js (inside the diff).
function blockAccepted() {
  const r = X.repo();
  const run = X.failingRun(X.classified(r.dir, [{ path: X.T_IN }]), { head: X.git(r.dir, "rev-parse", "HEAD") });
  const a = X.accept(run.sid, r.dir);
  assert.strictEqual(X.rt(run.sid).completion_basis, BLOCK_BASIS, `fixture: block accept (${a.unapplied})`);
  return { sid: run.sid, dir: r.dir };
}

caseBegin("notice-on-stale-scope-digest", "bin/workflow/run-tests-merge-notice");
test("HEAD moving alone prints nothing; a changed dependency of the accepted row prints one NOTICE= line", () => {
  const { sid, dir } = blockAccepted();
  X.commit(dir, "merge-like empty commit");
  const moved = notice(sid, dir);
  assert.strictEqual(moved.status, 0, moved.stderr);
  assert.deepStrictEqual(noticeLines(moved.stdout), [], "HEAD moved only: no NOTICE");
  X.commit(dir, "incoming change", { "lib/in.js": "module.exports = 12;\n" });
  const stale = notice(sid, dir);
  assert.strictEqual(stale.status, 0, stale.stderr);
  const lines = noticeLines(stale.stdout);
  assert.strictEqual(lines.length, 1, stale.stdout);
  assert.match(lines[0], /run-tests/, "the NOTICE points at re-running /run-tests");
});
caseEnd();

caseBegin("silent-otherwise", "bin/workflow/run-tests-merge-notice");
test("another completion basis, a pending run_tests, or no state file prints nothing", () => {
  for (const [label, sid] of [["baseline-preexisting", session("baseline-preexisting")], ["pending", session(null)], ["no state", "f3193-notice-absent"]]) {
    const r = notice(sid);
    assert.strictEqual(r.stdout, "", `${label}: no output (stderr: ${r.stderr})`);
    if (label !== "no state") assert.strictEqual(r.status, 0, `${label}: ${r.stderr}`);
  }
});
test("a malformed session id is refused and prints no NOTICE", () => {
  const r = notice("../escape");
  assert.notStrictEqual(r.status, 0);
  assert.deepStrictEqual(noticeLines(r.stdout), []);
});
caseEnd();

caseBegin("cli-is-read-only", "bin/workflow/run-tests-merge-notice");
test("the CLI leaves the state dir byte-for-byte unchanged, with and without a NOTICE", () => {
  const sids = [session(BLOCK_BASIS), session("baseline-preexisting")];
  const before = snapshot();
  for (const sid of sids) assert.strictEqual(notice(sid).status, 0);
  assert.deepStrictEqual(snapshot(), before);
});
caseEnd();

caseBegin("notice-shares-gate-recheck", "hooks/workflow-gate/run-tests-approval-checker.js");
test("the NOTICE and the commit gate re-compute alike: fresh is silent and passes, stale notices and blocks", () => {
  const { sid, dir } = blockAccepted();
  assert.deepStrictEqual([noticeLines(notice(sid, dir).stdout).length, X.gate(sid, dir, false).blocked], [0, false], "fresh");
  X.commit(dir, "spec change", { "docs/in-spec.md": "# in spec v9\n" });
  assert.deepStrictEqual([noticeLines(notice(sid, dir).stdout).length, X.gate(sid, dir, true).blocked], [1, true], "stale (.md dep)");
});
caseEnd();
