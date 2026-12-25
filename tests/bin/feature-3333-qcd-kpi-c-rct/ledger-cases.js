"use strict";
// #3333 S6 cases of tests/bin/feature-3333-qcd-kpi-c-rct.js: a launch ledger without a usable row, a ledger path in ctx.env
// (the `.env` map) that must not count, and a launched session whose transcript is older than the window.
// No case markers: the entry wraps this.
const { test } = require("node:test");
const assert = require("node:assert");
const os = require("node:os");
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

  // The value tells which ledger was read: 25 the one of ctx.env, 75 the one of process.env, 100 the default one.
  const HOME = path.join(path.dirname(LEDGER), "home");
  const DOTENV_LEDGER = path.join(path.dirname(LEDGER), "dotenv.jsonl");
  async function measureWithDotenvLedger() {
    ledger(OLD, launch(2, at));
    F.writeLines(DOTENV_LEDGER, [OLD, launch(1, at)]);
    F.writeLines(path.join(HOME, ".agents", "tl3-launch-ledger", "launches.jsonl"), [OLD, launch(1, at), launch(2, at)]);
    transcript(1, [input("m1", 100, at)]);
    transcript(2, [input("m2", 300, at)]);
    const realUserInfo = os.userInfo; // the default place ignores HOME / USERPROFILE
    os.userInfo = (...a) => Object.assign({}, realUserInfo(...a), { homedir: HOME });
    try { return await measure(undefined, { TL3_LAUNCH_LEDGER: DOTENV_LEDGER }); } finally { os.userInfo = realUserInfo; }
  }

  test("3333 S6: a TL3_LAUNCH_LEDGER in `.env` is ignored when process.env has its own", async () => {
    const r = await measureWithDotenvLedger();
    assert.strictEqual(r.value, 75, JSON.stringify(r));
  });
  test("3333 S6: a TL3_LAUNCH_LEDGER in `.env` is ignored when process.env has none, and the default place is read", async () => {
    const saved = process.env.TL3_LAUNCH_LEDGER;
    delete process.env.TL3_LAUNCH_LEDGER;
    let r;
    try { r = await measureWithDotenvLedger(); } finally { process.env.TL3_LAUNCH_LEDGER = saved; }
    assert.strictEqual(r.value, 100, JSON.stringify(r));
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
