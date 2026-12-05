"use strict";
// Tests: hooks/lib/temporary-migrations/state-dir-relocation/move.js, hooks/workflow-state/state-io/state-lock.js
// Tags: TL2, workflow-state, state-lock, fencing, relocation, scope:issue-specific
// The relocation commit (the <new>/<sid>.json rename) checks the new-root lock it took with
// withStateLockAt: when a successor took it before the commit, the move fails and rolls back.
// Each move runs in a child whose home is a throwaway directory and whose state-root pin is removed.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const F = require("../../lib/run-tests-outcome-fixture");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { check, eq } = F;
const { SUCCESSOR_TOKEN, tokenAt } = require("./fencing");

const CHILD = path.join(__dirname, "relocate-child.js");
const sidOf = (k) => `0000000${k}-0000-4000-8000-00000000000${k}`;

// seedLegacy(home, sid) -> the legacy root holding one session (json and control dir).
function seedLegacy(home, sid) {
  const leg = path.join(home, ".claude", "projects", "workflow");
  fs.mkdirSync(path.join(leg, `${sid}.control`), { recursive: true });
  fs.writeFileSync(path.join(leg, `${sid}.json`), `${JSON.stringify({ session_id: sid, created_at: "2026-01-01T00:00:00.000Z" })}\n`);
  fs.writeFileSync(path.join(leg, `${sid}.control`, "supervisor-state.json"), '{"layer1":{"findings":[]}}\n');
  return leg;
}

function move(tag, k, mode) {
  const home = path.join(F.tmp(), "homes", tag);
  fs.mkdirSync(home, { recursive: true });
  const sid = sidOf(k);
  const leg = seedLegacy(home, sid);
  const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home, RELOCATE_FIXTURE_HOME: home });
  for (const name of ["WORKFLOW_STATE_DIR", ["CLAUDE", "WORKFLOW_DIR"].join("_"), "STATE_RELOCATION_FAULT", "STATE_RELOCATION_LOCK_TIMEOUT_MS"]) delete env[name];
  const r = spawnSync(process.execPath, [CHILD, sid, mode], { encoding: "utf8", timeout: 30000, env, cwd: F.tmp() });
  const out = (r.stdout || "").replace(/\r/g, "").trim();
  if (/^HOME_NOT_PINNED/.test(out)) throw new Error(`fixture: the child's home is not the fixture home: ${out}`);
  return { sid, leg, newRoot: path.join(home, ".workflow-state"), out, status: r.status, stderr: r.stderr || "" };
}

caseBegin("commit-without-steal-relocates", "hooks/lib/temporary-migrations/state-dir-relocation/move.js");
function commitWithoutStealRelocates() {
  const m = move("plain", 1, "none");
  check("relocation (no steal): RELOCATED", () => (/^RELOCATED /.test(m.out) ? null : `out=${F.show(m.out)} stderr=${F.show(m.stderr.slice(0, 300))}`));
  check("relocation (no steal): the json is committed in the new root", () => eq(fs.existsSync(path.join(m.newRoot, `${m.sid}.json`)), true, "new json"));
  check("relocation (no steal): its own new-root lock is released", () => eq(fs.existsSync(path.join(m.newRoot, `${m.sid}.json.lock`)), false, "lock left"));
}
caseEnd();

caseBegin("commit-after-steal-fails", "hooks/lib/temporary-migrations/state-dir-relocation/move.js");
function commitAfterStealFails() {
  const m = move("steal", 2, "steal");
  check("relocation (lock stolen before the commit): RELOCATE_FAILED", () => (/^RELOCATE_FAILED /.test(m.out) ? null : `out=${F.show(m.out)}`));
  check("relocation (lock stolen): no json is committed in the new root", () => eq(fs.existsSync(path.join(m.newRoot, `${m.sid}.json`)), false, "new json"));
  check("relocation (lock stolen): the legacy json stays authoritative", () => eq(fs.existsSync(path.join(m.leg, `${m.sid}.json`)), true, "legacy json"));
  check("relocation (lock stolen): the successor's lock is left in place", () => eq(tokenAt(path.join(m.newRoot, `${m.sid}.json.lock`)), SUCCESSOR_TOKEN, "lock token"));
}
caseEnd();

module.exports = { commitWithoutStealRelocates, commitAfterStealFails };
