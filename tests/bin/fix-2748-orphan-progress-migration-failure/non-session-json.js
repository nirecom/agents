"use strict";
// Private cases of tests/bin/fix-2748-orphan-progress-migration-failure.js: #3205 D1 and D3 (D2 lives in the dispatcher).
// D1: a non-session JSON record is neither a state nor an unreadable state (before the fix it lands in states).
// D3: the shape is judged per enumerated file, so a legacy-root entry is not judged by the new-root `<sid>.json`.
// D4: an enumerated `<sid>.json` that cannot be read (EACCES) is still reported as unreadable.

const { caseBegin, caseEnd } = require("../../lib/harness");
const { test } = require("node:test");
const { noNewFailures } = require("../../lib/case-verdict");
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { M, SCRATCH, failureCount, samePath } = require("../fix-2748-orphan-progress-migration/shared");
const { check, show, cli, why, setup } = M;
const DISCOVER = path.join(__dirname, "..", "..", "..", "hooks", "lib", "temporary-migrations", "orphan-progress-file", "discover");
const pmRecord = require("../../../hooks/lib/temporary-migrations/pm-id-split/record");
const pmFieldKept = require("../../../bin/lib/tracker-fields/pm-field-kept");

// discoverNow() -> discover() of the pinned roots, or { error } when it throws.
function discoverNow() {
  try { return require(DISCOVER).discover(); } catch (e) { return { error: String(e && e.message), chains: [], unreadable: [] }; }
}
module.exports = { discoverNow };

// D1: the two records written by their real writers are skipped; the session chain beside them is reported as before.
// Before the fix readState normalizes each record as v1, so it lands in states (never in unreadable).
caseBegin("non-session-record-not-unreadable", "hooks/lib/temporary-migrations/orphan-progress-file/discover.js");
test("non-session-record-not-unreadable", () => noNewFailures(failureCount, () => {
  const { firstSid, downstreamSid } = setup("d1");
  pmRecord.write({ local_done_at: new Date().toISOString(), notes_done_at: new Date().toISOString() });
  pmFieldKept.recordKept("o/1");
  const res = discoverNow();
  const chain = res.chains.find((c) => c.firstSid === firstSid);
  check("D1: discover() does not throw", () => (res.error ? res.error : undefined));
  for (const stem of ["pm-id-migration", "tracker-pm-field-kept"]) {
    check(`D1: ${stem}.json is not reported as an unreadable state`, () => (!res.unreadable.includes(stem) ? undefined : `unreadable=${show(res.unreadable)}`));
    check(`D1: ${stem}.json is not read as a state`, () => (!chain || !chain.states.has(stem) ? undefined : `states has ${stem}`));
  }
  check("D1: the session chain is still reported with its session-downstream", () => (chain && chain.downstreams.map((d) => d.sid).join(",") === downstreamSid
    ? undefined : `chains=${show(res.chains.map((c) => [c.firstSid, c.downstreams.map((d) => d.sid)]))}`));
  const r = cli([]);
  check("D1: the full dry-run exits 0 with no unreadable-state report", () => (r.status === 0 && !String(r.stderr).includes("cannot read the state") ? undefined : why(r)));
}));
caseEnd();

// D3: without the pin, the new root holds a non-session `{"version":5}` `<sid>.json` and the legacy root a real state
// of the same sid. readState(sid) reads the new-root file (getStatePath prefers it); version 5 is not normalized and
// has no events, so it is null. The new-root entry fails the shape and is skipped; the legacy entry passes it and its
// null readState makes the sid unreadable, before and after #3205. Judging the shape via getStatePath(sid) would skip both.
caseBegin("new-root-non-session-shadows-legacy-state", "hooks/lib/temporary-migrations/orphan-progress-file/discover.js");
test("new-root-non-session-shadows-legacy-state", () => noNewFailures(failureCount, () => {
  const { LEGACY_ROOT } = require("../../../hooks/lib/temporary-migrations/state-dir-relocation/legacy");
  const home = path.join(SCRATCH, "d3-home");
  const newRoot = path.join(home, ".workflow-state");
  fs.mkdirSync(newRoot, { recursive: true });
  fs.mkdirSync(LEGACY_ROOT(home), { recursive: true });
  fs.mkdirSync(path.join(home, ".workflow-plans"), { recursive: true });
  fs.writeFileSync(path.join(newRoot, "d3-sid.json"), '{"version":5}');
  fs.writeFileSync(path.join(LEGACY_ROOT(home), "d3-sid.json"), JSON.stringify({ version: 5, session_id: "d3-sid", created_at: new Date().toISOString(), events: [] }));
  const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home });
  for (const k of ["WORKFLOW_STATE_DIR", "WORKFLOW_PLANS_DIR", "CLAUDE_CODE_SESSION_ID"]) delete env[k];
  const script = "const os=require('os');if(os.homedir()!==process.argv[1]){console.log('HOME-NOT-PINNED');process.exit(3)}" +
    "console.log(JSON.stringify(require(process.argv[2]).discover().unreadable))";
  const r = spawnSync(process.execPath, ["-e", script, home, DISCOVER], { cwd: home, env, encoding: "utf8", timeout: 60000 });
  let unreadable = null;
  try { unreadable = JSON.parse(String(r.stdout).trim().split(/\r?\n/).pop()); } catch (_) { unreadable = null; }
  check("D3: the child ran discover() with the temp home", () => (r.status === 0 && Array.isArray(unreadable) ? undefined : why(r)));
  check("D3: the shadowed sid d3-sid is reported as an unreadable state", () => (Array.isArray(unreadable) && unreadable.includes("d3-sid") ? undefined : `unreadable=${show(unreadable)}`));
}));
caseEnd();

// D4: the bytes are a valid session state, but every fs.readFileSync of that one path throws EACCES. The pin makes
// discover's raw read of the enumerated file and readState's read the same path, so both fail; the sid must stay
// in unreadable, never be skipped as "not session state shaped".
caseBegin("read-failure-state-still-unreadable", "hooks/lib/temporary-migrations/orphan-progress-file/discover.js");
test("read-failure-state-still-unreadable", () => noNewFailures(failureCount, () => {
  setup("d4");
  const target = M.F.statePath("d4-eacces");
  fs.writeFileSync(target, JSON.stringify({ version: 5, session_id: "d4-eacces", created_at: new Date().toISOString(), events: [] }));
  const real = fs.readFileSync;
  let thrown = 0;
  fs.readFileSync = function stubbed(p, ...rest) {
    if (typeof p === "string" && samePath(p, target)) {
      thrown += 1;
      throw Object.assign(new Error("EACCES: d4 injected at fs.readFileSync"), { code: "EACCES" });
    }
    return real.call(fs, p, ...rest);
  };
  let res;
  try { res = discoverNow(); } finally { fs.readFileSync = real; }
  check("D4: discover() does not throw", () => (res.error ? res.error : undefined));
  check("D4: the read of d4-eacces.json was attempted and failed", () => (thrown > 0 ? undefined : "readFileSync never hit the target"));
  check("D4: the unreadable d4-eacces.json is reported as an unreadable state", () => (res.unreadable.includes("d4-eacces") ? undefined : `unreadable=${show(res.unreadable)}`));
}));
caseEnd();
