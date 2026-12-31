"use strict";
// Tests: bin/worker-dispatch/workers/issue-close-finalize/paths.js
// Tags: TL2, scope:issue-specific, issue-close-finalize, control-dir, issue-3380
// #3380: the finalize binding record is read only from <state dir>/<sid>.control/, and a recorded
// plans-dir state path no longer counts as the same state file.
// Driven through state.checkBinding, the gate that consumes bindingPath and bindingStateMatches.
// TL3 gap (what this test does NOT catch):
// - a real /issue-close-finalize run dispatching the worker across passes
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "binding-location-"));
const SAVED = ["HOME", "USERPROFILE"].map((k) => [k, process.env[k]]);
process.env.HOME = TMP;
process.env.USERPROFILE = TMP;
const STATE = process.env.WORKFLOW_STATE_DIR;
const PLANS = process.env.WORKFLOW_PLANS_DIR;
after(() => {
  for (const [k, v] of SAVED) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  fs.rmSync(TMP, { recursive: true, force: true });
  restore();
});

const { checkBinding } = require("../../bin/worker-dispatch/workers/issue-close-finalize/state");

const ROOT_ISSUE = 7;
const REPO = "owner/repo";
const MAIN = path.join(TMP, "main");
const controlDir = (sid) => path.join(STATE, `${sid}.control`);
const statePathOf = (sid) => path.join(controlDir(sid), `finalize-state-${ROOT_ISSUE}.json`);
const currentBinding = (sid) => path.join(controlDir(sid), `finalize-binding-${ROOT_ISSUE}.json`);
const retiredBinding = (sid) => path.join(PLANS, `${sid}-finalize-binding-${ROOT_ISSUE}.json`);

function writeBinding(file, sid, recordedStatePath) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    session_id: sid, root_issue_number: ROOT_ISSUE, owner_repo: REPO,
    target_main_root: MAIN, state_file_path: recordedStatePath,
  }));
}

const check = (sid) => checkBinding(
  { session_id: sid, root_issue_number: ROOT_ISSUE, owner_repo: REPO, state_file_path: statePathOf(sid) },
  { root_issue_number: ROOT_ISSUE, owner_repo: REPO, target_main_root: MAIN },
  { anchors: { targetMainRoot: MAIN } },
);

caseBegin("control-dir-binding-accepted", "bin/worker-dispatch/workers/issue-close-finalize/paths.js");
test("accepts the binding record in the control dir", () => {
  const sid = "sid-current";
  writeBinding(currentBinding(sid), sid, statePathOf(sid));
  assert.strictEqual(check(sid), null);
});
caseEnd();

caseBegin("retired-binding-ignored", "bin/worker-dispatch/workers/issue-close-finalize/paths.js");
test("does not read the same record from the retired plans-dir location", () => {
  const sid = "sid-retired";
  writeBinding(retiredBinding(sid), sid, statePathOf(sid));
  assert.match(String(check(sid)), /binding record could not be read/);
});
caseEnd();

caseBegin("retired-state-path-rejected", "bin/worker-dispatch/workers/issue-close-finalize/paths.js");
test("rejects a binding that records the retired state file path", () => {
  const sid = "sid-old-state";
  writeBinding(currentBinding(sid), sid, path.join(PLANS, `${sid}-finalize-state-${ROOT_ISSUE}.json`));
  assert.match(String(check(sid)), /points at a different state file/);
});
caseEnd();

caseBegin("control-dir-not-a-directory", "bin/worker-dispatch/workers/issue-close-finalize/paths.js");
test("reports the record unreachable when <sid>.control is a regular file", () => {
  const sid = "sid-blocked";
  fs.writeFileSync(controlDir(sid), "x");
  assert.match(String(check(sid)), /unreachable: .*is not a real directory/);
});
caseEnd();
