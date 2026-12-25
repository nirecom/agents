"use strict";
// #3333 S6 cases of tests/bin/feature-3333-qcd-kpi-c-rct.js: the two daily averages C-RCT carries beside its value,
// test_sessions_per_day and test_calls_per_day (No case markers: the entry wraps this in caseBegin/caseEnd).
const { test } = require("node:test");
const assert = require("node:assert");

// register(H) — H: the entry's world and helpers { NOW, D, ago, launch, ledger, transcript, input, measure }.
module.exports = function register(H) {
  const { NOW, D, ago, launch, ledger, transcript, input, measure } = H;
  const HOUR = D / 24;
  const COVER = launch(900, ago(40 * D)); // makes the ledger cover every window used here
  const SECOND_PROJ = { proj: "C--Temp-tl3-second" };
  // perDay(days) -> [test sessions per day, test calls per day] of a measured result over the last `days` days.
  async function perDay(days) {
    const r = await measure({ days });
    assert.strictEqual(typeof r.value, "number", JSON.stringify(r));
    return [r.components.test_sessions_per_day, r.components.test_calls_per_day];
  }

  test("3333 S6 per day: the totals are divided by the window's own number of days, not by 7", async () => {
    ledger(COVER, launch(1, ago(HOUR)), launch(2, ago(HOUR)));
    transcript(1, [input("m1", 100, ago(HOUR)), input("m2", 100, ago(HOUR))]);
    transcript(2, [input("m3", 100, ago(HOUR)), input("m4", 100, ago(HOUR))]);
    const got = [];
    for (const days of [1, 2, 4, 20]) got.push(await perDay(days));
    assert.deepStrictEqual(got, [[2, 4], [1, 2], [0.5, 1], [0.1, 0.2]]);
  });
  test("3333 S6 per day: a session with usage on two days counts once, its calls each count", async () => {
    ledger(COVER, launch(1, ago(30 * HOUR)));
    transcript(1, [input("m1", 100, ago(30 * HOUR)), input("m2", 100, ago(2 * HOUR))]); // 28 h apart: two days in any time zone
    assert.deepStrictEqual(await perDay(2), [0.5, 1]);
  });
  test("3333 S6 per day: a message.id repeated in one file or across files is one call", async () => {
    ledger(COVER, launch(1, ago(HOUR)));
    transcript(1, [input("m1", 100, ago(HOUR)), input("m1", 100, ago(HOUR)), input("m2", 100, ago(HOUR))]);
    transcript(1, [input("m1", 100, ago(HOUR))], SECOND_PROJ);
    transcript(1, [input("m2", 100, ago(HOUR))], { sub: "a" });
    assert.deepStrictEqual(await perDay(1), [1, 2]);
  });
  test("3333 S6 per day: a test session's subagent calls count, the calls of a session outside the ledger do not", async () => {
    ledger(COVER, launch(1, ago(HOUR)));
    transcript(1, [input("m1", 100, ago(HOUR))]);
    transcript(1, [input("m2", 100, ago(HOUR)), input("m3", 100, ago(HOUR))], { sub: "a" });
    transcript(2, ["m4", "m5", "m6", "m7"].map((id) => input(id, 100, ago(HOUR))));
    transcript(2, [input("m8", 100, ago(HOUR))], { sub: "b" });
    assert.deepStrictEqual(await perDay(1), [1, 3]);
  });
  test("3333 S6 per day boundary: usage exactly at either end of the window counts, 1 ms outside it does not", async () => {
    ledger(COVER, ...[1, 2, 3, 4].map((n) => launch(n, ago(HOUR))));
    const at = (ms) => new Date(ms).toISOString();
    const [from, to] = [NOW.getTime() - D, NOW.getTime()];
    transcript(1, [input("m1", 100, at(from))]);
    transcript(2, [input("m2", 100, at(to))]);
    transcript(3, [input("m3", 100, at(from - 1))]);
    transcript(4, [input("m4", 100, at(to + 1))]);
    assert.deepStrictEqual(await perDay(1), [2, 2]);
  });
  test("3333 S6 per day: with no test session both averages are 0", async () => {
    ledger(COVER);
    transcript(2, [input("m1", 100)]);
    assert.deepStrictEqual(await perDay(7), [0, 0]);
  });
  test("3333 S6 per day: both averages are rounded to 2 decimals, down and up", async () => {
    ledger(COVER, launch(1, ago(D)));
    transcript(1, [input("m1", 100), input("m2", 100)]);
    assert.deepStrictEqual(await perDay(7), [0.14, 0.29]); // 1 / 7 = 0.1428..., 2 / 7 = 0.2857...
  });
  test("3333 S6 per day: an unmeasured result's reason names the same two averages", async () => {
    ledger(launch(1, ago(D))); // the ledger starts inside the window
    transcript(1, [input("m1", 100), input("m2", 100)]);
    const r = await measure({ days: 7 });
    assert.strictEqual(r.value, undefined, JSON.stringify(r));
    assert.match(r.unmeasured, /\btest_sessions_per_day=0\.14(?!\d)/);
    assert.match(r.unmeasured, /\btest_calls_per_day=0\.29(?!\d)/);
  });
};
