"use strict";
// Tests: hooks/workflow-state/state-io/state-lock.js, hooks/workflow-state/state-io/core.js
// Tags: TL2, workflow-state, state-lock, fencing, scope:issue-specific
// The fencing token of the workflow-state lock (#3119 defect 1): a holder that stalled past
// STALE_MS and lost its lock can neither write the state nor unlink its successor's lock.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const F = require("../../lib/run-tests-outcome-fixture");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { check, eq } = F;

const WRITER = path.join(__dirname, "writer-child.js");
const lock = () => F.mod("hooks/workflow-state/state-io/state-lock.js");
const statePath = (sid) => F.mod("hooks/workflow-state/state-io/core.js").getStatePath(sid);
const lockOf = (sid) => `${statePath(sid)}.lock`;
const SUCCESSOR_TOKEN = "successor-token";
const successor = () => JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString(), token: SUCCESSOR_TOKEN });
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (_) { return null; } };
const tokenAt = (p) => (readJson(p) || {}).token;
const rmQuiet = (p) => fs.rmSync(p, { force: true });
// threw(fn) -> the error fn threw, or null.
const threw = (fn) => { try { fn(); return null; } catch (e) { return e; } };
let n = 0;
const scratchLock = () => {
  const d = path.join(F.tmp(), "locks", `l${++n}`);
  fs.mkdirSync(d, { recursive: true });
  return path.join(d, "state.json.lock");
};
const ageOut = (p) => {
  const t = new Date(Date.now() - (lock().STALE_MS + 30000));
  fs.utimesSync(p, t, t);
};

// The stalled holder: its lock ages out, a child writer takes it and records red, a successor
// takes the next lock, and only then does the stalled holder try to append green.
caseBegin("stalled-writer-green-is-discarded", "hooks/workflow-state/state-io/core.js");
function stalledWriterGreenIsDiscarded() {
  const sid = "s-3119-fence-stall";
  F.seed(sid, [F.note("run_outcome", "unknown")]);
  const r = { child: null, error: null };
  lock().withStateLock(sid, () => {
    ageOut(lockOf(sid));
    r.child = spawnSync(process.execPath, [WRITER, sid], { encoding: "utf8", timeout: 30000, env: process.env, cwd: F.tmp() });
    fs.writeFileSync(lockOf(sid), successor());
    r.error = threw(() => F.seed(sid, [F.note("run_outcome", "pass")]));
  });
  check("fixture: the successor writer took the stale lock and wrote red", () => {
    eq([r.child.status, (r.child.stdout || "").trim()], [0, "WROTE"], `[exit, stdout] stderr=${F.show((r.child.stderr || "").slice(0, 300))}`);
  });
  check("the stalled holder's green append throws", () => (r.error ? null : "the append succeeded"));
  check("the state keeps the successor's red", () => eq(F.runTests(sid).run_outcome, "fail", "run_outcome"));
  check("the successor's lock survives the stalled holder's release", () => eq(tokenAt(lockOf(sid)), SUCCESSOR_TOKEN, "lock token"));
  check("the refused write leaves no tmp file", () => {
    if (!r.error) return "the append was not refused, so there is no refused write to check";
    const tmps = fs.readdirSync(path.dirname(statePath(sid))).filter((f) => f.startsWith(path.basename(statePath(sid))) && f.endsWith(".tmp"));
    eq(tmps, [], "tmp files");
  });
  rmQuiet(lockOf(sid));
}
caseEnd();

caseBegin("release-checks-token", "hooks/workflow-state/state-io/state-lock.js");
function releaseChecksToken() {
  const own = scratchLock();
  lock().withStateLockAt(own, () => {});
  check("release: a lock still holding its own token is unlinked", () => eq(fs.existsSync(own), false, "lock exists"));
  const taken = scratchLock();
  lock().withStateLockAt(taken, () => fs.writeFileSync(taken, successor()));
  check("release: a lock a successor took over is left in place", () => eq(tokenAt(taken), SUCCESSOR_TOKEN, "lock token"));
  rmQuiet(taken);
}
caseEnd();

caseBegin("assert-lock-owned-at-throws-when-lost", "hooks/workflow-state/state-io/state-lock.js");
function assertLockOwnedAtThrowsWhenLost() {
  const assert = lock().assertLockOwnedAt;
  const p = scratchLock();
  const r = { untouched: "not run", stolen: "not run", gone: "not run" };
  if (typeof assert === "function") {
    lock().withStateLockAt(p, () => {
      r.untouched = threw(() => assert(p));
      fs.writeFileSync(p, successor());
      r.stolen = threw(() => assert(p));
      fs.unlinkSync(p);
      r.gone = threw(() => assert(p));
    });
  }
  const exported = () => (typeof assert === "function" ? null : "assertLockOwnedAt is not exported");
  check("assertLockOwnedAt: is exported", exported);
  check("assertLockOwnedAt: the holder's own lock passes", () => exported() || (r.untouched === null ? null : `threw ${F.errText(r.untouched)}`));
  check("assertLockOwnedAt: a lock a successor took throws", () => exported() || (r.stolen instanceof Error ? null : "did not throw"));
  check("assertLockOwnedAt: a vanished lock throws", () => exported() || (r.gone instanceof Error ? null : "did not throw"));
  rmQuiet(p);
}
caseEnd();

// A caller that never took the lock (a test writing state directly) is not checked, even when
// someone else's lock file is on disk.
caseBegin("assert-lock-owned-skips-non-holder", "hooks/workflow-state/state-io/state-lock.js");
function assertLockOwnedSkipsNonHolder() {
  const assert = lock().assertLockOwned;
  const sid = "s-3119-fence-none";
  check("assertLockOwned: is exported", () => (typeof assert === "function" ? null : "assertLockOwned is not exported"));
  check("assertLockOwned: no lock held, no lock file -> no throw", () => {
    if (typeof assert !== "function") return "assertLockOwned is not exported";
    const e = threw(() => assert(sid));
    return e ? `threw ${F.errText(e)}` : null;
  });
  check("assertLockOwned: no lock held, another holder's lock file -> no throw", () => {
    if (typeof assert !== "function") return "assertLockOwned is not exported";
    fs.mkdirSync(path.dirname(lockOf(sid)), { recursive: true });
    fs.writeFileSync(lockOf(sid), successor());
    const e = threw(() => assert(sid));
    rmQuiet(lockOf(sid));
    return e ? `threw ${F.errText(e)}` : null;
  });
}
caseEnd();

caseBegin("payload-carries-token", "hooks/workflow-state/state-io/state-lock.js");
function payloadCarriesToken() {
  const p = scratchLock();
  const seen = [];
  for (let i = 0; i < 2; i++) lock().withStateLockAt(p, () => seen.push(readJson(p)));
  check("payload: pid, host and at are still written", () => {
    eq(seen.map((s) => [typeof s.pid, s.host, typeof s.at]), [["number", os.hostname(), "string"], ["number", os.hostname(), "string"]], "[pid, host, at]");
  });
  check("payload: every acquisition writes a non-empty token", () => {
    eq(seen.map((s) => typeof s.token === "string" && s.token.length > 0), [true, true], "token present");
  });
  check("payload: two acquisitions carry different tokens", () => (seen[0].token !== seen[1].token ? null : `tokens=${F.show(seen.map((s) => s.token))}`));
}
caseEnd();

module.exports = {
  successor, SUCCESSOR_TOKEN, tokenAt, stalledWriterGreenIsDiscarded, releaseChecksToken,
  assertLockOwnedAtThrowsWhenLost, assertLockOwnedSkipsNonHolder, payloadCarriesToken,
};
