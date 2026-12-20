"use strict";
// Fragment of tests/hooks/feature-3228-session-wait.js: foldSessionWait (detail S1-2/3) and the writer (S4-1).
// No case markers: the dispatcher wraps each call. ctx: the dispatcher's fixtures.
// Assumed contract: foldSessionWait(events) -> {refs, by, set_seq} | null/undefined (absent);
// write.js setWait / clearWait -> {ok: true} | {ok: false, reason} (reason "not-a-workflow-session").

const { test } = require("node:test");
const assert = require("node:assert");

module.exports = function foldCases(ctx) {
  const { P, FOLD, WRITE, nextSid, waitOf } = ctx;
  const fold = (events) => FOLD.foldSessionWait(events);
  const R = (number, repo = "o/r") => ({ repo, number });
  const set = (seq, refs, by = "pm-cli") => ({ seq, kind: "session_wait_set", refs, by, provenance: "declared", origin: "session-wait" });
  const clear = (seq) => ({ seq, kind: "session_wait_clear", by: "pm-cli", provenance: "declared", origin: "session-wait" });
  const st = (seq, step, status, o = {}) => Object.assign({ seq, kind: "step_status", step, status, provenance: "observed", origin: "next-step-advance" }, o);
  const absent = (v, why) => assert.ok(v === null || v === undefined, `${why}: ${JSON.stringify(v)}`);

  return {
    fold() {
      test("a set gives {refs, by, set_seq}; a later set replaces the refs whole", () => {
        assert.deepStrictEqual(fold([set(1, [R(10), R(11)])]), { refs: [R(10), R(11)], by: "pm-cli", set_seq: 1 });
        assert.deepStrictEqual(fold([set(1, [R(10), R(11)]), set(2, [R(12)], "user")]), { refs: [R(12)], by: "user", set_seq: 2 });
      });
      test("a clear after a set removes the wait; a set after the clear stands again", () => {
        absent(fold([set(1, [R(10)]), clear(2)]), "set then clear");
        assert.deepStrictEqual(fold([set(1, [R(10)]), clear(2), set(3, [R(13)])]), { refs: [R(13)], by: "pm-cli", set_seq: 3 });
      });
      test("no session_wait event -> absent", () => {
        absent(fold([st(1, "research", "complete")]), "no wait event");
        absent(fold([]), "empty stream");
      });
      for (const status of ["complete", "skipped", "in_progress"]) {
        test(`a genuine step_status ${status} after the set clears the wait (auto-clear)`, () => {
          absent(fold([set(1, [R(10)]), st(2, "write_code", status)]), status);
          absent(fold([set(1, [R(10)]), st(2, "write_code", status, { provenance: "declared" })]), `${status} declared`);
        });
      }
      test("a step_status before the set does not clear it", () => {
        assert.deepStrictEqual(fold([st(1, "research", "complete"), set(2, [R(10)])]), { refs: [R(10)], by: "pm-cli", set_seq: 2 });
      });
      const KEEP = [
        ["pending", st(2, "write_code", "pending")],
        ["backfilled provenance", st(2, "write_code", "complete", { provenance: "backfilled" })],
        ["origin reset-sentinel", st(2, "research", "complete", { origin: "reset-sentinel" })],
        ["workflow_init in_progress", st(2, "workflow_init", "in_progress")],
        ["workflow_init complete", st(2, "workflow_init", "complete")],
        ["origin workflow-init-downstream-reset", st(2, "research", "complete", { origin: "workflow-init-downstream-reset" })],
      ];
      for (const [name, ev] of KEEP) {
        test(`a step_status that is no progress (${name}) keeps the wait`, () => {
          assert.deepStrictEqual(fold([set(1, [R(10)]), ev]), { refs: [R(10)], by: "pm-cli", set_seq: 1 }, name);
        });
      }
    },

    write() {
      test("setWait on a workflow session appends one declared session_wait_set; readState shows it", () => {
        const sid = nextSid();
        P.seedState(sid, { wfInit: "complete" });
        const before = P.raw(sid).events.length;
        const r = WRITE.setWait(sid, [R(3056)], "pm-cli");
        assert.strictEqual(r && r.ok, true, JSON.stringify(r));
        const events = P.raw(sid).events;
        assert.strictEqual(events.length, before + 1);
        const e = events[events.length - 1];
        assert.strictEqual(e.kind, "session_wait_set");
        assert.strictEqual(e.provenance, "declared");
        assert.deepStrictEqual(e.refs, [R(3056)]);
        assert.strictEqual(e.by, "pm-cli");
        assert.deepStrictEqual(waitOf(sid), { refs: [R(3056)], by: "pm-cli", set_seq: e.seq });
      });
      test("clearWait on a waiting session appends one session_wait_clear and the wait is gone", () => {
        const sid = nextSid();
        P.seedState(sid, { wfInit: "complete" });
        WRITE.setWait(sid, [R(3056)], "user");
        const r = WRITE.clearWait(sid, "user");
        assert.strictEqual(r && r.ok, true, JSON.stringify(r));
        assert.strictEqual(P.raw(sid).events.slice(-1)[0].kind, "session_wait_clear");
        // detail S1-4: with no wait, projectState sets no session_wait key at all.
        const state = P.io().readState(sid);
        assert.ok(state && !Object.prototype.hasOwnProperty.call(state, "session_wait"), JSON.stringify(state && state.session_wait));
      });
      test("clearWait with no wait is a no-op success: nothing is appended", () => {
        const sid = nextSid();
        P.seedState(sid, { wfInit: "complete" });
        const before = P.raw(sid).events.length;
        const r = WRITE.clearWait(sid, "pm-cli");
        assert.strictEqual(r && r.ok, true, JSON.stringify(r));
        assert.strictEqual(P.raw(sid).events.length, before);
      });
      test("setWait on a session with no state, or workflow_init not complete -> not-a-workflow-session, nothing written", () => {
        const none = nextSid();
        const r1 = WRITE.setWait(none, [R(1)], "pm-cli");
        assert.strictEqual(r1 && r1.ok, false, JSON.stringify(r1));
        assert.match(String(r1.reason), /not-a-workflow-session/);
        assert.ok(!P.exists(none), "a state file was created");
        const pending = nextSid();
        P.seedState(pending, {});
        const before = P.raw(pending).events.length;
        const r2 = WRITE.setWait(pending, [R(1)], "pm-cli");
        assert.strictEqual(r2 && r2.ok, false, JSON.stringify(r2));
        assert.match(String(r2.reason), /not-a-workflow-session/);
        assert.strictEqual(P.raw(pending).events.length, before);
      });
    },
  };
};
