"use strict";
// #3333 S6 cases of tests/bin/feature-3333-qcd-kpi-c-rct.js: a launch ledger without a usable row, which env names the
// ledger, and a launched session whose transcript is older than the window (No case markers: the entry wraps this).
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

// register(H) — H: the entry's world and helpers { D, WINDOW_START, LEDGER, OLD, F, launch, ledger, transcript, input,
// measure, others, assertUnmeasured, assertCounts, NOTHING_READABLE }.
module.exports = function register(H) {
  const { D, WINDOW_START, LEDGER, OLD, F, launch, ledger, transcript, input, measure } = H;
  const at = new Date(WINDOW_START + D).toISOString();

  const NO_USABLE_ROW = [
    ["an empty launch ledger", []],
    ["a launch ledger of broken rows only", ["{not json", "null", JSON.stringify({ at }), JSON.stringify(launch(1, "no time"))]],
  ];
  for (const [name, rows] of NO_USABLE_ROW) {
    test(`3333 S6 malformed: ${name} is unmeasured, not 0, although the window has token usage`, async () => {
      ledger(...rows);
      H.others();
      H.assertCounts(await H.assertUnmeasured(), H.NOTHING_READABLE);
    });
  }

  // Session 1 holds 25% of the tokens and session 2 holds 75%, so the value tells which ledger was read.
  const SECOND_LEDGER = path.join(path.dirname(LEDGER), "second.jsonl");
  function twoLedgers() {
    ledger(OLD, launch(2, at));
    F.writeLines(SECOND_LEDGER, [OLD, launch(1, at)]);
    transcript(1, [input("m1", 100, at)]);
    transcript(2, [input("m2", 300, at)]);
  }
  const measureWithCtxEnv = () => measure(undefined, { TL3_LAUNCH_LEDGER: SECOND_LEDGER });

  test("3333 S6: TL3_LAUNCH_LEDGER set in ctx.env alone names the launch ledger", async () => {
    twoLedgers();
    const saved = process.env.TL3_LAUNCH_LEDGER;
    delete process.env.TL3_LAUNCH_LEDGER;
    let r;
    try { r = await measureWithCtxEnv(); } finally { process.env.TL3_LAUNCH_LEDGER = saved; }
    assert.strictEqual(r.value, 25, JSON.stringify(r));
  });
  test("3333 S6: TL3_LAUNCH_LEDGER of process.env wins over the one of ctx.env", async () => {
    twoLedgers();
    const r = await measureWithCtxEnv();
    assert.strictEqual(r.value, 75, JSON.stringify(r));
  });

  test("3333 S6: a session launched in the window whose transcript was last modified before it is not missing a transcript", async () => {
    ledger(OLD, launch(1, at));
    const before = new Date(WINDOW_START - 1000);
    transcript(1, [input("m1", 100, before.toISOString())], { mtime: before });
    transcript(2, [input("m2", 300, at)]);
    const r = await measure();
    assert.strictEqual(r.value, 0, JSON.stringify(r));
    assert.strictEqual(r.components.missing_transcripts, 0);
  });
};
