"use strict";
// Fragment of tests/hooks/feature-3228-session-census.js: the #2944 workflow session list, takeCensusDetail's
// workflowSessions [{sid, raw, kind, readable}]. No case markers: the dispatcher wraps each call.

const { test } = require("node:test");
const assert = require("node:assert");

module.exports = function workflowListCases(ctx) {
  const { CRAW, P, session, useSessions, listings } = ctx;
  const REFS = [{ repo: "o/census", number: 7601 }];
  const waiting = () => {
    const sid = session("wf");
    P.load("hooks/lib/session-wait/write.js").setWait(sid, REFS, "user");
    return sid;
  };
  // listOf(sids) -> workflowSessions over live sessions of those sids; the counts must have been taken too.
  function listOf(sids) {
    useSessions(sids.map((sid) => [{ sid }, true]));
    const d = CRAW.takeCensusDetail();
    assert.ok(!d.unknown, `fixture: the census is unknown: ${JSON.stringify(d)}`);
    assert.ok(Array.isArray(d.workflowSessions), `takeCensusDetail has no workflowSessions: ${Object.keys(d)}`);
    return d.workflowSessions;
  }
  const kinds = (list) => Object.fromEntries(list.map((s) => [s.sid, s.kind]));

  return {
    workflowList() {
      test("#2944 workflow and waiting sessions are listed with sid, raw, kind and readable, and nothing else", () => {
        const wf = session("wf");
        const w = waiting();
        const list = listOf([wf, w]);
        assert.deepStrictEqual(kinds(list), { [wf]: "workflow", [w]: "waiting" });
        for (const s of list) {
          assert.deepStrictEqual(Object.keys(s).sort(), ["kind", "raw", "readable", "sid"]);
          assert.deepStrictEqual(s.raw, P.raw(s.sid));
          assert.strictEqual(s.readable, true);
        }
      });
      test("#2944 closed, pending, PM and state-less sessions never enter the list; a reopened one does", () => {
        const wf = session("wf");
        const again = session("reopened");
        const others = ["merged", "done", "aborted", "reinit", "pending", "pm", "archived", "none"].map(session);
        assert.deepStrictEqual(kinds(listOf([wf, again, ...others])), { [wf]: "workflow", [again]: "workflow" });
      });
      test("#2944 a session whose state cannot be read is listed with readable=false, beside a readable one", () => {
        const bad = session("corrupt");
        const wf = session("wf");
        const list = listOf([bad, wf]);
        assert.deepStrictEqual(kinds(list), { [bad]: "workflow", [wf]: "workflow" });
        assert.deepStrictEqual(Object.fromEntries(list.map((s) => [s.sid, s.readable])), { [bad]: false, [wf]: true });
      });
      test("#2944 a dead session is not listed", () => {
        const dead = session("wf");
        const wf = session("wf");
        useSessions([[{ sid: dead }, false], [{ sid: wf }, true]]);
        assert.deepStrictEqual(kinds(CRAW.takeCensusDetail().workflowSessions || []), { [wf]: "workflow" });
      });
      test("#2944 the raw state of a listed session gives its own issues through ownRefsOf", () => {
        const wf = session("wf");
        const st = P.raw(wf);
        st.pm_owner_records = { "o/census#7602": { pm_id: null, at: "2026-11-01T00:00:00.000Z" }, "o/other#7603": { pm_id: "pm-x", at: "2026-11-01T00:00:00.000Z" } };
        P.writeRaw(wf, st);
        const [only] = listOf([wf]);
        const { ownRefsOf } = P.load("hooks/lib/session-wait/list.js");
        assert.strictEqual(typeof ownRefsOf, "function", "hooks/lib/session-wait/list.js does not export ownRefsOf");
        assert.deepStrictEqual(ownRefsOf(only.raw).map((o) => o.ref), [{ repo: "o/census", number: 7602 }, { repo: "o/other", number: 7603 }]);
      });
      test("#2944 the list costs no second listing of the sessions dir", () => {
        useSessions([["wf", true], ["corrupt", true], ["merged", true]]);
        let d;
        assert.strictEqual(listings(() => { d = CRAW.takeCensusDetail(); }), 1);
        assert.strictEqual((d.workflowSessions || []).length, 2, `workflowSessions: ${Object.keys(d)}`);
      });
    },

    unchanged() {
      test("#2944 the list changes neither the counts nor the takeCensus shape over every kind of session", () => {
        const w = waiting();
        const list = ["wf", "wf", "corrupt", "pm", "merged", "done", "aborted", "pending", "none"].map((k) => [k, true]);
        useSessions([[{ sid: w }, true], ...list]);
        const expected = { qcdMaxFixerSessions: 2, max: 7, workflow: 3, pm: 1, reserved: 0, waiting: 1, unstated: 1 };
        assert.deepStrictEqual(CRAW.takeCensus(), expected);
        const d = CRAW.takeCensusDetail();
        assert.deepStrictEqual(CRAW.summaryOf(d), expected);
        assert.deepStrictEqual(d.waitingSessions.map((s) => s.sid), [w]);
        assert.deepStrictEqual(d.consumedIds, []);
      });
    },
  };
};
