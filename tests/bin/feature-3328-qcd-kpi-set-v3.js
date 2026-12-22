"use strict";
// Tests: bin/lib/qcd-kpi/set.js, bin/lib/qcd-kpi/sets/v3.json, bin/lib/qcd-kpi/judge.js, bin/lib/qcd-kpi/cli.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3328, schema, id-stability, rename, warn, env-override, cli
// #3328 S2-S4: set v3 renames the ids (hooks/lib/qcd-kpi/rename.js) and the first line `soft` -> `warn` with every
// definition_hash kept; set.js normalizes `soft` on load, rejects a row holding both, applies the id format only from
// ID_FORMAT_FROM_VERSION (3), compares ids through canonicalId and rejects colliding `.env` names. measure and
// show carry an old-id history over to the new id; measure warns on stderr about orphan / old-form QCD_* names.
// TL3 gap: the nightly scheduler running measure on a real ledger is covered by the installer tests.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("./feature-3228-qcd-kpi/fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-v3-"));
const STATE = path.join(TMP, "agents-state");
const CFG = path.join(TMP, "cfg");
for (const d of [STATE, CFG, path.join(TMP, "transcripts")]) fs.mkdirSync(d);
const LEDGER = F.ledgerPathIn(path.join(STATE, "logs"));
const VALUES = path.join(TMP, "values.json");
const REGISTRY = path.join(__dirname, "feature-3228-qcd-kpi", "registry.js");
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
beforeEach(() => {
  fs.rmSync(path.join(STATE, "logs"), { recursive: true, force: true });
  fs.rmSync(path.join(CFG, ".env"), { force: true });
});

const SET = F.load("bin/lib/qcd-kpi/set.js");
const R = F.load("hooks/lib/qcd-kpi/rename.js");
const J = F.load("bin/lib/qcd-kpi/judge.js");
const SETS = path.dirname(F.V1);
const V3 = path.join(SETS, "v3.json");
const raw = (f) => JSON.parse(fs.readFileSync(path.join(SETS, f), "utf8"));
const NOW = "2026-12-22T03:00:00.000Z";
const plusDays = (iso, d) => new Date(Date.parse(iso) + d * 86400000).toISOString();
// same(id, over): a row whose meaning fields do not depend on its id, so a rename pair shares one hash.
const same = (id, over) => F.row(id, Object.assign({ subject: "one meaning" }, over || {}));
const errorsOf = (s) => SET.validateSet(s).errors.join("\n");

caseBegin("v3-mirrors-v2", "bin/lib/qcd-kpi/sets/v3.json");
test("3328 S2: v3.json exists, is version 3, loads and validates", () => {
  assert.ok(fs.existsSync(V3), "bin/lib/qcd-kpi/sets/v3.json does not exist");
  const s = SET.loadSet(V3);
  assert.deepStrictEqual([s.version, SET.validateSet(s).errors], [3, []]);
});
test("3328 S2: v3 holds exactly the renamed v2 ids, each with the definition_hash of its v2 pair", () => {
  const v2 = raw("v2.json");
  const v3 = raw("v3.json");
  assert.deepStrictEqual(v3.kpis.map((k) => k.id).sort(), v2.kpis.map((k) => R.canonicalId(k.id)).sort());
  for (const old of v2.kpis) {
    const nu = v3.kpis.find((k) => k.id === R.canonicalId(old.id));
    assert.strictEqual(SET.definitionHash(nu), SET.definitionHash(old), `${old.id} -> ${nu.id}`);
  }
});
test("3328 S2: v3 rows carry `warn` (the v2 `soft` line) and no `soft`; every other field but id and title is the v2 one", () => {
  const v2 = raw("v2.json");
  for (const nu of raw("v3.json").kpis) {
    const old = v2.kpis.find((k) => R.canonicalId(k.id) === nu.id);
    assert.ok(!Object.prototype.hasOwnProperty.call(nu, "soft"), `${nu.id} still has soft`);
    assert.deepStrictEqual(nu.warn, old.soft, nu.id);
    const rest = (r) => { const { id: _i, title: _t, soft: _s, warn: _w, ...o } = r; return o; };
    assert.deepStrictEqual(rest(nu), rest(old), nu.id);
  }
});
// The issue #3328 Changes 5 table: "(unchanged)" keeps the v2 title, the DORA rows take the DORA name.
const V3_TITLES = {
  "D-OIS": "Open issues", "Q-XFD": "Test files carrying xfail debt", "Q-CFR": "Change fail rate",
  "Q-ORC": "Merges that left review concerns open", "Q-ROP": "Closed issues that were reopened",
  "D-TTR": "Time to restore service", "C-UWT": "User waits per session", "D-CLT": "Change lead time",
  "C-RTT": "Token share of review_tests", "C-RTR": "review_tests re-entries per session",
  "C-TCR": "Test-to-code line ratio per merged PR",
};
test("3328 S2: every v3 id carries the title of the issue's Changes 5 table, and no other id exists", () => {
  const got = Object.fromEntries(raw("v3.json").kpis.map((k) => [k.id, k.title]));
  assert.deepStrictEqual(got, V3_TITLES);
});
test("3328 S2: counterpart — the unchanged titles are the v2 titles of the renamed pair", () => {
  for (const old of raw("v2.json").kpis.filter((k) => !["Q3", "Q6", "D1"].includes(k.id))) {
    assert.strictEqual(V3_TITLES[R.canonicalId(old.id)], old.title, old.id);
  }
});
test("3328 S2: Q-ORC keeps the #3229 HARD activation", () => {
  const orc = raw("v3.json").kpis.find((k) => k.id === "Q-ORC");
  assert.deepStrictEqual(orc && orc.activation, { hard: [{ kind: "issue-closed", issue: 3229 }] });
});
test("3328 S2: the shipped v1, v2 and v3 pass validateSet and, together, validateIdStability", () => {
  const sets = SET.shippedSets();
  assert.deepStrictEqual(sets.map((s) => s.version).slice(0, 3), [1, 2, 3]);
  for (const s of sets) assert.deepStrictEqual(SET.validateSet(s).errors, [], `v${s.version}`);
  assert.deepStrictEqual(SET.validateIdStability(sets).errors, []);
});
caseEnd();

caseBegin("soft-normalized-on-load", "bin/lib/qcd-kpi/set.js");
const writeSet = (name, s) => { const f = path.join(TMP, name); F.writeJson(f, s); return f; };
test("3328 S2: loadSet moves a row's `soft` line and `activation.soft` to `warn`", () => {
  const old = F.row("A1", { soft: [{ kind: "abs", value: 3 }], activation: { soft: [{ kind: "issue-closed", issue: 1 }] } });
  delete old.warn;
  const r = SET.loadSet(writeSet("soft.json", F.set(2, [old]))).kpis[0];
  assert.deepStrictEqual([r.warn, r.soft, r.activation], [[{ kind: "abs", value: 3 }], undefined, { warn: [{ kind: "issue-closed", issue: 1 }] }]);
});
test("3328 S2: the v1 file itself still says `soft`; the loaded v1 says `warn`", () => {
  assert.ok(raw("v1.json").kpis.every((k) => Array.isArray(k.soft) && k.warn === undefined));
  assert.ok(SET.loadSet(F.V1).kpis.every((k) => Array.isArray(k.warn) && k.soft === undefined));
});
test("3328 S2: a row holding both `soft` and `warn` is an error naming both", () => {
  const both = F.row("A1", { soft: [{ kind: "abs", value: 3 }] });
  const msg = errorsOf(F.set(2, [both]));
  assert.ok(/soft/.test(msg) && /warn/.test(msg), `errors: ${msg}`);
  let viaFile;
  try { viaFile = errorsOf(SET.loadSet(writeSet("both.json", F.set(2, [both])))); } catch (e) { viaFile = String(e && e.message); }
  assert.ok(/soft/.test(viaFile) && /warn/.test(viaFile), `load+validate: ${viaFile}`);
});
test("3328 S2: an activation keyed `warn` is accepted; an unknown key is not", () => {
  assert.deepStrictEqual(SET.validateSet(F.set(2, [F.row("A1", { activation: { warn: [{ kind: "issue-closed", issue: 1 }] } })])).errors, []);
  assert.strictEqual(SET.validateSet(F.set(2, [F.row("A1", { activation: { amber: [{ kind: "issue-closed", issue: 1 }] } })])).ok, false);
});
test("3328 S2: judge answers {warn, hard}, never `soft`", () => {
  const j = J.judge(F.row("A1"), { value: 15 }, 10, new Date(NOW), { adoptedAt: "2026-12-01" });
  assert.deepStrictEqual([j.warn && j.warn.breached, j.soft], [true, undefined]);
});
caseEnd();

caseBegin("id-format-from-v3", "bin/lib/qcd-kpi/set.js");
test("3328 S2: ID_FORMAT_FROM_VERSION is 3", () => {
  assert.strictEqual(SET.ID_FORMAT_FROM_VERSION, 3);
});
for (const id of ["Q-XFD", "D-OIS", "C-A"]) {
  test(`3328 S2: v3 accepts the id ${id}`, () => assert.deepStrictEqual(SET.validateSet(F.set(3, [F.row(id)])).errors, []));
}
for (const id of ["A1", "Q1", "q-abc", "Q-AB1", "X-ABC", "Q_ABC", "Q-", "QQ-ABC", "Q-ab"]) {
  test(`3328 S2: v3 rejects the id ${id}, naming it, while the same row under a valid id passes`, () => {
    assert.deepStrictEqual(SET.validateSet(F.set(3, [F.row("Q-OK")])).errors, [], "control row");
    const msg = errorsOf(F.set(3, [F.row(id)]));
    assert.ok(msg.includes(id), `errors: ${msg}`);
  });
}
test("3328 S2: the format is not applied below v3, and is applied above it", () => {
  assert.deepStrictEqual(SET.validateSet(F.set(2, [F.row("A1")])).errors, []);
  assert.strictEqual(SET.validateSet(F.set(4, [F.row("A1")])).ok, false);
});
caseEnd();

caseBegin("env-name-collision", "bin/lib/qcd-kpi/set.js");
test("3328 S4: two ids that map to one .env name (A-B, A_B) are a set error naming the name", () => {
  assert.deepStrictEqual(SET.validateSet(F.set(2, [F.row("A-B")])).errors, [], "control: each id alone is valid");
  const msg = errorsOf(F.set(2, [F.row("A-B"), F.row("A_B")]));
  assert.ok(msg.includes("A_B"), `errors: ${msg}`);
});
test("3328 S4: counterpart — distinct names pass", () => {
  assert.deepStrictEqual(SET.validateSet(F.set(2, [F.row("A-B"), F.row("A-C")])).errors, []);
  assert.deepStrictEqual(SET.validateSet(F.set(3, [F.row("Q-AB"), F.row("Q-AC")])).errors, []);
});
caseEnd();

caseBegin("id-stability-canonical", "bin/lib/qcd-kpi/set.js");
test("3328 S2: an old id and its new id with one meaning are the same id across versions", () => {
  assert.deepStrictEqual(SET.validateIdStability([F.set(1, [same("Q1")]), F.set(3, [same("D-OIS")])]), { ok: true, errors: [] });
});
test("3328 S2: a renamed id whose meaning changed fails", () => {
  const out = SET.validateIdStability([F.set(1, [same("Q1")]), F.set(3, [same("D-OIS", { unit: "h" })])]);
  assert.strictEqual(out.ok, false);
  assert.ok(/D-OIS|Q1/.test(out.errors.join("\n")), JSON.stringify(out.errors));
});
test("3328 S2: an old and a new id that normalize to one id in one version are a duplicate", () => {
  const out = SET.validateIdStability([F.set(2, [same("Q1"), same("D-OIS")])]);
  assert.strictEqual(out.ok, false);
  assert.ok(out.errors.join("\n").includes("D-OIS"), JSON.stringify(out.errors));
});
test("3328 S2: an id outside the rename table is compared as it is", () => {
  assert.strictEqual(SET.validateIdStability([F.set(1, [same("A1")]), F.set(2, [same("A1", { unit: "h" })])]).ok, false);
});
caseEnd();

caseBegin("measure-old-id-history", "bin/lib/qcd-kpi/cli.js");
function cli(args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("QCD_")));
  Object.assign(env, { AGENTS_STATE_DIR: STATE, AGENTS_MAIN_ROOT: CFG, CLAUDE_TRANSCRIPT_BASE_DIR: path.join(TMP, "transcripts"), QCD_FX_VALUES: VALUES, QCD_KPI_SOURCE_TIMEOUT_MS: "1500" });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [F.CLI, ...args], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  return { status: r.status, stdout: String(r.stdout || ""), stderr: String(r.stderr || "") };
}
const fx = (id, over) => same(id, Object.assign({ source: "fx-value", formula: { kind: "count", key: id } }, over || {}));
function measure(set, values, now) {
  F.writeJson(VALUES, values);
  return cli(["measure", "--now", now || NOW, "--set", writeSet(`m-v${set.version}.json`, set), "--source-registry", REGISTRY]);
}
const rowsOf = (id) => F.readLines(LEDGER).filter((r) => r.kpi_id === id);
test("3328 S3: the first v3 measure restores the tracking baseline from the old-id row of the same hash", () => {
  const row = fx("Q-XFD", { baseline: { mode: "tracking" }, hard: [{ kind: "ratio", tolerance: 0 }] });
  const hash = SET.definitionHash(row);
  F.writeLines(LEDGER, [F.ledgerRow({ kpi_id: "Q2", definition_hash: hash, value: 10, baseline: 10, measured_at: plusDays(NOW, -1) })]);
  const r = measure(F.set(3, [row]), { "Q-XFD": { value: 12 } });
  assert.strictEqual(r.status, 0, r.stderr);
  const last = rowsOf("Q-XFD").pop();
  assert.deepStrictEqual([last && last.baseline, last && last.hard.breached], [10, true], JSON.stringify(last));
  assert.ok(last.warn && !Object.prototype.hasOwnProperty.call(last, "soft"), `written row: ${JSON.stringify(last)}`);
});
test("3328 S3: the cadence counts the old-id row — a weekly KPI measured yesterday under its old id is not due", () => {
  const row = fx("D-TTR", { cadence: "weekly" });
  F.writeLines(LEDGER, [F.ledgerRow({ kpi_id: "Q6", cadence: "weekly", definition_hash: SET.definitionHash(row), measured_at: plusDays(NOW, -1) })]);
  assert.strictEqual(measure(F.set(3, [row]), { "D-TTR": { value: 1 } }).status, 0);
  assert.strictEqual(rowsOf("D-TTR").length, 0, JSON.stringify(F.readLines(LEDGER)));
});
test("3328 S3: show --id takes an old id and prints the new id", () => {
  F.writeLines(LEDGER, [F.ledgerRow({ kpi_id: "Q4", value: 21 }), F.ledgerRow({ kpi_id: "A1", value: 3 })]);
  const out = cli(["show", "--id", "Q4"]);
  assert.strictEqual(out.status, 0, out.stderr);
  assert.match(out.stdout, /^Q-ORC v1 /m);
  assert.ok(!/^Q4 /m.test(out.stdout) && !/^A1 /m.test(out.stdout), out.stdout);
});
caseEnd();

caseBegin("measure-env-name-warnings", "bin/lib/qcd-kpi/cli.js");
test("3328 S4: measure warns on stderr about an old-form and an orphan QCD_* name, and still measures", () => {
  fs.writeFileSync(path.join(CFG, ".env"), "QCD_Q1_SOFT_RATIO=0.05\nQCD_ZZ_HARD_ABS=3\nQCD_D_OIS_WARN_ABS=99\n");
  const r = measure(F.set(3, [fx("D-OIS")]), { "D-OIS": { value: 15 } });
  assert.strictEqual(r.status, 0, r.stderr);
  const lines = r.stderr.split(/\r?\n/);
  const old = lines.find((l) => l.includes("QCD_Q1_SOFT_RATIO"));
  assert.ok(old && old.includes("QCD_D_OIS_WARN_RATIO"), `old-form line: ${r.stderr}`);
  assert.ok(lines.some((l) => l.includes("QCD_ZZ_HARD_ABS")), `orphan line: ${r.stderr}`);
  assert.ok(!r.stderr.includes("QCD_D_OIS_WARN_ABS"), `an owned name is not warned: ${r.stderr}`);
  const last = rowsOf("D-OIS").pop();
  assert.deepStrictEqual([last && last.status, last && last.warn.breached], ["measured", false], JSON.stringify(last));
});
test("3328 S4: counterpart — no QCD_* name in .env, no warning", () => {
  const r = measure(F.set(3, [fx("D-OIS")]), { "D-OIS": { value: 1 } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!/QCD_/.test(r.stderr), r.stderr);
});
caseEnd();
