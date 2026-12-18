"use strict";
// Fragment of tests/hooks/feature-3228-session-census.js: the claim cases (T-W1..2) of the #3228 detail plan — the
// write-context phase of /workflow-init calls claimFor(sessionId, refsOf(state)) right after recordStart; fail-open.
// No case markers: the dispatcher wraps each call.
// Assumed: claimFor(sid, refs[{repo, number}]) is exported by hooks/lib/session-reservations.js; the lock is
// "<reservations.json>.lock" holding "<pid>.<hex>", and a live holder's lock younger than 10 s is never taken over.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");

module.exports = function claimCases(ctx) {
  const { P, nextDir, rec, writeReservations, readReservations, RES_FILE } = ctx;
  const byIssue = (issue) => readReservations().filter((r) => r.issue === issue);
  const WC = () => P.load("bin/workflow/lib/workflow-init/phases/write-context.js");
  // inNonGit(fn) -> runs fn with cwd in a fresh non-git dir, so refsOf's homeRepo() resolves no real repo.
  const inNonGit = (fn) => {
    const prev = process.cwd();
    process.chdir(nextDir("non-git"));
    try { return fn(); } finally { process.chdir(prev); }
  };
  const wcState = (n) => ({ issues: [n], repo_map: { 0: "o/census" } });

  return {
    claimLib() {
      test("T-W1 claimFor writes claimed_by on the matching valid unclaimed record only", () => {
        const S = P.load("hooks/lib/session-reservations.js");
        const sid = P.uuid(0x3228c001);
        const expired = rec("o/census#7501", { reserved_at: new Date(Date.now() - 13 * 3600e3).toISOString(), expires_at: new Date(Date.now() - 3600e3).toISOString() });
        const other = rec("o/census#7599");
        writeReservations([expired, rec("o/census#7501"), other]);
        S.claimFor(sid, [{ repo: "o/census", number: 7501 }]);
        const live = byIssue("o/census#7501").filter((r) => r.id !== expired.id);
        assert.strictEqual(live.length, 1, JSON.stringify(readReservations()));
        assert.strictEqual(live[0].claimed_by, sid);
        for (const r of readReservations().filter((x) => x.id === expired.id)) assert.strictEqual(r.claimed_by, null, "an expired record is never claimed");
        assert.deepStrictEqual(byIssue("o/census#7599"), [other]);
      });
    },

    claimWriteContext() {
      test("T-W1 writeContext claims the session's reservation right after recordStart", () => {
        const sid = P.uuid(0x3228c002);
        P.seedState(sid, { wfInit: "complete" });
        writeReservations([rec("o/census#7502")]);
        const r = inNonGit(() => WC().writeContext(wcState(7502), nextDir("plans"), sid));
        assert.deepStrictEqual(r, { done: false });
        assert.strictEqual(byIssue("o/census#7502")[0].claimed_by, sid);
      });
      test("T-W2 a held lock fails open: writeContext still returns {done: false} within the 2 s claim wait", () => {
        const sid = P.uuid(0x3228c003);
        P.seedState(sid, { wfInit: "complete" });
        writeReservations([rec("o/census#7503")]);
        const lock = `${RES_FILE}.lock`;
        fs.writeFileSync(lock, `${process.pid}.deadbeef`);
        const t0 = Date.now();
        let r;
        try { r = inNonGit(() => WC().writeContext(wcState(7503), nextDir("plans"), sid)); } finally { fs.rmSync(lock, { force: true }); }
        assert.deepStrictEqual(r, { done: false });
        assert.ok(Date.now() - t0 < 8000, `writeContext took ${Date.now() - t0} ms under a held lock`);
        assert.strictEqual(byIssue("o/census#7503")[0].claimed_by, null);
      });
    },
  };
};
