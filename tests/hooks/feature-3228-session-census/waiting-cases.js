"use strict";
// Fragment of tests/hooks/feature-3228-session-census.js: the #3228 session wait state cases of the census (detail S5).
// A waiting session counts in neither workflow nor pm, takeCensus adds a waiting count, takeCensusDetail lists the
// waiting sessions, and standing keeps a waiting claimer's reservation (not consumed, not reserved).
// No case markers: the dispatcher wraps each call.
// ctx: the dispatcher's fixtures plus CRAW (the census module unwrapped: waiting is never stripped here).

const { test } = require("node:test");
const assert = require("node:assert");

module.exports = function waitingCases(ctx) {
  const { CRAW, P, session, useSessions, rec, writeReservations } = ctx;
  const REFS = [{ repo: "o/census", number: 7501 }];
  // waiting() -> a seeded workflow sid with a session wait set through the wait writer.
  const waiting = () => {
    const sid = session("wf");
    P.load("hooks/lib/session-wait/write.js").setWait(sid, REFS, "user");
    assert.ok(P.raw(sid).events.some((e) => e.kind === "session_wait_set"), "fixture: the wait was not written");
    return sid;
  };

  return {
    waiting() {
      test("a live waiting session counts in neither workflow nor pm; takeCensus carries waiting=1", () => {
        const w = waiting();
        useSessions([[{ sid: w }, true], ["wf", true]]);
        assert.deepStrictEqual(CRAW.takeCensus(), { qcdMaxFixerSessions: 6, max: 7, workflow: 1, pm: 0, reserved: 0, waiting: 1, unstated: 0 });
      });
      test("takeCensusDetail lists the waiting session with its wait (sid, wait.refs)", () => {
        const w = waiting();
        useSessions([[{ sid: w }, true], ["wf", true]]);
        const d = CRAW.takeCensusDetail();
        assert.strictEqual(d.waiting, 1, JSON.stringify(d));
        assert.ok(Array.isArray(d.waitingSessions), JSON.stringify(d));
        assert.deepStrictEqual(d.waitingSessions.map((s) => s.sid), [w]);
        assert.deepStrictEqual(d.waitingSessions[0].wait.refs, REFS);
      });
      test("a dead waiting session is neither counted nor listed", () => {
        const w = waiting();
        useSessions([[{ sid: w }, false], ["wf", true]]);
        const d = CRAW.takeCensusDetail();
        assert.strictEqual(d.workflow, 1, JSON.stringify(d));
        assert.ok(!d.waiting, JSON.stringify(d));
        assert.deepStrictEqual((d.waitingSessions || []).map((s) => s.sid), []);
      });
      test("a claimed reservation whose live claimer is waiting is neither consumed nor reserved", () => {
        const w = waiting();
        useSessions([[{ sid: w }, true]]);
        const r = rec("o/census#7502", { claimed_by: w });
        writeReservations([r]);
        const d = CRAW.takeCensusDetail();
        assert.strictEqual(d.reserved, 0, JSON.stringify(d));
        assert.ok(!d.consumedIds.includes(r.id), `a waiting claimer consumed its reservation: ${JSON.stringify(d)}`);
        assert.strictEqual(d.waiting, 1, JSON.stringify(d));
      });
      test("an unclaimed reservation whose issue a live waiting session owns is not subtracted", () => {
        const w = waiting();
        const st = P.raw(w);
        st.pm_owner_records = { "o/census#7503": { pm_id: null, at: new Date().toISOString() } };
        P.writeRaw(w, st);
        useSessions([[{ sid: w }, true]]);
        writeReservations([rec("o/census#7503")]);
        assert.strictEqual(CRAW.takeCensus().reserved, 0, "a waiting owner must hold its issue's reservation");
        writeReservations([rec("o/census#7599")]);
        assert.strictEqual(CRAW.takeCensus().reserved, 1, "another issue key still subtracts");
      });
      test("an unreadable state still counts as workflow, not as waiting", () => {
        useSessions([["corrupt", true]]);
        const r = CRAW.takeCensus();
        assert.strictEqual(r.workflow, 1, JSON.stringify(r));
        assert.ok(!r.waiting, JSON.stringify(r));
      });
    },
  };
};
