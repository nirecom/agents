"use strict";
// Tests: skills/run-tests/scripts/run-tests-driver/split.js, skills/run-tests/scripts/run-tests-driver/dispatch.js, skills/run-tests/scripts/run-tests-driver/select.js
// Tags: TL2, run-tests, skill-driver, worker-dispatch, run-parts, scope:issue-specific, issue-3331
// #3331: how a selection is cut, recorded and walked to the end: cases of
// ../feature-3331-drivers-workflow-run-tests-split.js, which calls each group outside any case of its own.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { H, F, SPEC, ITEMS, CHARS, short, long, range, costOf, failed } = require("./kit");

const sorted = (list) => list.slice().sort();
const seconds = (n) => Math.min(600 + 60 * n, SPEC.timeout_seconds.max);

module.exports = function cases(X) {
  const { select, selected, begin, work, turn, call, stubs, again } = X;
  const first = (r) => X.dispatched(r).payload.test_args;

  function walk() {
caseBegin("split-walk-to-complete", "skills/run-tests/scripts/run-tests-driver/split.js");
    test("more tests than one dispatch takes run in three dispatches, and only the last green completes", () => {
      const all = range(0, 2 * ITEMS + 3);
      const { s, r } = selected(all);
      assert.deepStrictEqual(X.recorded(s), sorted(all), "every test is recorded before the first dispatch");
      X.middle(r, 1, 3, ITEMS);
      const second = turn(s, r);
      assert.deepStrictEqual([second.done.tests, second.done.grantable], [all.slice(0, ITEMS), true]);
      X.middle(second, 2, 3, ITEMS);
      X.waiting(s, "the first green is not the whole selection");
      const refused = X.W.spawn(process.execPath, [`${H.ROOT}/bin/workflow/next-step`, "--session", s.sid, "--advance", "--step", "run_tests", "--complete"]);
      assert.ok(/NOT recorded/.test(`${refused.out}${refused.err}`), refused.show);
      const third = turn(s, second);
      assert.deepStrictEqual([third.done.tests, third.done.grantable], [all.slice(ITEMS, 2 * ITEMS), true]);
      X.middle(third, 3, 3, 3);
      const end = turn(s, third);
      assert.deepStrictEqual([end.done.tests, end.done.grantable], [all.slice(2 * ITEMS), true]);
      X.complete(s, end);
    });
    test("a command line that is too long is cut too, and each part fits", () => {
      const all = range(0, 200, long);
      const { s, r } = selected(all);
      const head = first(r);
      assert.ok(all.length < ITEMS && costOf(head) <= CHARS && costOf([...head, all[head.length]]) > CHARS, `${head.length} tests, ${costOf(head)} characters`);
      const end = turn(s, turn(s, r));
      assert.deepStrictEqual([...head, ...end.done.tests], all);
      X.complete(s, end);
    });
    test("a failure on the way is shown, the rest still runs, and the end asks for the baseline", () => {
      const { s, r } = selected(range(0, ITEMS + 1));
      const next = turn(s, r, failed(short(0)));
      X.middle(next, 2, 2, 1);
      assert.ok(next.steps.some((t) => /summary/.test(t) && /failing_tests/.test(t)), next.show);
      const end = turn(s, next);
      assert.ok(X.BASELINE(end) && !X.SETTLES(end), `a green at the end does not hide the failure\n${end.show}`);
      assert.deepStrictEqual(X.entry(s).failing_tests, [short(0)]);
    });
caseEnd();
  }

  function entrance() {
caseBegin("split-entrance-and-record", "skills/run-tests/scripts/run-tests-driver/select.js");
    test("a selection that fits is dispatched as before, with nothing recorded", () => {
      const { s, r } = selected([short(0), short(1)]);
      assert.deepStrictEqual(X.dispatched(r).payload, { cwd: H.fwd(X.dir), test_args: [short(0), short(1)] });
      assert.deepStrictEqual(X.record(s), []);
      X.complete(s, turn(s, r));
    });
    test("a new selection replaces the tests of a split that was not finished", () => {
      const { s, r } = selected(range(0, ITEMS + 5));
      work(s, r);
      const small = select(s, [short(1), short(2)]);
      assert.deepStrictEqual([first(small), X.recorded(s)], [[short(1), short(2)], [short(1), short(2)]]);
      X.complete(s, turn(s, small));
    });
    test("every test in one run is neither cut nor recorded, and supersedes an unfinished split", () => {
      const { s, r } = selected(range(0, ITEMS + 5));
      work(s, r);
      const before = X.record(s);
      const full = call(s, "empty", { result: "all" });
      assert.strictEqual(first(full), undefined, full.show);
      assert.deepStrictEqual(X.record(s), before);
      X.complete(s, turn(s, full, () => ({ pass: range(0, 3) })));
    });
    test("nothing is recorded while the calibration question waits for its answer", () => {
      const s = begin();
      stubs.probe.set({ stdout: "decision=ask\nreason=never\nnotice=fixture\nestimate=12\n" });
      try {
        H.assertAsk(select(s, range(0, ITEMS + 1)), "run-tests.calibrate");
        assert.deepStrictEqual([X.record(s), X.payloads(s)], [[], []]);
        const r = call(s, "calibrate", { result: "defer" });
        assert.strictEqual(first(r).length, ITEMS);
        assert.strictEqual(X.recorded(s).length, ITEMS + 1);
      } finally {
        X.noOffer();
      }
    });
    for (const [what, bad, says] of [
      ["one path that no command line can hold", `tests/bin/${"y".repeat(CHARS)}.js`, String(CHARS)],
      ["a path that cannot be recorded", "docs/notes.js", "docs/notes.js"],
    ]) {
      test(`${what} stops before the record and the dispatch, and is named`, () => {
        const s = begin();
        X.tier1(X.dir, ...range(0, ITEMS + 1));
        H.assertAction(call(s, "start"), "judge");
        const r = X.blockedAsIs(s, () => call(s, "select", { input: { tests: [bad] } }));
        assert.ok(r.out.includes(says) && r.out.includes(bad.slice(0, 60)), r.out.slice(0, 400));
      });
    }
    test("a path that cannot be recorded still runs when nothing is cut", () => {
      assert.deepStrictEqual(first(selected(["docs/notes.js"]).r), ["docs/notes.js"]);
    });
    test("a new over-limit selection in the middle of a split replaces the record with itself alone", () => {
      const { s, r } = selected(range(0, ITEMS + 5));
      work(s, r);
      const all = range(ITEMS + 2, 2 * ITEMS + 4);
      const one = select(s, all);
      X.middle(one, 1, 2, ITEMS);
      assert.deepStrictEqual(X.recorded(s), sorted(all), "the tests only the first selection held are gone");
      X.complete(s, turn(s, turn(s, one)));
    });
caseEnd();
  }

  function timeout() {
caseBegin("split-timeout-per-part", "skills/run-tests/scripts/run-tests-driver/dispatch.js");
    test("each part gets the time of its own number of tests", () => {
      const { s, r } = selected(range(0, ITEMS + 11));
      const next = turn(s, r);
      assert.deepStrictEqual([next.done.payload.timeout_seconds, X.dispatched(next).payload.timeout_seconds], [seconds(ITEMS), seconds(11)]);
      const small = selected(range(0, ITEMS + 1));
      assert.strictEqual(X.dispatched(turn(small.s, small.r)).payload.timeout_seconds, undefined);
    });
    test("a given time and number of lanes hold for every part", () => {
      const { s, r } = selected([short(0)]);
      work(s, r);
      const one = again(s, { tests: range(0, ITEMS + 1), timeout_seconds: 1234, lanes: 3 });
      const two = turn(s, one);
      for (const { payload } of [two.done, X.dispatched(two)]) assert.deepStrictEqual([payload.timeout_seconds, payload.lanes], [1234, 3]);
    });
caseEnd();
  }

  function again_() {
caseBegin("split-dispatch-again", "skills/run-tests/scripts/run-tests-driver/dispatch.js");
    test("a dispatch without tests repeats the part of now, and its new status counts", () => {
      const { s, r } = selected(range(0, ITEMS + 1));
      const one = work(s, r, failed(short(0)));
      const id = X.record(s)[0].id;
      const repeat = again(s, { timeout_seconds: 1234 });
      assert.deepStrictEqual([X.dispatched(repeat).payload.test_args, X.dispatched(repeat).payload.timeout_seconds], [one.tests, 1234]);
      assert.notStrictEqual(H.norm(X.dispatched(repeat).file), H.norm(one.file));
      assert.strictEqual(X.record(s)[0].id, id, "the record stays the one of the selection");
      const next = turn(s, repeat);
      X.middle(next, 2, 2, 1);
      X.complete(s, turn(s, next));
    });
    test("a dispatch with tests drops the rest, which rerun-list still holds", () => {
      const all = range(0, ITEMS + 5);
      const { s, r } = selected(all);
      const second = turn(s, r);
      work(s, second, failed(short(ITEMS)));
      const own = again(s, { tests: [short(ITEMS)] });
      assert.deepStrictEqual(first(own), [short(ITEMS)]);
      X.complete(s, turn(s, own));
    });
    test("the dropped tests are named as still open, and their rerun completes", () => {
      const all = range(0, ITEMS + 5);
      const { s, r } = selected(all);
      work(s, r);
      const own = again(s, { tests: [short(ITEMS)] });
      assert.ok(own.steps.some((t) => t.includes("rerun-list")), own.show);
      const end = turn(s, own);
      X.waiting(s, "four tests never ran");
      assert.deepStrictEqual(sorted(X.listed(s, end)), sorted(all.slice(ITEMS + 1)));
      X.complete(s, turn(s, X.retry(s, end)));
    });
    test("a list of reruns over the limit is cut, and adds to what is open", () => {
      const all = range(0, 2 * ITEMS + 3);
      const { s, r } = selected(all);
      work(s, r);
      const own = turn(s, again(s, { tests: [short(ITEMS)] }));
      const list = X.listed(s, own);
      assert.strictEqual(list.length, ITEMS + 2);
      const one = again(s, { tests: list });
      X.middle(one, 1, 2, ITEMS);
      assert.deepStrictEqual(X.recorded(s), sorted(list));
      X.complete(s, turn(s, turn(s, one)));
    });
    test("an over-limit list without the open tests adds to them, and its green leaves them open", () => {
      const { s, r } = selected(range(0, ITEMS + 5));
      work(s, r);
      const open = range(ITEMS, ITEMS + 5);
      const others = range(ITEMS + 5, 2 * ITEMS + 6);
      const one = again(s, { tests: others });
      X.middle(one, 1, 2, ITEMS);
      assert.deepStrictEqual(X.recorded(s), sorted([...open, ...others]));
      const end = turn(s, turn(s, one));
      X.waiting(s, "the tests open before never ran");
      assert.deepStrictEqual(sorted(X.listed(s, end)), sorted(open));
      X.complete(s, turn(s, X.retry(s, end)));
    });
    test("when every recorded test is deleted, one other green test closes the record and completes", () => {
      const gone = range(ITEMS, ITEMS + 2);
      const { s, r } = selected(range(0, ITEMS + 2));
      const second = turn(s, r);
      const kept = gone.map((p) => [path.join(X.dir, p), fs.readFileSync(path.join(X.dir, p))]);
      for (const [file] of kept) fs.rmSync(file);
      try {
        assert.deepStrictEqual(X.recorded(s), sorted(gone));
        work(s, second, null);
        X.abandon(s, path.basename(X.dispatched(second).file, ".json"));
        X.ingest(s);
        assert.strictEqual(F.run("bin/workflow/run-tests-baseline-evidence", ["rerun-list", "--session", s.sid], { cwd: X.dir }).status, 11);
        X.complete(s, turn(s, again(s, { tests: [short(0)] })));
      } finally {
        for (const [file, text] of kept) fs.writeFileSync(file, text);
      }
    });
    test("existing tests named when no open test is left are cut as well", () => {
      const { s, r } = selected([short(0)]);
      X.complete(s, turn(s, r));
      const any = range(1, ITEMS + 3);
      const one = again(s, { tests: any });
      assert.deepStrictEqual(X.recorded(s), sorted(any));
      const two = turn(s, one);
      X.waiting(s, "one part of the new tests ran");
      X.complete(s, turn(s, two));
    });
    test("a part that left a failure without a name ends in a full run, which completes", () => {
      const { s, r } = selected(range(0, ITEMS + 1));
      const end = turn(s, turn(s, r, (tests) => ({ pass: tests.slice(1), fail: [tests[0]], o: { failing: [] } })));
      assert.strictEqual(F.run("bin/workflow/run-tests-baseline-evidence", ["rerun-list", "--session", s.sid]).status, 9, "fixture: rerun-list exit 9");
      const r1 = call(s, "baseline", { result: 1 });
      assert.ok(r1.steps.some((t) => /--at empty\b.*--result all/.test(t)), r1.show);
      assert.ok(X.BASELINE(end), end.show);
      X.complete(s, turn(s, call(s, "empty", { result: "all" }), () => ({ pass: range(0, 3) })));
    });
    test("an empty list of tests is refused", () => {
      const { s, r } = selected([short(0)]);
      work(s, r);
      X.blockedAsIs(s, () => again(s, { tests: [] }));
    });
caseEnd();
  }

  return { walk, entrance, timeout, again: again_ };
};
