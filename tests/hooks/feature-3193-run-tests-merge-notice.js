"use strict";
// Tests: bin/workflow/run-tests-merge-notice, hooks/workflow-gate/run-tests-approval-checker.js
// Tags: TL2, run-tests, baseline-unobserved, merge-to-main, notice, read-only, scope:issue-specific, issue-3193
// #3193 D6: after the default branch is merged into the branch, run-tests-merge-notice prints one NOTICE=
// line only when run_tests was completed by an approval of an unobserved base, and nothing otherwise. It is
// read-only, and its re-approval wording is the commit-gate checker's exported REAPPROVE, not a copy.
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
const { BASELINE_UNOBSERVED_BASIS } = require(path.join(ROOT, "hooks", "lib", "run-tests-completion-note"));
const CHECKER = path.join(ROOT, "hooks", "workflow-gate", "run-tests-approval-checker.js");
const CLI = path.join(ROOT, "bin", "workflow", "run-tests-merge-notice");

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
const notice = (sid) => spawnSync(process.execPath, [CLI, "--session", sid], { encoding: "utf8", cwd: TMP, env: process.env, timeout: 30000 });
const noticeLines = (out) => String(out || "").split(/\r?\n/).filter((l) => l.startsWith("NOTICE="));
const snapshot = () => {
  const dir = process.env.WORKFLOW_STATE_DIR;
  return Object.fromEntries(fs.readdirSync(dir, { recursive: true }).sort().map((rel) => {
    const abs = path.join(dir, String(rel));
    return [String(rel), fs.statSync(abs).isFile() ? fs.readFileSync(abs, "utf8") : "<dir>"];
  }));
};

caseBegin("notice-on-baseline-unobserved", "bin/workflow/run-tests-merge-notice");
test("a run_tests completed by an unobserved-base approval prints one NOTICE= line carrying REAPPROVE", () => {
  const { REAPPROVE } = require(CHECKER);
  const r = notice(session(BASELINE_UNOBSERVED_BASIS));
  assert.strictEqual(r.status, 0, r.stderr);
  const lines = noticeLines(r.stdout);
  assert.strictEqual(lines.length, 1, r.stdout);
  assert.ok(typeof REAPPROVE === "string" && lines[0].includes(REAPPROVE), `NOTICE carries the checker's REAPPROVE:\n${r.stdout}`);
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
  const sids = [session(BASELINE_UNOBSERVED_BASIS), session("baseline-preexisting")];
  const before = snapshot();
  for (const sid of sids) assert.strictEqual(notice(sid).status, 0);
  assert.deepStrictEqual(snapshot(), before);
});
caseEnd();

caseBegin("reapprove-shared-with-checker", "hooks/workflow-gate/run-tests-approval-checker.js");
test("REAPPROVE is exported and is the wording the commit-gate block reason carries", () => {
  const checker = require(CHECKER);
  assert.strictEqual(typeof checker.REAPPROVE, "string");
  assert.ok(checker.REAPPROVE.length > 0);
  const r = checker.checkUnobservedApproval({ completion_basis: BASELINE_UNOBSERVED_BASIS }, { repoDir: TMP, docsOnly: false });
  assert.strictEqual(r.action, "block");
  assert.ok(r.reason.includes(checker.REAPPROVE), r.reason);
  assert.deepStrictEqual(checker.checkUnobservedApproval({ completion_basis: "baseline-preexisting" }, { repoDir: TMP, docsOnly: false }), { action: "pass" });
});
caseEnd();
