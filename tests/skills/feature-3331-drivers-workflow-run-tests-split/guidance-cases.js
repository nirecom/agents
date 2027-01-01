"use strict";
// Tests: skills/run-tests/scripts/run-tests-driver/settle.js, skills/run-tests/scripts/run-tests-driver/split.js
// Tags: TL2, run-tests, skill-driver, run-parts, accept-sentinel, scope:issue-specific, issue-3331
// #3331: what the last part answers, and that following its text alone reaches complete: cases of
// ../feature-3331-drivers-workflow-run-tests-split-guidance.js, which calls each group outside any case of its own.
const { test } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { H, F, ITEMS, short, range, passed, unrunnable, failed, skipped } = require("./kit");

const TWO = range(0, ITEMS + 1);
const THREE = range(0, 2 * ITEMS + 1);

module.exports = function cases(X) {
  const { selected, work, turn, settle, call, again, retry } = X;
  // walked(tests, ...results) -> the answer after the last part; results[i] is what part i left.
  function walked(tests, ...results) {
    const { s, r } = selected(tests);
    return { s, r: results.reduce((at, res) => turn(s, at, res), r) };
  }
  const waits = (s, r, label) => {
    H.assertAction(r, "run");
    assert.ok(!X.SETTLES(r), r.show);
    X.waiting(s, label);
  };

  function verdict() {
caseBegin("split-last-status", "skills/run-tests/scripts/run-tests-driver/split.js");
    // plain[status]: what a single dispatch answers; the numbers of the session and its dispatch are taken out.
    const neutral = (r, s) => r.steps.map((t) => t.replaceAll(s.sid, "<sid>"));
    // first: the status of part 1; then the status of the last part -> the one the end answers with.
    for (const [first, pairs] of Object.entries({
      absent: { pass: "absent", fail: "absent", "runner-error": "absent" },
      "runner-error": { timeout: "fail", unrunnable: "fail", absent: "absent" },
      fail: { unrunnable: "fail", skip: "fail", untrusted: "untrusted" },
      unrunnable: { pass: "unrunnable", skip: "unrunnable", timeout: "fail" },
      skip: { pass: "pass", unrunnable: "unrunnable" },
    })) {
      test(`after ${first} in an earlier part the end answers with the worst status`, () => {
        const { s, r } = selected(TWO);
        work(s, r);
        work(s, settle(s, first));
        for (const [last, want] of Object.entries(pairs)) {
          const end = settle(s, last);
          const label = `${first}, then ${last}: ${want}\n${end.show}`;
          H.assertAction(end, "run");
          assert.strictEqual(X.SETTLES(end), want === "pass", label);
          assert.strictEqual(X.BASELINE(end), !["pass", "unrunnable", "skip"].includes(want), label);
          assert.strictEqual(/UNRUNNABLE_ACCEPTED/.test(end.out), want === "unrunnable", label);
          const plain = selected([short(0)]);
          work(plain.s, plain.r);
          const same = neutral(settle(plain.s, want), plain.s).filter((t) => !t.includes("--at ") && !t.includes("rerun-list"));
          const got = neutral(end, s);
          for (const t of same) assert.ok(got.some((g) => g.replace(/^\d+ /, "") === t), `missing step: ${t}\n${label}`);
        }
      });
    }
    test("a skip after a pass runs one test that passed once more, and completes", () => {
      const { s, r } = walked(TWO, passed, skipped);
      waits(s, r, "the last part only skipped");
      const one = X.named(r);
      assert.ok(TWO.slice(0, ITEMS).includes(one), r.show);
      assert.deepStrictEqual(X.bare(r), [], r.show);
      X.complete(s, turn(s, again(s, { tests: [one] })));
    });
    test("a skip after a pass goes to the open tests first when one is left", () => {
      const { s, r } = walked(THREE, failed(short(3)), passed, skipped);
      assert.ok(X.BASELINE(r), "the failure is the worst status");
      const open = selected(TWO);
      work(open.s, open.r, failed(short(3)));
      const end = turn(open.s, settle(open.s, "pass"), skipped);
      assert.deepStrictEqual(X.listed(open.s, end), [short(3)]);
      assert.deepStrictEqual(X.entry(s).failing_tests, [short(3)]);
    });
caseEnd();
  }

  function follow() {
caseBegin("split-printed-reruns-reach-complete", "skills/run-tests/scripts/run-tests-driver/settle.js");
    test("an earlier part that could not run is rerun from rerun-list, however often it takes", () => {
      const { s, r } = walked(THREE, unrunnable(short(3)), passed, passed);
      waits(s, r, "one test could not run");
      assert.deepStrictEqual(X.listed(s, r), [short(3)]);
      const still = turn(s, retry(s, r), unrunnable(short(3)));
      assert.deepStrictEqual(X.listed(s, still), [short(3)], "the advice stays rerun-list");
      X.complete(s, turn(s, retry(s, still)));
    });
    test("the printed accept completes when the runtime cannot be installed", () => {
      const { s, r } = walked(THREE, unrunnable(short(3)), passed, passed);
      assert.strictEqual(X.accept(s, r), "");
      assert.deepStrictEqual([X.entry(s).status, X.entry(s).completion_basis], ["complete", "unrunnable-accepted"]);
    });
    test("a part without a result is run again from the advice of baseline exit 3", () => {
      const { s, r } = selected(THREE);
      const lost = work(s, r, null);
      X.abandon(s, lost.stem);
      X.ingest(s);
      const end = turn(s, turn(s, settle(s, "absent")));
      assert.ok(X.BASELINE(end), end.show);
      const r3 = call(s, "baseline", { result: 3 });
      H.assertHalt(r3, "blocked");
      assert.deepStrictEqual(X.listed(s, r3).sort(), lost.tests.slice().sort());
      X.complete(s, turn(s, retry(s, r3)));
    });
    test("a pass that no evidence backs any more completes with the one test the answer names", () => {
      const { s, r } = walked(TWO, passed, passed);
      F.seed(s.sid, [F.status("run_tests", "pending"), { kind: "step_reentry", step: "run_tests", cause: "reset", trigger_id: "fixture:1" }]);
      X.play(r, { cwd: X.dir });
      X.waiting(s, "fixture: the completion is refused");
      assert.deepStrictEqual(X.listed(s, r), [], "nothing is open");
      const one = X.named(r);
      assert.ok(TWO.includes(one), r.show);
      X.complete(s, turn(s, again(s, { tests: [one] })));
    });
    test("when every part only skipped, one test that passes completes", () => {
      const { s, r } = walked(TWO, skipped, skipped);
      waits(s, r, "nothing passed");
      assert.deepStrictEqual(X.listed(s, r), [], "nothing is open");
      assert.ok(r.steps.filter((t) => /--at dispatch\b.*--input.*"tests"/.test(t)).length >= 2, `no way out of an empty list\n${r.show}`);
      X.complete(s, turn(s, again(s, { tests: [short(0)] })));
    });
caseEnd();
  }
  return { verdict, follow };
};
