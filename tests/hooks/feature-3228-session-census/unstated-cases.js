"use strict";
// Fragment of tests/hooks/feature-3228-session-census.js: #3380 counts a live session with no state file as one slot
// (unstated) and lets a launch read the sessions dir strictly (strictList). No case markers: the dispatcher wraps it.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function unstatedCases(ctx) {
  const { CRAW, useSessions } = ctx;
  return {
    unstated() {
      test("unstated reaches takeCensusDetail, takeCensus and summaryOf alike, and lowers the maximum", () => {
        useSessions([["none", true], ["none", true], ["none", false], ["wf", true], ["pending", true]]);
        const d = CRAW.takeCensusDetail();
        const want = { qcdMaxFixerSessions: 4, max: 7, workflow: 1, pm: 0, reserved: 0, waiting: 0, unstated: 2 };
        assert.strictEqual(d.unstated, 2, JSON.stringify(d));
        assert.deepStrictEqual(CRAW.summaryOf(d), want);
        assert.deepStrictEqual(CRAW.takeCensus(), want);
      });
      test("strictList: an empty sessions dir counts zero, a missing one stays unknown", () => {
        useSessions([]);
        const d = CRAW.takeCensusDetail({ strictList: true });
        assert.deepStrictEqual([d.unknown, d.workflow, d.qcdMaxFixerSessions], [undefined, 0, 7], JSON.stringify(d));
        useSessions(null);
        assert.deepStrictEqual(CRAW.takeCensusDetail({ strictList: true }), { unknown: true, max: 7 });
      });
      test("strictList: one unreadable entry -> unknown; without it the entry is skipped as before", () => {
        const dir = useSessions([["wf", true]]);
        fs.writeFileSync(path.join(dir, "sessions", "broken.json"), "{not json");
        assert.deepStrictEqual(CRAW.takeCensusDetail({ strictList: true }), { unknown: true, max: 7 });
        assert.strictEqual(CRAW.takeCensusDetail().workflow, 1);
      });
    },
  };
};
