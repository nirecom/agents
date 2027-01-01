"use strict";
// Tests: hooks/lib/qcd-kpi/display.js, hooks/lib/qcd-kpi/inject.js, bin/lib/qcd-kpi/cli.js
// Tags: TL1, scope:issue-specific, qcd-kpi, issue-3228, display, cli
// #3228 detail ("display.js rules"): one display lib owns number rounding (formatNumber), the shown-line choice
// (shownLine: non-reference HARD > WARN > reference HARD) and the Jev mark, so the injected block and `bin/qcd-kpi show`
// never disagree on a KPI's class or numbers. The 12-08 Q-ORC (reference HARD + broken WARN) is the fixture of T-D3.
// #3328: ids are the identifier ids (rename table, hooks/lib/qcd-kpi/rename.js) and the first line is WARN (was SOFT).
// TL3 gap: a real Claude Code host reading the injected block is not exercised.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../bin/feature-3228-qcd-kpi/fixture");
const { ON, expectHere } = require("./feature-3228-qcd-kpi/expected-seed");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-display-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
const HOME = expectHere(path.join(TMP, "home"));
Object.assign(process.env, ON, { HOME, USERPROFILE: HOME, AGENTS_MAIN_ROOT: path.join(TMP, "cfg") });
const D = F.load("hooks/lib/qcd-kpi/display.js");
const Q = F.load("hooks/lib/qcd-kpi/inject.js");
const MEASURED = "2026-12-05T02:00:00.000Z";
const NOW = "2026-12-05T03:00:00.000Z";
const broke = (terms, reference = false) => ({ breached: true, terms, reference });
const row = (over) => F.ledgerRow(Object.assign({ owner_pm: "pm-ownerdisp1", measured_at: MEASURED, baseline: 20 }, over));
let n = 0;

// both(rows) -> {inject, show}: the injected block (no level) and the `bin/qcd-kpi show` stdout over one ledger.
function both(rows) {
  const state = path.join(TMP, `state-${++n}`);
  F.writeLines(F.ledgerPathIn(path.join(state, "logs")), rows);
  const saved = process.env.AGENTS_STATE_DIR;
  process.env.AGENTS_STATE_DIR = state;
  let inject;
  try { inject = String(Q.renderQcdKpiBlock(new Date(NOW))); } finally { if (saved === undefined) delete process.env.AGENTS_STATE_DIR; else process.env.AGENTS_STATE_DIR = saved; }
  const env = Object.assign({}, process.env, { AGENTS_STATE_DIR: state, AGENTS_MAIN_ROOT: path.join(TMP, "cfg") });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [F.CLI, "show"], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, `show exit=${r.status}: ${r.stderr}`);
  return { inject, show: String(r.stdout) };
}
const lineOf = (text, id) => String(text).split("\n").find((l) => l.startsWith(`${id} `)) || "";
const field = (line, k) => (new RegExp(`\\b${k}=(\\S+)`).exec(line) || [])[1];

caseBegin("display-format-number", "hooks/lib/qcd-kpi/display.js");
test("T-D1 formatNumber: one decimal above 1, two significant digits below 1, null for non-numbers", () => {
  const cases = [[12.380952380952381, "12.4"], [0.012345, "0.012"], [21, "21"], [-0.5, "-0.5"], [1, "1"], [0, "0"], [NaN, null], [null, null], [Infinity, null], ["5", null]];
  for (const [v, want] of cases) assert.strictEqual(D.formatNumber(v), want, `formatNumber(${v})`);
});
caseEnd();

caseBegin("display-shown-line", "hooks/lib/qcd-kpi/display.js");
// #3328 S2/S11: the first line is `warn` (was `soft`); RANK gains the spike parts {spikeBetter:0, refHard:1, warn:2, spikeWorse:3, hard:4}.
test("T-D2 shownLine picks non-reference HARD over WARN over reference HARD, with ranks in that order", () => {
  const hard = D.shownLine(row({ hard: broke(["abs"]), warn: broke(["ratio"]) }));
  const warn = D.shownLine(row({ hard: broke(["abs"], true), warn: broke(["ratio"]) }));
  const ref = D.shownLine(row({ hard: broke(["abs"], true) }));
  assert.deepStrictEqual([hard.kind, warn.kind, ref.kind], ["hard", "warn", "refHard"]);
  assert.deepStrictEqual(warn.line.terms, ["ratio"]);
  assert.ok(hard.rank > warn.rank && warn.rank > ref.rank, `ranks ${hard.rank} ${warn.rank} ${ref.rank}`);
  assert.deepStrictEqual([D.RANK.hard, D.RANK.warn, D.RANK.refHard], [hard.rank, warn.rank, ref.rank]);
});
test("3328 S11: RANK orders spikeBetter < refHard < warn < spikeWorse < hard", () => {
  assert.deepStrictEqual(Object.assign({}, D.RANK), { spikeBetter: 0, refHard: 1, warn: 2, spikeWorse: 3, hard: 4 });
});
test("T-D6 a measured KPI with no broken line: shownLine is null and show says ok", () => {
  assert.strictEqual(D.shownLine(row({ kpi_id: "OK1" })), null);
  assert.match(lineOf(both([row({ kpi_id: "OK1" })]).show, "OK1"), /^OK1 v1 ok value=5 /);
});
caseEnd();

caseBegin("display-inject-show-agree", "bin/lib/qcd-kpi/cli.js");
test("T-D3 the 12-08 Q-ORC: injected WARN and show WARN with ` +HARD (reference)`, same numbers", () => {
  const { inject, show } = both([row({ kpi_id: "Q-ORC", unit: "count", value: 21.38, baseline: 20, priority: 4, hard: broke(["abs"], true), warn: broke(["ratio"]) })]);
  const i = lineOf(inject, "Q-ORC");
  const s = lineOf(show, "Q-ORC");
  assert.match(i, /^Q-ORC WARN value=21\.4 count baseline=20 /, inject);
  assert.match(s, /^Q-ORC v1 WARN /, show);
  assert.ok(s.includes(" +HARD (reference)"), s);
  assert.deepStrictEqual([field(s, "value"), field(s, "baseline")], [field(i, "value"), field(i, "baseline")]);
});
test("T-D3 counterpart: a non-reference HARD is HARD on both sides with no +HARD suffix", () => {
  const { inject, show } = both([row({ kpi_id: "D-TTR", unit: "h", value: 200, hard: broke(["abs"]), warn: broke(["ratio"]) })]);
  assert.match(lineOf(inject, "D-TTR"), /^D-TTR HARD value=200 h /);
  assert.match(lineOf(show, "D-TTR"), /^D-TTR v1 HARD value=200 h /);
  assert.ok(!lineOf(show, "D-TTR").includes("+HARD"), lineOf(show, "D-TTR"));
});
test("3328 S1/S3: an old-id `soft` row reads as the new id with WARN on both sides", () => {
  const old = row({ kpi_id: "Q4", unit: "count", value: 21, baseline: 20, soft: broke(["ratio"]) });
  delete old.warn;
  const { inject, show } = both([old]);
  assert.match(lineOf(inject, "Q-ORC"), /^Q-ORC WARN value=21 /, inject);
  assert.match(lineOf(show, "Q-ORC"), /^Q-ORC v1 WARN /, show);
  assert.deepStrictEqual([lineOf(inject, "Q4"), lineOf(show, "Q4")], ["", ""]);
});
test("T-D4 the baseline is rounded too, on both sides", () => {
  const { inject, show } = both([row({ kpi_id: "Q-XFD", unit: "%", value: 0.5, baseline: 12.380952380952381, warn: broke(["ratio"]) })]);
  assert.strictEqual(field(lineOf(inject, "Q-XFD"), "baseline"), "12.4", inject);
  assert.strictEqual(field(lineOf(show, "Q-XFD"), "baseline"), "12.4", show);
  assert.strictEqual(field(lineOf(show, "Q-XFD"), "value"), "0.5", show);
});
caseEnd();

caseBegin("display-jev-mark", "hooks/lib/qcd-kpi/inject.js");
test("T-D5 jevMark: ` jev=unmeasured` only for jev_part unmeasured with a finite value", () => {
  assert.strictEqual(D.jevMark(row({ jev_part: "unmeasured", value: 5 })), " jev=unmeasured");
  assert.strictEqual(D.jevMark(row({ jev_part: "unmeasured", value: null })), "");
  assert.strictEqual(D.jevMark(row({ value: 5 })), "");
});
test("T-D5 a broken KPI with a value and jev unmeasured is marked, not listed as unmeasured; show marks it too", () => {
  const { inject, show } = both([row({ kpi_id: "Q-CFR", unit: "h", value: 30, jev_part: "unmeasured", warn: broke(["ratio"]) })]);
  assert.ok(lineOf(inject, "Q-CFR").startsWith("Q-CFR WARN ") && lineOf(inject, "Q-CFR").includes(" jev=unmeasured"), inject);
  assert.ok(!/^unmeasured: .*\bQ-CFR\(/m.test(inject), inject);
  assert.ok(lineOf(show, "Q-CFR").endsWith(" jev=unmeasured"), show);
});
test("T-D5 counterpart: with no value the KPI stays `Q-CFR(jev)` on the `unmeasured:` line", () => {
  const { inject } = both([row({ kpi_id: "Q-CFR", value: null, jev_part: "unmeasured" })]);
  assert.match(inject, /^unmeasured: .*\bQ-CFR\(jev\)/m);
  assert.ok(!inject.includes("jev=unmeasured"), inject);
});
caseEnd();

caseBegin("inject-row-without-lines", "hooks/lib/qcd-kpi/inject.js");
// #2020: a KPI with empty soft and hard (C3 of set v2) is measured by the real CLI and never reaches the PM block.
function measuredBlock(rows, values) {
  const state = path.join(TMP, `state-${++n}`);
  const setFile = path.join(TMP, `set-${n}.json`);
  const valuesFile = path.join(TMP, `values-${n}.json`);
  F.writeJson(setFile, F.set(2, rows));
  F.writeJson(valuesFile, values);
  fs.mkdirSync(path.join(TMP, "transcripts"), { recursive: true });
  const env = Object.assign({}, process.env, { AGENTS_STATE_DIR: state, AGENTS_MAIN_ROOT: path.join(TMP, "cfg"), CLAUDE_TRANSCRIPT_BASE_DIR: path.join(TMP, "transcripts"), QCD_FX_VALUES: valuesFile });
  delete env.CLAUDE_CODE_SESSION_ID;
  const registry = path.join(__dirname, "..", "bin", "feature-3228-qcd-kpi", "registry.js");
  const r = spawnSync(process.execPath, [F.CLI, "measure", "--now", NOW, "--set", setFile, "--source-registry", registry], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, `measure exit=${r.status}: ${r.stderr}`);
  const saved = process.env.AGENTS_STATE_DIR;
  process.env.AGENTS_STATE_DIR = state;
  try { return Q.renderQcdKpiBlock(new Date(NOW)); } finally { if (saved === undefined) delete process.env.AGENTS_STATE_DIR; else process.env.AGENTS_STATE_DIR = saved; }
}
const noLines = (id) => F.row(id, { source: "fx-value", formula: { kind: "median", key: id }, baseline: { mode: "tracking" }, warn: [], hard: [] });
test("2020: a measured KPI with empty soft and hard is not shown in the injected block", () => {
  const block = measuredBlock([noLines("C3")], { C3: { value: 0.5 } });
  assert.ok(block === null || lineOf(block, "C3") === "", `block ${block}`);
});
test("2020: counterpart — next to a broken KPI, the line-less KPI is still absent", () => {
  const broken = F.row("A1", { source: "fx-value", formula: { kind: "count", key: "A1" } });
  const block = String(measuredBlock([noLines("C3"), broken], { C3: { value: 99 }, A1: { value: 25 } }));
  assert.match(lineOf(block, "A1"), /^A1 HARD /, block);
  assert.strictEqual(lineOf(block, "C3"), "", block);
});
caseEnd();
