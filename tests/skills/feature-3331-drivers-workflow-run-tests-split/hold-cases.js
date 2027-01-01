"use strict";
// Tests: skills/run-tests/scripts/run-tests-driver/split.js, skills/run-tests/scripts/run-tests-driver/settle.js
// Tags: TL2, run-tests, skill-driver, worker-dispatch, run-parts, scope:issue-specific, issue-3331
// #3331: what keeps the next part back, a record that is gone or a dispatch in flight: cases of
// ../feature-3331-drivers-workflow-run-tests-split.js, which calls each group outside any case of its own.
const { test } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { H, ITEMS, short, range } = require("./kit");

module.exports = function cases(X) {
  const { select, selected, work, turn, settle, call, again } = X;

  function record() {
caseBegin("split-record-still-valid", "skills/run-tests/scripts/run-tests-driver/settle.js");
    test("only the tests still recorded are dispatched, and a part with none left is passed over", () => {
      const all = range(0, 2 * ITEMS + 3);
      const { s, r } = selected(all);
      X.outside(s, all.slice(ITEMS, 2 * ITEMS + 1));
      const next = turn(s, r);
      assert.deepStrictEqual(X.dispatched(next).payload.test_args, all.slice(2 * ITEMS + 1));
      X.complete(s, turn(s, next));
    });
    for (const [what, change] of [
      ["replaced by another selection", (s, all) => require("../../../hooks/workflow-run-tests/record-run").recordUnrun({ sessionId: s.sid, root: H.fwd(X.dir), tests: all, mode: "replace" })],
      ["gone, because every test ran elsewhere", (s, all) => X.outside(s, all)],
    ]) {
      test(`the rest is given up when the record was ${what}`, () => {
        const all = range(0, ITEMS + 2);
        const { s, r } = selected(all);
        work(s, r);
        change(s, all);
        X.toStart(again(s));
        X.toStart(settle(s, "pass"));
      });
    }
    test("the rest is given up after an approved reset, and a new selection completes", () => {
      const { s, r } = selected(range(0, ITEMS + 2));
      work(s, r);
      assert.deepStrictEqual(X.recorded(s), range(ITEMS, ITEMS + 2).sort());
      X.reset(s);
      assert.deepStrictEqual(X.record(s), [], "the reset takes the tests not run yet with it");
      const before = X.payloads(s);
      X.toStart(settle(s, "pass"));
      X.toStart(again(s));
      assert.deepStrictEqual(X.payloads(s), before);
      X.complete(s, turn(s, select(s, [short(0)])));
    });
caseEnd();
  }

  function unsettled() {
caseBegin("split-waits-for-unsettled-dispatch", "skills/run-tests/scripts/run-tests-driver/split.js");
    for (const [what, arrive] of [
      ["its outcome arrived", (s, d) => X.leave(s, d.file, d.payload, (tests) => ({ pass: tests }))],
      ["it was abandoned", (s, d) => X.abandon(s, d.stem)],
    ]) {
      test(`a selection made again waits for the dispatch in flight, and goes on once ${what}`, () => {
        const all = range(0, ITEMS + 2);
        const { s, r } = selected(all);
        const flying = work(s, r, null);
        H.assertAction(call(s, "start"), "judge");
        const point = () => call(s, "select", { input: { tests: [] } });
        const held = X.blockedAsIs(s, point);
        assert.ok(held.out.includes(flying.stem), held.show);
        arrive(s, flying);
        X.ingest(s);
        const one = turn(s, point());
        assert.deepStrictEqual([one.done.tests, one.done.grantable], [all.slice(0, ITEMS), true]);
        X.complete(s, turn(s, one));
      });
    }
    test("the next part and a repeat wait for the dispatch in flight too", () => {
      const { s, r } = selected(range(0, ITEMS + 1));
      const flying = work(s, r, null);
      for (const point of [() => settle(s, "absent"), () => again(s)]) {
        assert.ok(X.blockedAsIs(s, point).out.includes(flying.stem));
      }
    });
caseEnd();
  }

  return { record, unsettled };
};
