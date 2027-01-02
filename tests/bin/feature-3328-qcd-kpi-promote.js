"use strict";
// Tests: bin/lib/qcd-kpi/promote.js, hooks/lib/qcd-kpi/display.js, bin/lib/qcd-kpi/cli.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3328, promote, warn, calendar-day, display, cli
// #3328 S5: warnState(series, current) -> {breached, terms, reference, since, promoted}. A broken non-reference WARN
// walks the id's series back: unmeasured rows pass through; an unbroken, empty, reference or other-hash row ends the
// run. promoted when day(since) + 7 <= day(measured_at) in local calendar days. measure writes that object as the
// row's `warn`; display shows a promoted row as `HARD (WARN since <date>)` and keepHard keeps it.
// Times are local noon (new Date(y, m, d, 12)) so the local calendar day is the same in every host timezone.
// TL3 gap: a real cron jobs run promoting a live KPI is not exercised.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("./feature-3228-qcd-kpi/fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-promote-"));
const STATE = path.join(TMP, "agents-state");
const CFG = path.join(TMP, "cfg");
for (const d of [STATE, CFG, path.join(TMP, "transcripts")]) fs.mkdirSync(d);
const LEDGER = F.ledgerPathIn(path.join(STATE, "logs"));
const VALUES = path.join(TMP, "values.json");
const REGISTRY = path.join(__dirname, "feature-3228-qcd-kpi", "registry.js");
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
beforeEach(() => fs.rmSync(path.join(STATE, "logs"), { recursive: true, force: true }));

const P = F.load("bin/lib/qcd-kpi/promote.js");
const L = F.load("hooks/lib/qcd-kpi/ledger.js");
const D = F.load("hooks/lib/qcd-kpi/display.js");
const Q = F.load("hooks/lib/qcd-kpi/inject.js");
// at(day, hour): local wall-clock time on 2026-12-(10 + day), as an ISO string.
const at = (day, hour = 12) => new Date(2026, 11, 10 + day, hour, 0, 0).toISOString();
const BROKE = { breached: true, terms: ["abs"], reference: false };
const OK = { breached: false, terms: [], reference: false };
const row = (day, over) => F.ledgerRow(Object.assign({ kpi_id: "D-OIS", definition_hash: "h-a", measured_at: at(day), warn: BROKE }, over));
const state = (series, current) => P.warnState(series, current);

caseBegin("warn-state-run", "bin/lib/qcd-kpi/promote.js");
test("3328 S5: an unbroken current WARN is not promoted and has no since", () => {
  const s = state([row(0), row(1)], row(8, { warn: OK }));
  assert.deepStrictEqual([s.breached, s.promoted, !!s.since], [false, false, false], JSON.stringify(s));
});
test("3328 S5: a broken reference WARN is not promoted", () => {
  const ref = Object.assign({}, BROKE, { reference: true });
  const s = state([0, 1, 2, 3, 4, 5, 6, 7].map((d) => row(d, { warn: ref })), row(8, { warn: ref }));
  assert.strictEqual(s.promoted, false, JSON.stringify(s));
});
test("3328 S5: the first break has since = its own measured_at and is not promoted", () => {
  const s = state([row(0, { warn: OK })], row(1));
  assert.deepStrictEqual([s.breached, s.terms, s.reference, s.since, s.promoted], [true, ["abs"], false, at(1), false]);
});
test("3328 S5: an empty series is the first break", () => {
  assert.deepStrictEqual([state([], row(3)).since, state([], row(3)).promoted], [at(3), false]);
});
test("3328 S5 boundary: since + 6 calendar days is not promoted; + 7 is", () => {
  const run = [0, 1, 2, 3, 4, 5].map((d) => row(d));
  assert.deepStrictEqual([state(run, row(6)).since, state(run, row(6)).promoted], [at(0), false]);
  assert.deepStrictEqual([state(run.concat(row(6)), row(7)).since, state(run.concat(row(6)), row(7)).promoted], [at(0), true]);
});
test("3328 S5 boundary: days are calendar days, not 168 h — 23:00 to day+7 01:00 (146 h) promotes, 01:00 to day+6 23:00 (166 h) does not", () => {
  assert.strictEqual(state([row(0, { measured_at: at(0, 23) })], row(7, { measured_at: at(7, 1) })).promoted, true);
  assert.strictEqual(state([row(0, { measured_at: at(0, 1) })], row(6, { measured_at: at(6, 23) })).promoted, false);
});
test("3328 S5: a daily KPI broken yesterday and today is not promoted the next day", () => {
  assert.strictEqual(state([row(0)], row(1)).promoted, false);
});
test("3328 S5: the input series and current are not mutated", () => {
  const series = [row(0), row(1)];
  const cur = row(7);
  const snap = JSON.stringify([series, cur]);
  state(series, cur);
  assert.strictEqual(JSON.stringify([series, cur]), snap);
});
caseEnd();

caseBegin("warn-state-breaks-and-pass-through", "bin/lib/qcd-kpi/promote.js");
test("3328 S5: unmeasured rows pass through — the run continues across them", () => {
  const series = [row(0), ...[1, 2, 3, 4, 5].map((d) => row(d, { status: "unmeasured", value: null, warn: OK })), row(6)];
  assert.deepStrictEqual([state(series, row(7)).since, state(series, row(7)).promoted], [at(0), true]);
});
for (const [what, over] of [
  ["an unbroken row", { warn: OK }],
  ["an empty row", { status: "empty", value: null, warn: OK }],
  ["a reference-WARN row", { warn: Object.assign({}, BROKE, { reference: true }) }],
  ["a row of another definition_hash", { definition_hash: "h-b" }],
]) {
  test(`3328 S5: ${what} ends the run; since is the broken row after it`, () => {
    const series = [row(0), row(1), row(2, over), row(3), row(4)];
    const s = state(series, row(9));
    assert.deepStrictEqual([s.since, s.promoted], [at(3), false], JSON.stringify(s));
  });
}
test("3328 S5: a run that began under the old id with `soft` rows counts from its first old row", () => {
  const old = [0, 1, 2, 3].map((d) => { const r = row(d, { kpi_id: "Q1", soft: BROKE }); delete r.warn; return r; });
  const series = L.series("D-OIS", old.concat([row(4), row(5), row(6)]));
  const s = state(series, row(7));
  assert.deepStrictEqual([s.since, s.promoted], [at(0), true], JSON.stringify(s));
});
caseEnd();

caseBegin("display-promoted", "hooks/lib/qcd-kpi/display.js");
const promoted = (over) => row(8, Object.assign({ priority: 9, value: 15, warn: Object.assign({}, BROKE, { since: at(0), promoted: true }) }, over));
function render(rows, opts) {
  F.writeLines(LEDGER, rows);
  const saved = process.env.AGENTS_STATE_DIR;
  process.env.AGENTS_STATE_DIR = STATE;
  try { return String(Q.renderQcdKpiBlock(new Date(at(8, 13)), opts)); } finally { if (saved === undefined) delete process.env.AGENTS_STATE_DIR; else process.env.AGENTS_STATE_DIR = saved; }
}
test("3328 S5: shownLine treats a promoted WARN as a non-reference HARD", () => {
  const s = D.shownLine(promoted());
  assert.deepStrictEqual([s && s.kind, s && s.rank], ["hard", D.RANK.hard]);
});
test("3328 S5: counterpart — an unpromoted broken WARN stays WARN", () => {
  assert.strictEqual(D.shownLine(row(8, { warn: Object.assign({}, BROKE, { since: at(5), promoted: false }) })).kind, "warn");
});
test("3328 S5: the injected block shows `HARD (WARN since <date>)`", () => {
  const since = at(0).slice(0, 10);
  assert.match(render([promoted()]), new RegExp(`^D-OIS HARD \\(WARN since ${since}\\) value=15 `, "m"));
});
test("3328 S5: keepHard keeps a promoted line past the byte limit while WARN lines drop", () => {
  const warns = [1, 2, 3, 4, 5].map((i) => row(8, { kpi_id: `W${i}`, priority: i, value: 15 }));
  const out = render([...warns, promoted()], { maxBytes: 120, keepHard: true });
  assert.match(out, /^D-OIS HARD \(WARN since /m, out);
  assert.ok(!/^W\d WARN /m.test(out), out);
});
test("3328 S5: show prints the promoted row the same way", () => {
  F.writeLines(LEDGER, [promoted()]);
  const env = Object.assign({}, process.env, { AGENTS_STATE_DIR: STATE, AGENTS_MAIN_ROOT: CFG });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [F.CLI, "show"], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(String(r.stdout), new RegExp(`^D-OIS v1 HARD \\(WARN since ${at(0).slice(0, 10)}\\) value=15 `, "m"));
});
caseEnd();

caseBegin("measure-writes-warn-state", "bin/lib/qcd-kpi/cli.js");
const SET = F.load("bin/lib/qcd-kpi/set.js");
function measureAt(day, prior) {
  const kpi = F.row("D-OIS", { source: "fx-value", formula: { kind: "count", key: "D-OIS" } });
  const hash = SET.definitionHash(kpi);
  F.writeLines(LEDGER, prior.map((d) => row(d, { definition_hash: hash, value: 15 })));
  const file = path.join(TMP, "set-v3.json");
  F.writeJson(file, F.set(3, [kpi]));
  F.writeJson(VALUES, { "D-OIS": { value: 15 } });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("QCD_")));
  Object.assign(env, { AGENTS_STATE_DIR: STATE, AGENTS_MAIN_ROOT: CFG, CLAUDE_TRANSCRIPT_BASE_DIR: path.join(TMP, "transcripts"), QCD_FX_VALUES: VALUES, QCD_KPI_SOURCE_TIMEOUT_MS: "1500" });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [F.CLI, "measure", "--now", at(day), "--set", file, "--source-registry", REGISTRY], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, String(r.stderr));
  return F.readLines(LEDGER).pop();
}
test("3328 S5: measure writes warn {breached, terms, reference, since, promoted}; day 7 of a run is promoted", () => {
  const w = measureAt(7, [0, 1, 2, 3, 4, 5, 6]).warn;
  assert.deepStrictEqual([w.breached, w.reference, w.since, w.promoted], [true, false, at(0), true], JSON.stringify(w));
});
test("3328 S5: measure on day 6 of a run writes since and promoted false", () => {
  const w = measureAt(6, [0, 1, 2, 3, 4, 5]).warn;
  assert.deepStrictEqual([w.since, w.promoted], [at(0), false], JSON.stringify(w));
});
caseEnd();
