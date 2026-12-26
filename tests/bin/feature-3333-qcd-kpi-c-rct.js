"use strict";
// Tests: bin/lib/qcd-kpi/sets/v4.json, bin/lib/qcd-kpi/sources/test-token-share.js, bin/lib/qcd-kpi/sources/registry.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3333, c-rct, schema, id-stability, launch-ledger, boundary
// #3333 S6: set v4 = the 11 v3 rows unchanged + C-RCT, the weighted token share (%) of the sessions listed in the
// TL3 launch ledger over the transcripts of every project. Expected values are worked out by hand from the weights
// input 1, cache write 1.25, cache read 0.1, output 5.
// TL3 gap: a real Claude session writing its own transcript and launch row, and the run time on a real host's projects.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate(); // before the world, which pins its own state roots
const W = require("./feature-3228-qcd-kpi/sources-world");
const F = require("./feature-3228-qcd-kpi/fixture");
const { uuid } = require("../lib/pm-state-fixture");

const LEDGER = path.join(W.TMP, "launch-ledger", "launches.jsonl");
const savedLedger = process.env.TL3_LAUNCH_LEDGER;
process.env.TL3_LAUNCH_LEDGER = LEDGER;
after(() => {
  if (savedLedger === undefined) delete process.env.TL3_LAUNCH_LEDGER; else process.env.TL3_LAUNCH_LEDGER = savedLedger;
  restore();
  W.cleanup();
});
beforeEach(() => { W.reset(); fs.rmSync(path.dirname(LEDGER), { recursive: true, force: true }); });

const { NOW, D, ago } = W;
const WINDOW_START = NOW.getTime() - 7 * D;
const TEMP_PROJ = "C--Temp-tl3-fixture";
const SET = F.load("bin/lib/qcd-kpi/set.js");
const REGISTRY = F.load("bin/lib/qcd-kpi/sources/registry.js");
const SETS = path.dirname(F.V1);
const raw = (v) => JSON.parse(fs.readFileSync(path.join(SETS, `v${v}.json`), "utf8"));
const cRct = () => {
  const row = raw(4).kpis.find((k) => k.id === "C-RCT");
  assert.ok(row, "v4.json has no C-RCT row");
  return row;
};

const launch = (n, at) => ({ at, session_id: uuid(n), test: "tests/hooks/TL3-fixture.sh" });
const OLD = launch(900, ago(10 * D)); // makes the ledger cover the whole window
const ledger = (...rows) => F.writeLines(LEDGER, rows);
// transcript(n, records, o) — session n's main transcript, or with o.sub a subagent transcript of session n.
function transcript(n, records, o = {}) {
  const dir = path.join(W.ROOTS.transcriptBase, o.proj || TEMP_PROJ);
  const file = o.sub ? path.join(dir, uuid(n), "subagents", `agent-${o.sub}.jsonl`) : path.join(dir, `${uuid(n)}.jsonl`);
  F.writeLines(file, records);
  const t = o.mtime || NOW;
  fs.utimesSync(file, t, t);
  return file;
}
const input = (id, tokens, at = ago(D)) => W.assistant(at, id, { input_tokens: tokens });
const output = (id, tokens, at = ago(D)) => W.assistant(at, id, { output_tokens: tokens });
// measure(window, env) — C-RCT's source over the row's own window, or over the given one; env: the ctx's `.env` map.
function measure(window, env) {
  const row = cRct();
  const roots = Object.assign({}, W.ROOTS);
  const forbidden = () => { throw new Error("C-RCT needs neither gh nor git"); };
  return Promise.resolve(REGISTRY[row.source].measure({ now: NOW, window: window || row.window, formula: row.formula, gh: forbidden, git: forbidden, roots, env }));
}
async function assertValue(percent) {
  const r = await measure();
  assert.ok(typeof r.value === "number" && Math.abs(r.value - percent) < 0.01, `want ${percent} (%): ${JSON.stringify(r)}`);
  return r;
}
async function assertUnmeasured() {
  const r = await measure();
  assert.ok(typeof r.unmeasured === "string" && r.unmeasured !== "", JSON.stringify(r));
  assert.strictEqual(r.value, undefined);
  return r.unmeasured;
}
const COUNT_KEYS = ["test_sessions", "all_sessions", "missing_transcripts"];
// assertCounts(got, counts) — counts, in COUNT_KEYS order, stand under their own keys: in a reason text as `key=n`, in
// a components object as the key's value.
function assertCounts(got, counts) {
  assert.strictEqual(counts.length, COUNT_KEYS.length);
  if (typeof got === "string") COUNT_KEYS.forEach((k, i) => assert.match(got, new RegExp(`(?<!\\w)${k}=${counts[i]}(?![\\d.])`)));
  else assert.deepStrictEqual(COUNT_KEYS.map((k) => (got || {})[k]), counts, JSON.stringify(got));
}
// opened(fn) -> the files read while fn runs, one entry per open.
async function opened(fn) {
  const seen = [];
  const undo = [];
  const spy = (obj, name) => {
    const real = obj[name];
    obj[name] = function (file, ...rest) { seen.push(path.resolve(String(file))); return real.call(this, file, ...rest); };
    undo.push(() => { obj[name] = real; });
  };
  for (const name of ["readFileSync", "openSync", "createReadStream", "readFile", "open"]) spy(fs, name);
  for (const name of ["readFile", "open"]) spy(fs.promises, name);
  try { await fn(); } finally { undo.forEach((f) => f()); }
  return seen;
}

caseBegin("v4-keeps-v3", "bin/lib/qcd-kpi/sets/v4.json");
test("3333 S6: v4 is version 4 and valid, and every shipped set together keeps its ids stable", () => {
  const v4 = SET.loadSet(path.join(SETS, "v4.json"));
  assert.deepStrictEqual([v4.version, SET.validateSet(v4).errors], [4, []]);
  assert.deepStrictEqual(SET.validateIdStability(SET.shippedSets()).errors, []);
});
test("3333 S6: v4 holds the 11 v3 rows field for field and hash for hash, then C-RCT alone", () => {
  const v3 = raw(3).kpis;
  const v4 = raw(4).kpis;
  assert.strictEqual(v3.length, 11);
  assert.deepStrictEqual(v4.slice(0, 11), v3);
  assert.deepStrictEqual(v4.slice(0, 11).map(SET.definitionHash), v3.map(SET.definitionHash));
  assert.deepStrictEqual(v4.slice(11).map((k) => k.id), ["C-RCT"]);
});
caseEnd();

caseBegin("v4-c-rct-row", "bin/lib/qcd-kpi/sets/v4.json");
test("3333 S6: C-RCT is a weekly 7-day percentage, lower is better, at priority 12", () => {
  const r = cRct();
  assert.deepStrictEqual([r.title, r.unit, r.good, r.window, r.cadence, r.method, r.priority],
    ["Percentage of weighted Claude Code tokens used by real-Claude tests", "%", "down", { days: 7 }, "weekly", "deterministic", 12]);
  assert.deepStrictEqual(r.formula.weights, { input: 1, cache_write: 1.25, cache_read: 0.1, output: 5 });
});
test("3333 S6: C-RCT has no WARN and no HARD line, and is owned by the PM of the other test KPIs", () => {
  const r = cRct();
  assert.deepStrictEqual([r.warn, r.hard, r.activation], [[], [], undefined]);
  assert.strictEqual(r.owner_pm, raw(3).kpis.find((k) => k.id === "Q-XFD").owner_pm);
});
caseEnd();

caseBegin("c-rct-source-registered", "bin/lib/qcd-kpi/sources/registry.js");
test("3333 S6: every v4 row's source, C-RCT's own one included, is a registry entry with a measure function", () => {
  for (const r of raw(4).kpis) assert.strictEqual(typeof (REGISTRY[r.source] || {}).measure, "function", `${r.id} -> ${r.source}`);
  assert.strictEqual(REGISTRY[cRct().source], F.load("bin/lib/qcd-kpi/sources/test-token-share.js"));
});
caseEnd();

caseBegin("c-rct-share", "bin/lib/qcd-kpi/sources/test-token-share.js");
test("3333 S6: only the sessions of the launch ledger count as test sessions, over every project's sessions", async () => {
  ledger(OLD, launch(1, ago(D)));
  transcript(1, [input("m1", 100)]);
  transcript(2, [output("m2", 60)], { proj: "c--fixture-repo" }); // 300
  await assertValue(25); // 100 / 400
});
test("3333 S6: the four token kinds are weighted 1 / 1.25 / 0.1 / 5", async () => {
  ledger(OLD, launch(1, ago(D)));
  const usage = { input_tokens: 100, cache_creation_input_tokens: 80, cache_read_input_tokens: 1000, output_tokens: 20 };
  transcript(1, [W.assistant(ago(D), "m1", usage)]); // 100 + 100 + 100 + 100
  transcript(2, [input("m2", 100)]);
  await assertValue(80); // 400 / 500
});
test("3333 S6: no test session in a covered window reads 0, not unmeasured", async () => {
  ledger(OLD);
  transcript(2, [input("m2", 100)]);
  await assertValue(0);
});
test("3333 S6: one session id under two projects is summed from both files", async () => {
  ledger(OLD, launch(1, ago(D)));
  transcript(1, [input("m1", 100)]);
  transcript(1, [input("m2", 100)], { proj: "C--Temp-tl3-second" });
  transcript(2, [input("m3", 200)]);
  await assertValue(50); // 200 / 400
});
test("3333 S6: a subagent's tokens go to its parent session, test session or not", async () => {
  ledger(OLD, launch(1, ago(D)));
  transcript(1, [input("m1", 100)]);
  transcript(1, [input("m2", 200)], { sub: "a" });
  transcript(2, [input("m3", 100)]);
  transcript(2, [input("m4", 600)], { sub: "b" });
  await assertValue(30); // 300 / 1000
});
test("3333 S6: a message.id repeated in one file, across files or across sessions counts once", async () => {
  ledger(OLD, launch(1, ago(D)));
  transcript(1, [input("m1", 100), input("m1", 100)]);
  transcript(1, [input("m1", 100)], { proj: "C--Temp-tl3-second" });
  transcript(2, [input("m2", 300)]);
  transcript(3, [input("m2", 300)]);
  await assertValue(25); // 100 / 400
});
test("3333 S6: a session launched before the window still counts its messages inside the window", async () => {
  ledger(OLD);
  transcript(900, [input("m1", 100)]);
  transcript(2, [input("m2", 100)]);
  await assertValue(50);
});
test("3333 S6 malformed: a corrupt transcript line is skipped and the rest of the file counts", async () => {
  ledger(OLD, launch(1, ago(D)));
  transcript(1, ["{not json", input("m1", 100)]);
  transcript(2, [input("m2", 300)]);
  await assertValue(25);
});
caseEnd();

caseBegin("c-rct-window", "bin/lib/qcd-kpi/sources/test-token-share.js");
test("3333 S6 boundary: usage before the window start or after now is left out of both sides, usage at the edges counts", async () => {
  ledger(OLD, launch(1, ago(D)));
  const at = (ms) => new Date(ms).toISOString();
  transcript(1, [input("m1", 100, at(WINDOW_START)), input("m2", 5000, at(WINDOW_START - 1))]);
  transcript(2, [input("m3", 300, at(NOW.getTime())), input("m4", 7000, at(NOW.getTime() + 1)), input("m5", 9000, ago(30 * D))]);
  await assertValue(25); // 100 / 400
});
test("3333 S6: a file last modified before the window is not opened, a file modified inside it is", async () => {
  ledger(OLD, launch(1, ago(D)));
  const fresh = transcript(1, [input("m1", 100)], { mtime: new Date(WINDOW_START + 1000) });
  transcript(2, [input("m2", 300)]);
  const stale = [transcript(3, [input("m3", 5000)], { mtime: new Date(WINDOW_START - 1000) }),
    transcript(2, [input("m4", 5000)], { sub: "old", mtime: new Date(WINDOW_START - 1000) })];
  const files = await opened(() => assertValue(25));
  assert.ok(files.includes(path.resolve(fresh)), "control: the fresh transcript is seen being opened");
  assert.deepStrictEqual(stale.filter((f) => files.includes(path.resolve(f))), []);
});
caseEnd();

// mixed() — 2 test sessions and 3 others have transcripts (5 in all); 3 launched ids, one of them listed twice, have none.
function mixed() {
  for (const n of [1, 2]) transcript(n, [input(`m${n}`, 100)]);
  for (const n of [3, 4, 5]) transcript(n, [input(`m${n}`, 200)]);
  return [launch(1, ago(3 * D)), launch(2, ago(3 * D)), launch(11, ago(2 * D)), launch(12, ago(2 * D)), launch(13, ago(D)), launch(13, ago(D / 2))];
}
const NOTHING_READABLE = [0, 4, 0];
const others = () => { for (const n of [2, 3, 4, 5]) transcript(n, [input(`m${n}`, 100)]); };

caseBegin("c-rct-unmeasured", "bin/lib/qcd-kpi/sources/test-token-share.js");
test("3333 S6: a missing launch ledger is unmeasured, not 0, and the reason holds the three counts", async () => {
  others();
  assertCounts(await assertUnmeasured(), NOTHING_READABLE);
});
test("3333 S6: an unreadable launch ledger is unmeasured, and the reason holds the three counts", async () => {
  others();
  fs.mkdirSync(LEDGER, { recursive: true }); // a directory in the file's place fails to read on every OS
  assertCounts(await assertUnmeasured(), NOTHING_READABLE);
});
test("3333 S6 boundary: a ledger whose oldest row is 1 ms after the window start is unmeasured, one at the start is measured", async () => {
  transcript(1, [input("m1", 100)]);
  transcript(2, [input("m2", 100)]);
  ledger(launch(1, new Date(WINDOW_START + 1).toISOString()));
  await assertUnmeasured();
  ledger(launch(1, new Date(WINDOW_START).toISOString()));
  await assertValue(50);
});
test("3333 S6: a window with no token usage at all is unmeasured, and the reason still counts the launches without a transcript", async () => {
  ledger(OLD, launch(11, ago(2 * D)), launch(12, ago(2 * D)), launch(13, ago(D)));
  assertCounts(await assertUnmeasured(), [0, 0, 3]);
});
caseEnd();

caseBegin("c-rct-ledger-content-and-env", "bin/lib/qcd-kpi/sources/test-token-share.js");
require("./feature-3333-qcd-kpi-c-rct/ledger-cases")({ D, WINDOW_START, LEDGER, OLD, F, launch, ledger, transcript, input,
  measure, others, assertUnmeasured, assertCounts, NOTHING_READABLE });
caseEnd();

caseBegin("c-rct-diagnostic-counts", "bin/lib/qcd-kpi/sources/test-token-share.js");
test("3333 S6: a measured result carries the test, all and transcript-less session counts in components", async () => {
  ledger(OLD, ...mixed()); // OLD has no transcript either, but its launch is outside the window
  const r = await assertValue(25); // 200 / 800
  assertCounts(r.components, [2, 5, 3]);
});
test("3333 S6: an unmeasured result carries the same three counts in its reason", async () => {
  ledger(...mixed());
  assertCounts(await assertUnmeasured(), [2, 5, 3]);
});
test("3333 S6: `qcd-kpi measure` keeps the counts in the written row, in components or in the reason", () => {
  const setFile = path.join(W.TMP, "c-rct-set.json");
  F.writeJson(setFile, F.set(4, [cRct()]));
  const written = (rows) => {
    ledger(...rows);
    fs.rmSync(W.ROOTS.logDir, { recursive: true, force: true });
    const r = spawnSync(process.execPath, [F.CLI, "measure", "--now", NOW.toISOString(), "--set", setFile], { cwd: W.TMP,
      env: Object.assign({}, process.env, { AGENTS_MAIN_ROOT: W.TMP }), encoding: "utf8", timeout: 60000 });
    assert.strictEqual(r.status, 0, r.stderr);
    return F.readLines(F.ledgerPathIn(W.ROOTS.logDir)).pop();
  };
  const launches = mixed();
  const good = written([OLD, ...launches]);
  assert.deepStrictEqual([good.status, good.value, good.warn.breached, good.hard.breached], ["measured", 25, false, false], JSON.stringify(good));
  assertCounts(good.components, [2, 5, 3]);
  const bad = written(launches);
  assert.deepStrictEqual([bad.status, bad.value], ["unmeasured", null], JSON.stringify(bad));
  assertCounts(bad.reason, [2, 5, 3]);
});
caseEnd();

caseBegin("c-rct-per-day-averages", "bin/lib/qcd-kpi/sources/test-token-share.js");
require("./feature-3333-qcd-kpi-c-rct/per-day-cases")({ NOW, D, ago, launch, ledger, transcript, input, measure });
caseEnd();
