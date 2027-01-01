"use strict";
// Tests: bin/qcd-kpi, bin/lib/qcd-kpi/cli.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3228, cli, ledger, cadence, timeout, env-override, extensibility
// #3228 S3 (detail plan): `bin/qcd-kpi measure|show` run for real against a fixture set (--set) and a fixture
// source registry (--source-registry, ./feature-3228-qcd-kpi/registry.js) in a temp AGENTS_STATE_DIR.
// Assumed seams: QCD_KPI_SOURCE_TIMEOUT_MS shortens the 60 s per-source timeout; `.env` is read from
// $AGENTS_MAIN_ROOT/.env (readDefaultEnvFile). Exit 0 / 1 (set invalid, ledger untouched) / 2 (usage) /
// 3 (a ledger append failed; QCD_FX_APPEND_FAIL in the fixture registry injects it).
// TL3 gap: the real sources against live gh / git — covered by tests/bin/feature-3228-qcd-kpi-sources.js
// with a gh stub; the cron jobs timer calling this CLI is covered by the installer tests.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("./feature-3228-qcd-kpi/fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-cli-"));
const STATE = path.join(TMP, "agents-state");
const CFG = path.join(TMP, "cfg");
const TRANSCRIPTS = path.join(TMP, "transcripts");
for (const d of [STATE, CFG, TRANSCRIPTS]) fs.mkdirSync(d);
const LEDGER = F.ledgerPathIn(path.join(STATE, "logs"));
const VALUES = path.join(TMP, "values.json");
const CTX_OUT = path.join(TMP, "ctx.json");
const REGISTRY = path.join(__dirname, "feature-3228-qcd-kpi", "registry.js");
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
beforeEach(() => {
  fs.rmSync(path.join(STATE, "logs"), { recursive: true, force: true });
  fs.rmSync(path.join(CFG, ".env"), { force: true });
});

const SET = F.load("bin/lib/qcd-kpi/set.js");
const NOW = "2026-12-05T03:00:00.000Z";
const plusDays = (iso, d) => new Date(Date.parse(iso) + d * 86400000).toISOString();

// cli(args, env) -> {status, stdout, stderr, ms}. Ambient QCD_* never reaches the child; each case sets its own.
function cli(args, env) {
  const ambient = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("QCD_")));
  const e = Object.assign(ambient, {
    AGENTS_STATE_DIR: STATE, AGENTS_MAIN_ROOT: CFG, CLAUDE_TRANSCRIPT_BASE_DIR: TRANSCRIPTS, HOME: TMP, USERPROFILE: TMP,
    QCD_FX_VALUES: VALUES, QCD_FX_CTX_OUT: CTX_OUT, QCD_KPI_SOURCE_TIMEOUT_MS: "1500",
  }, env || {});
  delete e.CLAUDE_CODE_SESSION_ID;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [F.CLI, ...args], { cwd: TMP, env: e, encoding: "utf8", timeout: 60000 });
  return { status: r.status, stdout: String(r.stdout || ""), stderr: String(r.stderr || ""), ms: Date.now() - t0, error: r.error };
}
// measure(set, values, now) -> the cli result of one measure run over a fixture set file.
function measure(set, values, now, env) {
  const file = path.join(TMP, `set-v${set.version}.json`);
  F.writeJson(file, set);
  F.writeJson(VALUES, values || {});
  return cli(["measure", "--now", now || NOW, "--set", file, "--source-registry", REGISTRY], env);
}
// ran(r) — exit 1 must come from the CLI's own validation, never from node failing to load it.
function ran(r) {
  assert.ok(fs.existsSync(F.CLI), "bin/qcd-kpi does not exist");
  assert.ok(!/Cannot find module|SyntaxError/.test(r.stderr), `the CLI did not load: ${r.stderr.slice(0, 300)}`);
}
const rows = () => F.readLines(LEDGER);
const rowOf = (id) => rows().filter((r) => r.kpi_id === id).pop();
const fx = (id, source, over) => F.row(id, Object.assign({ source, formula: { kind: "count", key: id } }, over || {}));

caseBegin("measure-writes-row-contract", "bin/lib/qcd-kpi/cli.js");
test("3228 S3: measure exits 0 and writes one row per KPI with the row contract", () => {
  const s = F.set(1, [fx("A1", "fx-value"), fx("B1", "fx-async", { jev_part: { method: "jev", desc: "sample" } })]);
  const r = measure(s, { A1: { value: 15 }, B1: { value: 3, components: { high: 1 } } });
  assert.strictEqual(r.status, 0, r.stderr);
  const a = rowOf("A1");
  const KEYS = ["kpi_id", "kpi_set_version", "definition_hash", "method", "status", "reason", "value", "components", "unit", "measured_at", "baseline", "warn", "hard", "owner_pm", "priority", "cadence"];
  for (const k of KEYS) assert.ok(Object.prototype.hasOwnProperty.call(a, k), `A1 row lacks ${k}: ${JSON.stringify(a)}`);
  assert.deepStrictEqual([a.kpi_set_version, a.status, a.value, a.unit, a.measured_at, a.baseline, a.owner_pm, a.cadence], [1, "measured", 15, "count", NOW, 10, "pm-fixture0001", "daily"]);
  assert.strictEqual(a.definition_hash, SET.definitionHash(s.kpis[0]));
  assert.deepStrictEqual([a.warn.breached, a.warn.terms, a.warn.reference, a.hard.breached], [true, ["abs"], false, false]);
  assert.strictEqual(a.jev_part, undefined, "A1 has no jev_part");
});
test("3228 S3: a row with jev_part records jev_part: unmeasured and keeps components", () => {
  const s = F.set(1, [fx("B1", "fx-async", { jev_part: { method: "jev", desc: "sample" } })]);
  assert.strictEqual(measure(s, { B1: { value: 3, components: { high: 1 } } }).status, 0);
  assert.deepStrictEqual([rowOf("B1").jev_part, rowOf("B1").components], ["unmeasured", { high: 1 }]);
});
test("3228 S3: the source receives ctx with now, window, formula and a gh function", () => {
  const s = F.set(1, [fx("A1", "fx-ctx", { window: { days: 30 } })]);
  assert.strictEqual(measure(s, {}).status, 0);
  const seen = JSON.parse(fs.readFileSync(CTX_OUT, "utf8"));
  assert.deepStrictEqual([seen.now, seen.window, seen.formula, seen.gh], [NOW, { days: 30 }, { kind: "count", key: "A1" }, "function"]);
});
caseEnd();

caseBegin("measure-source-failures", "bin/lib/qcd-kpi/cli.js");
test("3228 S3: a throwing, an unmeasured, a hanging and an unknown source each become unmeasured rows; the run goes on", () => {
  const s = F.set(1, [fx("T1", "fx-throws"), fx("U1", "fx-unmeasured"), fx("H1", "fx-hang"), fx("N1", "no-such-source"), fx("A1", "fx-value")]);
  const r = measure(s, { A1: { value: 1 } });
  assert.strictEqual(r.status, 0, r.stderr);
  for (const id of ["T1", "U1", "H1", "N1"]) {
    assert.strictEqual(rowOf(id) && rowOf(id).status, "unmeasured", id);
    assert.strictEqual(rowOf(id).kpi_id, id);
    assert.ok(typeof rowOf(id).reason === "string" && rowOf(id).reason !== "", `${id} reason`);
  }
  assert.ok(rowOf("T1").reason.includes("fx boom"), rowOf("T1").reason);
  assert.ok(rowOf("U1").reason.includes("fx no data"), rowOf("U1").reason);
  assert.ok(/timeout|timed out/i.test(rowOf("H1").reason), rowOf("H1").reason);
  assert.ok(rowOf("N1").reason.includes("no-such-source"), rowOf("N1").reason);
  assert.deepStrictEqual([rowOf("A1").status, rowOf("A1").value], ["measured", 1]);
});
test("3228 S3: the hanging source is cut by the timeout, not by the test's spawn limit", () => {
  const r = measure(F.set(1, [fx("H1", "fx-hang")]), {});
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.ms < 30000, `took ${r.ms} ms`);
});
caseEnd();

caseBegin("measure-sync-source-timeout", "bin/lib/qcd-kpi/cli.js");
test("3228 S3: a synchronous source that blocks past the timeout becomes an unmeasured timeout row", () => {
  const r = measure(F.set(1, [fx("S1", "fx-sync-slow"), fx("A1", "fx-value")]), { A1: { value: 1 } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual([rowOf("S1").status, /timeout/i.test(rowOf("S1").reason)], ["unmeasured", true], JSON.stringify(rowOf("S1")));
  assert.deepStrictEqual([rowOf("A1").status, rowOf("A1").value], ["measured", 1]);
});
test("3228 S3: a synchronous child process is killed at the time left before the deadline", () => {
  const { runner } = F.load("bin/lib/qcd-kpi/cli.js");
  const t0 = Date.now();
  const run = runner(process.execPath, 800, t0 + 800);
  assert.throws(() => run(["-e", "setTimeout(() => {}, 20000)"]), /timeout after 800 ms/);
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
  assert.throws(() => run(["-e", ""]), /timeout after 800 ms/, "a call after the deadline is refused");
});
caseEnd();

caseBegin("measure-ledger-append-failure", "bin/lib/qcd-kpi/cli.js");
test("3228 S3: a failed ledger append -> exit 3 and one stderr line naming it; the other rows are still written", () => {
  const s = F.set(1, [fx("A1", "fx-value"), fx("B1", "fx-value")]);
  const r = measure(s, { A1: { value: 1 }, B1: { value: 2 } }, NOW, { QCD_FX_APPEND_FAIL: "B1" });
  ran(r);
  assert.strictEqual(r.status, 3, `status ${r.status} stderr ${r.stderr}`);
  const errLines = r.stderr.split(/\r?\n/).filter((l) => l.trim() !== "");
  assert.strictEqual(errLines.length, 1, r.stderr);
  assert.ok(errLines[0].includes("B1") && errLines[0].includes("ENOSPC"), errLines[0]);
  assert.deepStrictEqual([rowOf("A1") && rowOf("A1").value, rowOf("B1")], [1, undefined]);
});
caseEnd();

caseBegin("measure-cadence-thinning", "bin/lib/qcd-kpi/cli.js");
test("3228 S3: a weekly KPI is skipped a day later and measured again a week later; daily is measured each day", () => {
  const s = F.set(1, [fx("W1", "fx-value", { cadence: "weekly" }), fx("DY", "fx-value")]);
  const v = { W1: { value: 1 }, DY: { value: 1 } };
  assert.strictEqual(measure(s, v, NOW).status, 0);
  assert.strictEqual(measure(s, v, plusDays(NOW, 1)).status, 0);
  const count = (id) => rows().filter((r) => r.kpi_id === id).length;
  assert.deepStrictEqual([count("W1"), count("DY")], [1, 2]);
  assert.strictEqual(measure(s, v, plusDays(NOW, 7)).status, 0);
  assert.deepStrictEqual([count("W1"), count("DY")], [2, 3]);
});
caseEnd();

caseBegin("measure-due-after-unmeasured-or-empty", "bin/lib/qcd-kpi/cli.js");
// #3228 p3-4: the cadence counts only a measured or empty row as done; an unmeasured row is retried the next run.
const plusHours = (iso, h) => new Date(Date.parse(iso) + h * 3600000).toISOString();
const countOf = (id) => rows().filter((r) => r.kpi_id === id).length;
const weekly = () => F.set(1, [fx("W1", "fx-value", { cadence: "weekly" })]);
test("3228 p3-4: a weekly KPI whose last row is unmeasured is measured again the next day", () => {
  assert.strictEqual(measure(weekly(), { W1: { unmeasured: "gh failed: HTTP 502" } }, NOW).status, 0);
  assert.strictEqual(rowOf("W1").status, "unmeasured");
  assert.strictEqual(measure(weekly(), { W1: { value: 1 } }, plusDays(NOW, 1)).status, 0);
  assert.deepStrictEqual([countOf("W1"), rowOf("W1").status, rowOf("W1").value], [2, "measured", 1]);
});
test("3228 p3-4: a weekly KPI whose last row is empty is not measured again before 156h, and is at 157h", () => {
  assert.strictEqual(measure(weekly(), { W1: { empty: "no PR merged in the window" } }, NOW).status, 0);
  assert.strictEqual(measure(weekly(), { W1: { value: 1 } }, plusDays(NOW, 1)).status, 0);
  assert.strictEqual(measure(weekly(), { W1: { value: 1 } }, plusHours(NOW, 155)).status, 0);
  assert.strictEqual(countOf("W1"), 1, JSON.stringify(rows()));
  assert.strictEqual(measure(weekly(), { W1: { value: 1 } }, plusHours(NOW, 157)).status, 0);
  assert.deepStrictEqual([countOf("W1"), rowOf("W1").status], [2, "measured"]);
});
test("3228 p3-4: counterpart — an unmeasured row after a recent measured row does not make the KPI due early", () => {
  F.writeLines(LEDGER, [F.ledgerRow({ kpi_id: "W1", cadence: "weekly", measured_at: plusDays(NOW, -1) }),
    F.ledgerRow({ kpi_id: "W1", cadence: "weekly", status: "unmeasured", value: null, reason: "gh failed", measured_at: NOW })]);
  assert.strictEqual(measure(weekly(), { W1: { value: 1 } }, plusDays(NOW, 1)).status, 0);
  assert.strictEqual(countOf("W1"), 2, "the measured row 2 days back still holds the week");
});
test("3228 p3-4: a weekly KPI with no row yet is measured", () => {
  assert.strictEqual(measure(weekly(), { W1: { value: 3 } }, NOW).status, 0);
  assert.deepStrictEqual([countOf("W1"), rowOf("W1").value], [1, 3]);
});
caseEnd();

caseBegin("measure-empty-row-shape", "bin/lib/qcd-kpi/cli.js");
// #3228 p3-5: a source's {empty: reason} is a row of status "empty": no value, lines not judged, baseline carried.
const tracking = (over) => F.set(1, [fx("E1", "fx-value", Object.assign({ baseline: { mode: "tracking" }, warn:[{ kind: "abs", value: 0 }],
  hard: [{ kind: "abs", value: 0 }], jev_part: { method: "jev", desc: "sample" } }, over || {}))]);
test("3228 p3-5: an empty result is written as status empty, value null, the reason, NOT_JUDGED lines and no jev_part", () => {
  assert.strictEqual(measure(tracking(), { E1: { value: 10 } }, NOW).status, 0);
  assert.strictEqual(measure(tracking(), { E1: { empty: "no PR merged in the window" } }, plusDays(NOW, 1)).status, 0);
  const e = rowOf("E1");
  assert.deepStrictEqual([e.status, e.value, e.reason], ["empty", null, "no PR merged in the window"], JSON.stringify(e));
  const NJ = { breached: false, terms: [], reference: false };
  assert.deepStrictEqual([e.warn, e.hard], [NJ, NJ]);
  assert.strictEqual(e.baseline, 10, "the baseline is carried from the last measured row, never 0");
  assert.ok(!Object.prototype.hasOwnProperty.call(e, "jev_part"), `no jev_part: ${JSON.stringify(e)}`);
});
test("3228 p3-5: the next measured row takes its baseline from the measured row before the empty one", () => {
  assert.strictEqual(measure(tracking(), { E1: { value: 10 } }, NOW).status, 0);
  assert.strictEqual(measure(tracking(), { E1: { empty: "no PR merged in the window" } }, plusDays(NOW, 1)).status, 0);
  assert.strictEqual(measure(tracking(), { E1: { value: 12 } }, plusDays(NOW, 2)).status, 0);
  assert.deepStrictEqual([rowOf("E1").status, rowOf("E1").baseline], ["measured", 10], JSON.stringify(rowOf("E1")));
});
test("3228 p3-5: counterpart — an unmeasured result is still status unmeasured with jev_part", () => {
  assert.strictEqual(measure(tracking(), { E1: { unmeasured: "gh failed" } }, NOW).status, 0);
  assert.deepStrictEqual([rowOf("E1").status, rowOf("E1").jev_part], ["unmeasured", "unmeasured"]);
});
test("3228 p3-5: show prints EMPTY (<reason>) for an empty row and UNMEASURED for an unmeasured one", () => {
  F.writeLines(LEDGER, [F.ledgerRow({ kpi_id: "E1", status: "empty", value: null, reason: "no PR merged in the window" }),
    F.ledgerRow({ kpi_id: "U1", status: "unmeasured", value: null, reason: "gh failed" })]);
  const out = cli(["show"]);
  assert.strictEqual(out.status, 0, out.stderr);
  assert.match(out.stdout, /^E1 v1 EMPTY \(no PR merged in the window\) /m);
  assert.match(out.stdout, /^U1 v1 UNMEASURED \(gh failed\) /m);
});
caseEnd();

caseBegin("measure-invalid-set-exit-1", "bin/lib/qcd-kpi/cli.js");
const seeded = () => {
  F.writeLines(LEDGER, [F.ledgerRow({ kpi_id: "A1" })]);
  return fs.readFileSync(LEDGER);
};
test("3228 S3: a set with a duplicate id -> exit 1, a reason on stderr, the ledger unchanged to the byte", () => {
  const before = seeded();
  const r = measure(F.set(1, [fx("A1", "fx-value"), fx("A1", "fx-value")]), { A1: { value: 99 } });
  ran(r);
  assert.strictEqual(r.status, 1, `status ${r.status} stderr ${r.stderr}`);
  assert.ok(r.stderr.trim() !== "", "stderr is empty");
  assert.ok(fs.readFileSync(LEDGER).equals(before), "ledger bytes changed");
});
test("3228 S3: a schema-invalid set -> exit 1 and the ledger unchanged", () => {
  const before = seeded();
  const r = measure(F.set(1, [fx("A1", "fx-value", { cadence: "hourly" })]), { A1: { value: 99 } });
  ran(r);
  assert.strictEqual(r.status, 1, `status ${r.status}`);
  assert.ok(fs.readFileSync(LEDGER).equals(before), "ledger bytes changed");
});
test("3228 S3: an unreadable --set path -> exit 1 and no ledger created", () => {
  const r = cli(["measure", "--now", NOW, "--set", path.join(TMP, "missing.json"), "--source-registry", REGISTRY]);
  ran(r);
  assert.strictEqual(r.status, 1, `status ${r.status}`);
  assert.strictEqual(fs.existsSync(LEDGER), false);
});
caseEnd();

caseBegin("measure-env-override", "bin/lib/qcd-kpi/cli.js");
test("3228 S3: QCD_<ID>_WARN_ABS in $AGENTS_MAIN_ROOT/.env moves the WARN line the run judges with", () => {
  const s = F.set(1, [fx("A1", "fx-value")]);
  fs.writeFileSync(path.join(CFG, ".env"), "QCD_A1_WARN_ABS=\n");
  assert.strictEqual(measure(s, { A1: { value: 15 } }).status, 0);
  assert.strictEqual(rowOf("A1").warn.breached, true);
  fs.rmSync(path.join(STATE, "logs"), { recursive: true, force: true });
  fs.writeFileSync(path.join(CFG, ".env"), "QCD_A1_WARN_ABS=20\n");
  assert.strictEqual(measure(s, { A1: { value: 15 } }).status, 0);
  assert.strictEqual(rowOf("A1").warn.breached, false);
});
test("3228 S3: QCD_<ID>_WARN_ABS in the process env (not .env) does not move the WARN line", () => {
  const s = F.set(1, [fx("A1", "fx-value")]);
  assert.strictEqual(measure(s, { A1: { value: 15 } }, NOW, { QCD_A1_WARN_ABS: "20" }).status, 0);
  assert.strictEqual(rowOf("A1").warn.breached, true);
});
caseEnd();

caseBegin("measure-tracking-baseline-persists", "bin/lib/qcd-kpi/cli.js");
test("3228 S3: a tracking baseline is restored from the ledger and only moves in the good direction", () => {
  const s = F.set(1, [fx("TB", "fx-value", { baseline: { mode: "tracking" }, warn:[{ kind: "abs", value: 0 }], hard: [{ kind: "ratio", tolerance: 0 }] })]);
  assert.strictEqual(measure(s, { TB: { value: 10 } }, NOW).status, 0);
  assert.deepStrictEqual([rowOf("TB").baseline, rowOf("TB").hard.breached], [10, false]);
  assert.strictEqual(measure(s, { TB: { value: 12 } }, plusDays(NOW, 1)).status, 0);
  assert.deepStrictEqual([rowOf("TB").baseline, rowOf("TB").hard.breached], [10, true]);
  assert.strictEqual(measure(s, { TB: { value: 8 } }, plusDays(NOW, 2)).status, 0);
  assert.deepStrictEqual([rowOf("TB").baseline, rowOf("TB").hard.breached], [8, false]);
});
caseEnd();

caseBegin("measure-v1-to-v2-migration", "bin/lib/qcd-kpi/cli.js");
// #2020: the tracking baseline is restored by definition_hash, so moving from a set v1 to a v2 that only adds a
// row leaves the ten v1 ids' baselines and WARN/HARD verdicts as they would be under v1 alone.
const MIG_IDS = ["T1", "T2", "T3", "T4", "T5", "T6", "X1", "X2", "X3", "X4"];
const migRows = () => MIG_IDS.map((id, i) => fx(id, "fx-value", id.startsWith("T")
  ? { good: i % 2 ? "up" : "down", baseline: { mode: "tracking" }, warn:[{ kind: "ratio", tolerance: 0.1 }], hard: [{ kind: "ratio", tolerance: 0 }] }
  : { baseline: { mode: "fixed", value: 10 + i }, warn:[{ kind: "abs", value: 12 + i }], hard: [{ kind: "abs", value: 20 }] }));
const migValues = (day) => Object.fromEntries(MIG_IDS.map((id, i) => [id, { value: day === 0 ? 10 + i : (i % 2 ? 6 + i : 14 + i) }]));
// The whole latest row of each id, less kpi_set_version (the one field the set change is meant to move).
const verdicts = () => Object.fromEntries(MIG_IDS.map((id) => {
  const { kpi_set_version: _v, ...rest } = rowOf(id);
  return [id, rest];
}));
test("2020: v1 -> v2 keeps the ten ids' rows (baseline, WARN/HARD verdicts and every other field) equal to v1 alone; the new row breaks nothing", () => {
  const v1 = F.set(1, migRows());
  assert.strictEqual(measure(v1, migValues(0), NOW).status, 0);
  assert.strictEqual(measure(v1, migValues(1), plusDays(NOW, 1)).status, 0);
  const alone = verdicts();
  assert.ok(MIG_IDS.filter((id) => id.startsWith("T")).every((id) => alone[id].hard.breached), `precondition: v1 alone breaks the tracking HARD lines ${JSON.stringify(alone)}`);
  fs.rmSync(path.join(STATE, "logs"), { recursive: true, force: true });
  assert.strictEqual(measure(v1, migValues(0), NOW).status, 0);
  const v2 = F.set(2, [...migRows(), fx("NW", "fx-value", { baseline: { mode: "tracking" }, warn: [], hard: [] })]);
  const r = measure(v2, Object.assign(migValues(1), { NW: { value: 0.5 } }), plusDays(NOW, 1));
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(verdicts(), alone);
  const c3 = rowOf("NW");
  assert.deepStrictEqual([c3.kpi_set_version, c3.status, c3.value, c3.baseline, c3.definition_hash, c3.warn.breached, c3.warn.terms, c3.hard.breached, c3.hard.terms],
    [2, "measured", 0.5, 0.5, SET.definitionHash(v2.kpis[v2.kpis.length - 1]), false, [], false, []], JSON.stringify(c3));
});
test("2020: counterpart — a row whose definition changed under v2 does not inherit the v1 baseline", () => {
  const row = (subject) => fx("T1", "fx-value", { subject, baseline: { mode: "tracking" }, hard: [{ kind: "ratio", tolerance: 0 }] });
  assert.strictEqual(measure(F.set(1, [row("T1-subject")]), { T1: { value: 10 } }, NOW).status, 0);
  assert.strictEqual(measure(F.set(2, [row("another meaning")]), { T1: { value: 14 } }, plusDays(NOW, 1)).status, 0);
  assert.deepStrictEqual([rowOf("T1").baseline, rowOf("T1").hard.breached], [14, false]);
});
caseEnd();

caseBegin("extensibility-new-id", "bin/lib/qcd-kpi/cli.js");
test("3228 S3: a fixture set v2 with a new id and a fixture source is measured and injected with no module change", () => {
  const s = F.set(2, [fx("A1", "fx-value"), fx("Z9", "fx-value", { owner_pm: "pm-fixture0002" })]);
  assert.strictEqual(measure(s, { A1: { value: 1 }, Z9: { value: 25 } }).status, 0);
  assert.deepStrictEqual([rowOf("Z9").kpi_set_version, rowOf("Z9").hard.breached], [2, true]);
  const prev = process.env.AGENTS_STATE_DIR;
  process.env.AGENTS_STATE_DIR = STATE;
  try {
    const block = F.load("hooks/lib/qcd-kpi/inject.js").renderQcdKpiBlock(new Date(NOW));
    assert.ok(typeof block === "string" && /^Z9 HARD\b.*owner=pm-fixture0002/m.test(block), `block ${block}`);
  } finally {
    if (prev === undefined) delete process.env.AGENTS_STATE_DIR; else process.env.AGENTS_STATE_DIR = prev;
  }
});
caseEnd();

caseBegin("show-marks", "bin/lib/qcd-kpi/cli.js");
// #3228 detail (display.js rules): show names the same class the injected block shows, rounds value and baseline,
// keeps `ok` for an unbroken row and marks a valued Jev-unmeasured row with ` jev=unmeasured` at the line end.
const brk = (reference = false) => ({ breached: true, terms: ["abs"], reference });
function showMarks() {
  F.writeLines(LEDGER, [
    F.ledgerRow({ kpi_id: "H1", hard: brk(), warn:brk() }),
    F.ledgerRow({ kpi_id: "S1", warn:brk() }),
    F.ledgerRow({ kpi_id: "R1", hard: brk(true) }),
    F.ledgerRow({ kpi_id: "Q-ORC", unit: "count", value: 21, baseline: 20, hard: brk(true), warn:brk() }),
    F.ledgerRow({ kpi_id: "RS", warn:brk(true) }),
    F.ledgerRow({ kpi_id: "OK", value: 7 }),
    F.ledgerRow({ kpi_id: "F1", unit: "%", value: 12.380952380952381, baseline: 0.012345, warn:brk() }),
    F.ledgerRow({ kpi_id: "J1", value: 30, jev_part: "unmeasured", warn:brk() }),
  ]);
  const r = cli(["show"]);
  assert.strictEqual(r.status, 0, r.stderr);
  return (id) => r.stdout.split("\n").find((l) => l.startsWith(`${id} `)) || "";
}
test("3228 display: a non-reference HARD is HARD, a WARN is WARN, a lone reference HARD is `HARD (reference)`", () => {
  const line = showMarks();
  assert.match(line("H1"), /^H1 v1 HARD value=/);
  assert.match(line("S1"), /^S1 v1 WARN value=/);
  assert.match(line("R1"), /^R1 v1 HARD \(reference\) value=/);
});
test("3228 display: the 12-08 Q-ORC (reference HARD + WARN) is WARN with ` +HARD (reference)`, `value=21 count`", () => {
  const q4 = showMarks()("Q-ORC");
  assert.match(q4, /^Q-ORC v1 WARN\b/);
  assert.ok(q4.includes(" +HARD (reference)") && q4.includes("value=21 count baseline=20"), q4);
});
test("3228 display: a reference WARN is `WARN (reference)`; an unbroken row stays `ok`", () => {
  const line = showMarks();
  assert.match(line("RS"), /^RS v1 WARN \(reference\) value=/);
  assert.match(line("OK"), /^OK v1 ok value=7 /);
});
test("3228 display: value and baseline are rounded (`value=12.4 %`, `baseline=0.012`)", () => {
  assert.match(showMarks()("F1"), /^F1 v1 WARN value=12\.4 % baseline=0\.012 /);
});
test("3228 display: a valued Jev-unmeasured row ends with ` jev=unmeasured`; others carry no mark", () => {
  const line = showMarks();
  assert.ok(line("J1").endsWith(" jev=unmeasured"), line("J1"));
  assert.ok(!line("S1").includes("jev="), line("S1"));
});
caseEnd();

caseBegin("show-and-usage", "bin/lib/qcd-kpi/cli.js");
test("3228 S3: show lists the latest row of each id; --id narrows to one", () => {
  F.writeLines(LEDGER, [F.ledgerRow({ kpi_id: "A1", value: 7 }), F.ledgerRow({ kpi_id: "B1", value: 8 }), "{broken"]);
  const all = cli(["show"]);
  assert.strictEqual(all.status, 0, all.stderr);
  assert.ok(all.stdout.includes("A1") && all.stdout.includes("B1"), all.stdout);
  const one = cli(["show", "--id", "A1"]);
  assert.strictEqual(one.status, 0, one.stderr);
  assert.ok(one.stdout.includes("A1") && !one.stdout.includes("B1"), one.stdout);
});
test("3228 S3: show reports the corrupt line count", () => {
  F.writeLines(LEDGER, [F.ledgerRow({ kpi_id: "A1" }), "{broken", "{broken"]);
  assert.match(cli(["show"]).stdout, /corrupt\D*2|2\D*corrupt/i);
});
test("3228 S3: show marks a definition_hash change", () => {
  F.writeLines(LEDGER, [F.ledgerRow({ kpi_id: "A1", definition_hash: "h-a" }), F.ledgerRow({ kpi_id: "A1", definition_hash: "h-b", measured_at: "2026-12-05T03:00:00Z" })]);
  const out = cli(["show", "--id", "A1"]);
  assert.strictEqual(out.status, 0, out.stderr);
  assert.match(out.stdout, /h-a/);
  assert.match(out.stdout, /h-b/);
});
for (const [what, args] of [["no subcommand", []], ["an unknown subcommand", ["frobnicate"]], ["an unknown flag", ["measure", "--bogus"]], ["an invalid --now", ["measure", "--now", "yesterday"]], ["--id without a value", ["show", "--id"]]]) {
  test(`3228 S3: ${what} -> exit 2`, () => {
    const r = cli(args);
    assert.strictEqual(r.status, 2, `status ${r.status} stderr ${r.stderr}`);
    assert.strictEqual(fs.existsSync(LEDGER), false);
  });
}
caseEnd();
