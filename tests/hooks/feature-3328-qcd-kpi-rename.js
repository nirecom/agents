"use strict";
// Tests: hooks/lib/qcd-kpi/rename.js, hooks/lib/qcd-kpi/ledger.js
// Tags: TL1, scope:issue-specific, qcd-kpi, issue-3328, rename, ledger, rotation, stale
// #3328 S1 (detail plan): the rename table old id -> identifier id is the one SSOT; every QCD-KPI ledger read
// (readRows across .3 -> live, and latestById / series on caller-given rows) normalizes old ids and the old `soft`
// line to `warn`, without rewriting the ledger file.
// Assumed API (rename.js): RENAMES {oldId: newId}; canonicalId(id) -> new id (an id not in the table comes back as given);
// normalizeRow(row) -> a new object (kpi_id canonical, `soft` moved to `warn` unless `warn` is already there); the input is untouched.
// TL3 gap: none — pure functions and file I/O in a temp AGENTS_STATE_DIR.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../bin/feature-3228-qcd-kpi/fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-rename-"));
process.env.AGENTS_STATE_DIR = TMP;
const LOGS = path.join(TMP, "logs");
const FILE = F.ledgerPathIn(LOGS);
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
beforeEach(() => fs.rmSync(LOGS, { recursive: true, force: true }));

const R = F.load("hooks/lib/qcd-kpi/rename.js");
const L = F.load("hooks/lib/qcd-kpi/ledger.js");
const pick = (latest, id) => (latest instanceof Map ? latest.get(id) : latest[id]);
const TABLE = {
  Q1: "D-OIS", Q2: "Q-XFD", Q3: "Q-CFR", Q4: "Q-ORC", Q5: "Q-ROP", Q6: "D-TTR",
  Q7: "C-UWT", D1: "D-CLT", C1: "C-RTT", C2: "C-RTR", C3: "C-TCR",
};
const broke = (terms) => ({ breached: true, terms, reference: false });
// oldRow(over) -> a ledger line as written before #3328: old id and a `soft` line, no `warn`.
function oldRow(over = {}) {
  const r = F.ledgerRow(Object.assign({ kpi_id: "Q1" }, over));
  if (!("soft" in over)) r.soft = r.warn || { breached: false, terms: [], reference: false };
  delete r.warn;
  return r;
}

caseBegin("rename-table", "hooks/lib/qcd-kpi/rename.js");
test("3328 S1: RENAMES holds exactly the 11 old -> new pairs", () => {
  assert.deepStrictEqual(Object.assign({}, R.RENAMES), TABLE);
});
test("3328 S1: canonicalId maps every old id to its new id", () => {
  assert.deepStrictEqual(Object.keys(TABLE).map((k) => R.canonicalId(k)), Object.values(TABLE));
});
test("3328 S1: canonicalId returns a new id and an unknown id as given", () => {
  assert.deepStrictEqual([R.canonicalId("D-OIS"), R.canonicalId("Z9"), R.canonicalId("Q-ORC")], ["D-OIS", "Z9", "Q-ORC"]);
});
caseEnd();

caseBegin("normalize-row", "hooks/lib/qcd-kpi/rename.js");
test("3328 S1: an old row gets the new id and its `soft` line moves to `warn`", () => {
  const n = R.normalizeRow(oldRow({ kpi_id: "Q4", soft: broke(["ratio"]) }));
  assert.deepStrictEqual([n.kpi_id, n.warn, "soft" in n], ["Q-ORC", broke(["ratio"]), false]);
});
test("3328 S1: normalizeRow is idempotent", () => {
  const once = R.normalizeRow(oldRow({ kpi_id: "C2", soft: broke(["abs"]) }));
  assert.deepStrictEqual(R.normalizeRow(once), once);
});
test("3328 S1: a row that already has `warn` keeps it and stays as it was", () => {
  const row = F.ledgerRow({ kpi_id: "D-OIS", warn: broke(["ratio"]) });
  delete row.soft;
  assert.deepStrictEqual(R.normalizeRow(row), row);
});
test("3328 S1: with both `soft` and `warn`, `warn` wins", () => {
  const row = Object.assign(F.ledgerRow({ kpi_id: "Q1", warn: broke(["abs"]) }), { soft: broke(["ratio"]) });
  assert.deepStrictEqual(R.normalizeRow(row).warn, broke(["abs"]));
});
test("3328 S1: normalizeRow returns a new object and leaves the input untouched", () => {
  const row = oldRow({ kpi_id: "Q6", soft: broke(["abs"]) });
  const copy = JSON.parse(JSON.stringify(row));
  const n = R.normalizeRow(row);
  assert.notStrictEqual(n, row);
  assert.deepStrictEqual(row, copy);
});
test("3328 S1: a row with an id not in the table keeps that id", () => {
  assert.strictEqual(R.normalizeRow(oldRow({ kpi_id: "Z9" })).kpi_id, "Z9");
});
caseEnd();

caseBegin("ledger-read-normalizes", "hooks/lib/qcd-kpi/ledger.js");
test("3328 S1: readRows normalizes rows in every generation, .3 through live", () => {
  F.writeLines(`${FILE}.3`, [oldRow({ kpi_id: "Q1", value: 3, measured_at: "2026-11-01T03:00:00Z" })]);
  F.writeLines(`${FILE}.2`, [oldRow({ kpi_id: "Q2", value: 2, measured_at: "2026-11-10T03:00:00Z" })]);
  F.writeLines(`${FILE}.1`, [oldRow({ kpi_id: "D1", value: 1, measured_at: "2026-11-20T03:00:00Z" })]);
  F.writeLines(FILE, [oldRow({ kpi_id: "C3", value: 0, measured_at: "2026-12-01T03:00:00Z" })]);
  const rows = L.readRows().rows;
  assert.deepStrictEqual(rows.map((r) => r.kpi_id), ["D-OIS", "Q-XFD", "D-CLT", "C-TCR"]);
  assert.ok(rows.every((r) => r.warn && !("soft" in r)), JSON.stringify(rows));
});
test("3328 S1: reading never rewrites the ledger file", () => {
  F.writeLines(FILE, [oldRow({ kpi_id: "Q4" })]);
  const before = fs.readFileSync(FILE, "utf8");
  L.readRows();
  L.latestById();
  L.series("Q-ORC");
  assert.strictEqual(fs.readFileSync(FILE, "utf8"), before);
});
test("3328 S1: latestById merges an old-id row and a new-id row under the new id", () => {
  F.writeLines(FILE, [
    oldRow({ kpi_id: "Q1", value: 10, measured_at: "2026-12-01T03:00:00Z" }),
    F.ledgerRow({ kpi_id: "D-OIS", kpi_set_version: 3, value: 11, measured_at: "2026-12-02T03:00:00Z" }),
  ]);
  const latest = L.latestById();
  assert.deepStrictEqual([pick(latest, "D-OIS").value, pick(latest, "Q1")], [11, undefined]);
});
test("3328 S1: series by a new id carries the old-id rows, oldest first", () => {
  F.writeLines(FILE, [
    oldRow({ kpi_id: "C1", value: 1, measured_at: "2026-12-01T03:00:00Z" }),
    F.ledgerRow({ kpi_id: "C-RTT", kpi_set_version: 3, value: 2, measured_at: "2026-12-02T03:00:00Z" }),
  ]);
  assert.deepStrictEqual(L.series("C-RTT").map((r) => [r.kpi_id, r.value]), [["C-RTT", 1], ["C-RTT", 2]]);
});
test("3328 S1: series by an old id resolves to the new id", () => {
  F.writeLines(FILE, [oldRow({ kpi_id: "Q1", value: 7 }), F.ledgerRow({ kpi_id: "D-OIS", value: 8, measured_at: "2026-12-05T03:00:00Z" })]);
  assert.deepStrictEqual(L.series("Q1").map((r) => r.value), [7, 8]);
});
caseEnd();

caseBegin("caller-rows-normalize", "hooks/lib/qcd-kpi/ledger.js");
test("3328 S1: latestById(rows) normalizes rows the caller hands in", () => {
  const rows = [oldRow({ kpi_id: "Q4", value: 2, soft: broke(["abs"]), measured_at: "2026-12-01T03:00:00Z" })];
  const got = pick(L.latestById(rows), "Q-ORC");
  assert.deepStrictEqual([got && got.kpi_id, got && got.warn], ["Q-ORC", broke(["abs"])]);
});
test("3328 S1: series(id, rows) normalizes rows the caller hands in", () => {
  const rows = [oldRow({ kpi_id: "Q6", value: 1, measured_at: "2026-12-01T03:00:00Z" }), F.ledgerRow({ kpi_id: "D-TTR", value: 2, measured_at: "2026-12-02T03:00:00Z" })];
  assert.deepStrictEqual(L.series("D-TTR", rows).map((r) => r.value), [1, 2]);
});
test("3328 S1: latestById(rows) leaves the caller's rows untouched", () => {
  const rows = [oldRow({ kpi_id: "Q4" })];
  const copy = JSON.parse(JSON.stringify(rows));
  L.latestById(rows);
  assert.deepStrictEqual(rows, copy);
});
caseEnd();

caseBegin("old-id-not-stale", "hooks/lib/qcd-kpi/ledger.js");
// Through the real block: an old-id row older than a fresh new-id row must not surface as `Q1(stale)`.
const NOW = "2026-12-05T03:00:00.000Z";
const PROBE = path.join(__dirname, "feature-3228-qcd-kpi", "render-probe.js");
const CFG = path.join(TMP, "cfg");
fs.mkdirSync(CFG, { recursive: true });
fs.writeFileSync(path.join(CFG, ".env"), "MAX_SESSIONS_PER_HOST=7\n");
let n = 0;
function block(rows) {
  const dir = path.join(TMP, `probe-state-${++n}`);
  F.writeLines(F.ledgerPathIn(path.join(dir, "logs")), rows);
  // A fresh spike result with no spikes, so the S11 `spike(stale)` mark never reads as a stale KPI here.
  fs.writeFileSync(path.join(dir, "logs", "qcd-kpi-spike.json"), JSON.stringify({ computed_at: NOW, day: NOW.slice(0, 10), spikes: [], data_short: 0 }));
  const home = path.join(TMP, "home");
  const e = Object.assign({}, process.env, { AGENTS_STATE_DIR: dir, AGENTS_MAIN_ROOT: CFG, CONV_LANG: "english", CLAUDE_CONFIG_DIR: path.join(TMP, "no-sessions", ".claude"), HOME: home, USERPROFILE: home });
  delete e.CLAUDE_CODE_SESSION_ID;
  delete e.MAX_SESSIONS_PER_HOST;
  const r = cp.spawnSync(process.execPath, [PROBE, NOW], { cwd: TMP, env: e, encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(`probe exit=${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout).out;
}
test("3328 S1: an old-id row followed by a fresh new-id row is not reported stale", () => {
  const out = block([
    oldRow({ kpi_id: "Q1", cadence: "daily", measured_at: "2026-11-15T03:00:00.000Z" }),
    F.ledgerRow({ kpi_id: "D-OIS", cadence: "daily", measured_at: "2026-12-05T02:00:00.000Z" }),
  ]);
  assert.ok(!/\(stale\)/.test(String(out)), String(out));
});
test("3328 S1: a broken old-id `soft` row is shown under the new id as WARN", () => {
  const out = block([oldRow({ kpi_id: "Q1", value: 690, baseline: 680, measured_at: "2026-12-05T02:00:00.000Z", soft: broke(["ratio"]) })]);
  assert.match(String(out), /^D-OIS WARN value=690 /m);
  assert.ok(!/^Q1 /m.test(String(out)), String(out));
});
caseEnd();
