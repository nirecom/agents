"use strict";
// Tests: bin/worktree-notes-triage/resolve.js
// Tags: TL2, scope:issue-specific, worktree-notes-triage, control-dir, issue-3380
// #3380: the env-json branch reads final-report-env.json only from <state dir>/<sid>.control/.
// No --worktree, --issue or --pr-branch is passed, so only that branch can find the notes.
// TL3 gap (what this test does NOT catch):
// - a real session-close notes promotion calling resolve
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "notes-env-location-"));
const HOME = path.join(TMP, "home");
const NOTES_DIR = path.join(TMP, "notes");
const NOTES = path.join(NOTES_DIR, "WORKTREE_NOTES.md");
fs.mkdirSync(HOME);
fs.mkdirSync(NOTES_DIR);
fs.writeFileSync(NOTES, "# notes\n");
const CLI = path.join(__dirname, "..", "..", "bin", "worktree-notes-triage");
const STATE = process.env.WORKFLOW_STATE_DIR;
const PLANS = process.env.WORKFLOW_PLANS_DIR;
after(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
  restore();
});

const ENV_JSON = JSON.stringify({ NOTES_BACKUP_PATH: NOTES_DIR });
const current = (sid) => path.join(STATE, `${sid}.control`, "final-report-env.json");
const retired = (sid) => path.join(PLANS, `${sid}-final-report-env.json`);
function put(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
function resolveNotes(sid) {
  const r = spawnSync(process.execPath, [CLI, "resolve", "--caller", "session-close", "--session-id", sid], {
    cwd: TMP, env: { ...process.env, HOME, USERPROFILE: HOME }, encoding: "utf8", timeout: 60000,
  });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const UNRESOLVED = { action: "skip", skipReason: "notes-path-unresolved" };

caseBegin("control-dir-env-used", "bin/worktree-notes-triage/resolve.js");
test("promotes the notes named by the env file in the control dir", () => {
  const sid = "sid-current";
  put(current(sid), ENV_JSON);
  assert.deepStrictEqual(resolveNotes(sid), { action: "promote", resolvedVia: "env-json", notesPath: path.resolve(NOTES) });
});
caseEnd();

caseBegin("retired-env-ignored", "bin/worktree-notes-triage/resolve.js");
test("does not read the same env file from the retired plans-dir location", () => {
  const sid = "sid-retired";
  put(retired(sid), ENV_JSON);
  assert.deepStrictEqual(resolveNotes(sid), UNRESOLVED);
});
caseEnd();

caseBegin("corrupt-env-skips", "bin/worktree-notes-triage/resolve.js");
test("skips on a corrupt env file without falling back to the retired copy", () => {
  const sid = "sid-corrupt";
  put(current(sid), "{ broken");
  put(retired(sid), ENV_JSON);
  assert.deepStrictEqual(resolveNotes(sid), UNRESOLVED);
});
caseEnd();
