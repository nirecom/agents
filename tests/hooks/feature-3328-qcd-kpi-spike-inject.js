"use strict";
// Tests: hooks/lib/qcd-kpi/spike.js, hooks/lib/qcd-kpi/inject.js, hooks/lib/qcd-kpi/display.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3328, spike, inject, byte-budget, malformed-input, boundary, issue-3331, omitted-line
// #3328 S11: renderQcdKpiBlock folds <logDir>/qcd-kpi-spike.json into one `spike:` line, worse parts first; fit()
// drops better parts -> reference HARD -> WARN -> worse parts and never non-reference HARD or promoted lines.
// A missing, corrupt or over-2-day-old result adds `spike(stale)` to the unmeasured line. Assumed part form:
// `<kpi>[.<sub>] ↑<value> (UCL <ucl>)` / `↓<value> (LCL <lcl>)`, joined by ", ", then ` ; data-short=<N>`.
// The child probe fails the case on any gh / git launch. The 8192-byte PML2 envelope is pinned by the 3056 pml2-p3 cases.
// TL3 gap (what this test does NOT catch):
// - a real SessionStart host feeding the spike line to the model.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../bin/feature-3228-qcd-kpi/fixture");
const { ON, expectHere } = require("./feature-3228-qcd-kpi/expected-seed");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-spike-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
const CFG = path.join(TMP, "cfg");
const HOME = path.join(TMP, "home");
const NO_SESSIONS_CONFIG = path.join(TMP, "no-sessions", ".claude");
for (const d of [CFG, HOME, path.join(TMP, "transcripts")]) fs.mkdirSync(d, { recursive: true });
expectHere(HOME);
const PROBE =path.join(__dirname, "feature-3328-qcd-kpi-spike-inject", "probe.js");
const NOW = "2026-12-05T03:00:00.000Z";
const fresh = "2026-12-05T02:00:00.000Z";
let n = 0;

// run(rows, spike, opts) -> {out, spawned}; spike: an object (written as JSON), a string (written as is) or null (no file).
function run(rows, spike, opts = {}) {
  const dir = path.join(TMP, `state-${++n}`);
  const logs = path.join(dir, "logs");
  fs.mkdirSync(logs, { recursive: true });
  F.writeLines(F.ledgerPathIn(logs), rows);
  if (spike !== null) fs.writeFileSync(path.join(logs, "qcd-kpi-spike.json"), typeof spike === "string" ? spike : JSON.stringify(spike));
  const env = Object.assign({}, process.env, ON, { AGENTS_STATE_DIR: dir, AGENTS_MAIN_ROOT: CFG, CONV_LANG: "english", CLAUDE_CONFIG_DIR: NO_SESSIONS_CONFIG,
    HOME, USERPROFILE: HOME, CLAUDE_TRANSCRIPT_BASE_DIR: path.join(TMP, "transcripts") });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = cp.spawnSync(process.execPath, [PROBE, NOW, JSON.stringify(opts)], { cwd: TMP, env, encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(`probe exit=${r.status}: ${String(r.stderr).split("\n").find((l) => /Error|Cannot find/.test(l)) || r.stderr}`);
  return JSON.parse(r.stdout);
}
const lines = (out) => String(out).split("\n");
const spikeLine = (out) => lines(out).find((l) => l.startsWith("spike:"));
const unmeasuredLine = (out) => lines(out).find((l) => l.startsWith("unmeasured:")) || "";
const broke = (terms, reference = false) => ({ breached: true, terms, reference });
const pt = (kpi, sub, value, direction, worse, ucl = 4.783, lcl = 0.5) => ({ kpi, sub, day: "2026-12-04", value, ucl, lcl, direction, worse });
const spikeOf = (spikes, over = {}) => Object.assign({ computed_at: fresh, day: "2026-12-04", spikes, data_short: 2 }, over);
const QUIET = [F.ledgerRow({ kpi_id: "C-RTR", measured_at: fresh })];

caseBegin("spike-line-format", "hooks/lib/qcd-kpi/spike.js");
test("3328 S11: the spike results become one line, worse parts before better ones, then data-short", () => {
  const out = run(QUIET, spikeOf([pt("Q-ROP", null, 0, "down", false), pt("D-OIS", "in", 10, "up", true)])).out;
  assert.strictEqual(lines(out).filter((l) => l.startsWith("spike:")).length, 1, out);
  assert.strictEqual(spikeLine(out), "spike: D-OIS.in ↑10 (UCL 4.8), Q-ROP ↓0 (LCL 0.5) ; data-short=2");
});
test("3328 S11 boundary: no spike and no data-short adds no spike line and no stale mark", () => {
  const out = run(QUIET, spikeOf([], { data_short: 0 })).out;
  assert.ok(out === null || (!spikeLine(out) && !String(out).includes("spike(stale)")), String(out));
});
caseEnd();

caseBegin("spike-stale", "hooks/lib/qcd-kpi/spike.js");
for (const [name, spike] of [["missing", null], ["corrupt", "{not json"], ["older than 2 days", spikeOf([pt("D-OIS", "in", 10, "up", true)], { computed_at: "2026-12-03T02:59:00.000Z" })]]) {
  test(`3328 S11 malformed: a ${name} spike result marks spike(stale) on the unmeasured line and shows no spike line`, () => {
    const out = run(QUIET, spike).out;
    assert.match(unmeasuredLine(out), /\bspike\(stale\)/, String(out));
    assert.strictEqual(spikeLine(out), undefined, String(out));
  });
}
test("3328 S11 boundary: a result just under 2 days old is not stale", () => {
  const out = run(QUIET, spikeOf([pt("D-OIS", "in", 10, "up", true)], { computed_at: "2026-12-03T03:01:00.000Z" })).out;
  assert.ok(!String(out).includes("spike(stale)"), String(out));
  assert.ok(spikeLine(out), String(out));
});
caseEnd();

caseBegin("spike-no-gh-git", "hooks/lib/qcd-kpi/inject.js");
test("3328 S11: rendering never launches gh or git, with a fresh, stale or missing spike result", () => {
  for (const spike of [spikeOf([pt("D-OIS", "in", 10, "up", true)]), spikeOf([], { computed_at: "2026-11-01T00:00:00.000Z" }), null]) {
    const r = run(QUIET, spike);
    assert.deepStrictEqual(r.spawned.filter((c) => c === "gh" || c === "git"), [], JSON.stringify(r.spawned));
  }
});
caseEnd();

caseBegin("spike-drop-order", "hooks/lib/qcd-kpi/inject.js");
const PROMOTED = { breached: true, terms: ["abs"], reference: false, since: "2026-11-27T03:00:00.000Z", promoted: true };
const MIX = [
  F.ledgerRow({ kpi_id: "D-TTR", unit: "h", value: 200, measured_at: fresh, hard: broke(["abs"]), owner_pm: "pm-longowner0001" }),
  F.ledgerRow({ kpi_id: "C-UWT", unit: "h", value: 15, measured_at: fresh, warn: PROMOTED, owner_pm: "pm-longowner0001" }),
  F.ledgerRow({ kpi_id: "C-RTR", value: 90, measured_at: fresh, hard: broke(["abs"], true), owner_pm: "pm-longowner0001" }),
  F.ledgerRow({ kpi_id: "D-OIS", value: 690, measured_at: fresh, warn: broke(["ratio"]), owner_pm: "pm-longowner0001" }),
];
const WORSE = ["D-OIS.in", "Q-XFD.in", "Q-CFR"];
const BETTER = ["D-OIS.out", "Q-XFD.out", "Q-ROP"];
const MIX_SPIKE = spikeOf([pt("D-OIS", "out", 9, "up", false), pt("Q-XFD", "out", 7, "up", false), pt("Q-ROP", null, 0, "down", false),
  pt("D-OIS", "in", 10, "up", true), pt("Q-XFD", "in", 8, "up", true), pt("Q-CFR", null, 6, "up", true)]);
// shape(out) -> what survived: counts of worse / better parts and the presence of each ledger line kind.
function shape(out) {
  const s = spikeLine(out) || "";
  const has = (label) => s.includes(` ${label} `) || s.startsWith(`spike: ${label} `);
  return { worse: WORSE.filter(has).length, better: BETTER.filter(has).length, refHard: /^C-RTR HARD/m.test(out),
    warn: /^D-OIS WARN/m.test(out), hard: /^D-TTR HARD/m.test(out), promoted: /^C-UWT HARD \(WARN since 2026-11-27\)/m.test(out) };
}
test("3328 S11: with room for everything every part and line is shown", () => {
  assert.deepStrictEqual(shape(run(MIX, MIX_SPIKE, { maxBytes: 100000 }).out),
    { worse: 3, better: 3, refHard: true, warn: true, hard: true, promoted: true });
});
test("3328 S11: shrinking the cap drops better parts -> reference HARD -> WARN -> worse parts; HARD and promoted stay", () => {
  const full = Buffer.byteLength(run(MIX, MIX_SPIKE, { maxBytes: 100000 }).out, "utf8");
  const first = shape(run(MIX, MIX_SPIKE, { maxBytes: full - 1 }).out);
  assert.ok(first.better < 3 && first.worse === 3 && first.refHard && first.warn, `first drop is a better part: ${JSON.stringify(first)}`);
  for (let cap = full - 1; cap > 120; cap -= Math.max(10, Math.floor(full / 14))) {
    const out = run(MIX, MIX_SPIKE, { maxBytes: cap, keepHard: true }).out;
    const s = shape(out);
    const at = `cap=${cap} ${JSON.stringify(s)}`;
    assert.ok(s.hard && s.promoted, `HARD and promoted stay: ${at}`);
    if (s.worse < 3) assert.ok(!s.better && !s.refHard && !s.warn, `worse parts go last: ${at}`);
    if (!s.warn) assert.ok(!s.better && !s.refHard, `WARN goes after reference HARD and better parts: ${at}`);
    if (!s.refHard) assert.strictEqual(s.better, 0, `reference HARD goes after the better parts: ${at}`);
  }
});
test("3331: `(N more broken lines dropped)` counts the dropped spike parts only, never a dropped KPI row", () => {
  const full = Buffer.byteLength(run(MIX, MIX_SPIKE, { maxBytes: 100000 }).out, "utf8");
  let both = 0;
  for (let cap = full; cap > 120; cap -= Math.floor(full / 14)) {
    const out = run(MIX, MIX_SPIKE, { maxBytes: cap, keepHard: true }).out;
    const s = shape(out);
    const gone = WORSE.length + BETTER.length - s.worse - s.better;
    assert.deepStrictEqual(lines(out).filter((l) => l.includes("more broken lines dropped")), gone ? [`(${gone} more broken lines dropped)`] : [], `cap=${cap} ${out}`);
    if (gone && !s.refHard) both += 1;
  }
  assert.ok(both > 0, "fixture: no cap dropped both a KPI row and a spike part");
});
caseEnd();

caseBegin("spike-byte-budget", "hooks/lib/qcd-kpi/inject.js");
const LABELS = [["D-OIS", "in"], ["D-OIS", "out"], ["Q-XFD", "in"], ["Q-XFD", "out"], ["Q-CFR", null], ["Q-ROP", null], ["Q-ORC", null],
  ["D-TTR", null], ["D-CLT", null], ["C-TCR", null], ["C-UWT", null], ["C-RTT", null], ["C-RTR", null], ["C-RCT", null]];
const MAX_SPIKE = spikeOf(LABELS.map(([k, s], i) => pt(k, s, 123456.789 + i, i % 2 ? "down" : "up", i % 3 !== 0, 99999.99, -99999.99)), { data_short: 9999 });
const MAX_ROWS = ["D-TTR", "D-CLT", "C-UWT", "C-RTT"].map((id) => F.ledgerRow({ kpi_id: id, unit: "h", value: 99999.9, baseline: 99999.9,
  measured_at: fresh, warn: PROMOTED, owner_pm: "pm-longowner0001" }));
for (const [name, opts] of [["default", {}], ["pml2", { level: "pml2" }]]) {
  test(`3328 S11 budget (${name}): the longest spike line with promoted lines fits 2048 bytes, keeps the header and every promoted line`, () => {
    const out = run(MAX_ROWS, MAX_SPIKE, opts).out;
    assert.strictEqual(typeof out, "string", "promoted lines and spikes always give a block");
    assert.ok(Buffer.byteLength(out, "utf8") <= 2048, `${Buffer.byteLength(out, "utf8")} bytes`);
    assert.ok(out.startsWith("[qcd-kpi"), out.slice(0, 80));
    for (const id of ["D-TTR", "D-CLT", "C-UWT", "C-RTT"]) assert.match(out, new RegExp(`^${id} HARD \\(WARN since`, "m"), id);
  });
}
caseEnd();
