"use strict";
// Tests: hooks/lib/qcd-kpi/ledger.js, hooks/lib/qcd-kpi/cadence.js
// Tags: TL1, scope:issue-specific, qcd-kpi, issue-3228, ledger, rotation, cadence, stale
// #3228 S3 (detail plan): the QCD-KPI ledger under resolveLogDir() — append, read across .3 -> .1 -> live,
// corrupt lines counted and skipped, latest row per id whatever the set version, hash changes marked.
// Assumed API (ledger.js): ledgerPath(); appendRow(row) (refuses a null kpi_id); readRows() -> {rows, corrupt};
// latestById() -> {id: row} (a Map is accepted too); series(id) -> rows oldest first, each with hash_changed.
// cadence.js: isDue(cadence, lastMeasuredAt|null, now); isStale(cadence, lastMeasuredAt|null, now).
// TL3 gap: none — file I/O in a temp AGENTS_STATE_DIR.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../bin/feature-3228-qcd-kpi/fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-ledger-"));
process.env.AGENTS_STATE_DIR = TMP;
const LOGS = path.join(TMP, "logs");
const FILE = F.ledgerPathIn(LOGS);
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
beforeEach(() => fs.rmSync(LOGS, { recursive: true, force: true }));

const L = F.load("hooks/lib/qcd-kpi/ledger.js");
const C = F.load("hooks/lib/qcd-kpi/cadence.js");
const pick = (latest, id) => (latest instanceof Map ? latest.get(id) : latest[id]);
const at = (iso) => new Date(iso);

caseBegin("ledger-path-and-append", "hooks/lib/qcd-kpi/ledger.js");
test("3228 S3: ledgerPath is resolveLogDir()/qcd-kpi-ledger.jsonl", () => {
  assert.strictEqual(path.resolve(L.ledgerPath()), path.resolve(FILE));
});
test("3228 S3: appendRow writes one JSON line per call", () => {
  L.appendRow(F.ledgerRow({ kpi_id: "D-OIS" }));
  L.appendRow(F.ledgerRow({ kpi_id: "Q-XFD" }));
  assert.deepStrictEqual(F.readLines(FILE).map((r) => r.kpi_id), ["D-OIS", "Q-XFD"]);
});
test("3228 S3: a row without kpi_id is never written", () => {
  L.appendRow(F.ledgerRow({ kpi_id: "D-OIS" }));
  try { L.appendRow(F.ledgerRow({ kpi_id: null })); } catch (_) { /* refusing by throw is fine */ }
  assert.deepStrictEqual(F.readLines(FILE).map((r) => r.kpi_id), ["D-OIS"]);
});
caseEnd();

caseBegin("read-across-rotation", "hooks/lib/qcd-kpi/ledger.js");
test("3228 S3: readRows reads .3, .2, .1, then the live file, oldest first", () => {
  F.writeLines(`${FILE}.3`, [F.ledgerRow({ value: 3, measured_at: "2026-11-01T03:00:00Z" })]);
  F.writeLines(`${FILE}.2`, [F.ledgerRow({ value: 2, measured_at: "2026-11-10T03:00:00Z" })]);
  F.writeLines(`${FILE}.1`, [F.ledgerRow({ value: 1, measured_at: "2026-11-20T03:00:00Z" })]);
  F.writeLines(FILE, [F.ledgerRow({ value: 0, measured_at: "2026-12-01T03:00:00Z" })]);
  assert.deepStrictEqual(L.readRows().rows.map((r) => r.value), [3, 2, 1, 0]);
});
test("3228 S3: the latest row may sit in a rotated file when the live file has no row for that id", () => {
  F.writeLines(`${FILE}.1`, [F.ledgerRow({ kpi_id: "D-TTR", value: 30, measured_at: "2026-11-20T03:00:00Z" })]);
  F.writeLines(FILE, [F.ledgerRow({ kpi_id: "D-OIS", value: 1, measured_at: "2026-12-01T03:00:00Z" })]);
  assert.strictEqual(pick(L.latestById(), "D-TTR").value, 30);
});
test("3228 S3: corrupt lines are counted and skipped", () => {
  F.writeLines(FILE, [F.ledgerRow({ value: 1 }), "{not json", "", F.ledgerRow({ value: 2 }), "[1,2"]);
  const out = L.readRows();
  assert.deepStrictEqual([out.rows.map((r) => r.value), out.corrupt], [[1, 2], 2]);
});
test("3228 S3: no ledger file -> no rows, no throw", () => {
  const out = L.readRows();
  assert.deepStrictEqual([out.rows, out.corrupt], [[], 0]);
});
caseEnd();

caseBegin("latest-by-id-across-versions", "hooks/lib/qcd-kpi/ledger.js");
test("3228 S3: latestById keys by id only — a v2 row replaces the v1 row of the same id", () => {
  F.writeLines(FILE, [
    F.ledgerRow({ kpi_id: "D-OIS", kpi_set_version: 1, value: 10, measured_at: "2026-12-01T03:00:00Z" }),
    F.ledgerRow({ kpi_id: "Q-XFD", kpi_set_version: 1, value: 20, measured_at: "2026-12-01T03:00:00Z" }),
    F.ledgerRow({ kpi_id: "D-OIS", kpi_set_version: 2, value: 11, measured_at: "2026-12-02T03:00:00Z" }),
  ]);
  const latest = L.latestById();
  assert.deepStrictEqual([pick(latest, "D-OIS").value, pick(latest, "D-OIS").kpi_set_version, pick(latest, "Q-XFD").value], [11, 2, 20]);
});
test("3228 S3: an unmeasured row is the latest row when it is the newest", () => {
  F.writeLines(FILE, [
    F.ledgerRow({ kpi_id: "Q-ORC", value: 2, measured_at: "2026-12-01T03:00:00Z" }),
    F.ledgerRow({ kpi_id: "Q-ORC", status: "unmeasured", value: null, reason: "timeout", measured_at: "2026-12-02T03:00:00Z" }),
  ]);
  assert.strictEqual(pick(L.latestById(), "Q-ORC").status, "unmeasured");
});
caseEnd();

caseBegin("series-marks-hash-changes", "hooks/lib/qcd-kpi/ledger.js");
test("3228 S3: series(id) returns only that id, oldest first, marking where definition_hash changed", () => {
  F.writeLines(FILE, [
    F.ledgerRow({ kpi_id: "C-RTT", definition_hash: "h-a", value: 1, measured_at: "2026-12-01T03:00:00Z" }),
    F.ledgerRow({ kpi_id: "D-OIS", definition_hash: "h-q", value: 9, measured_at: "2026-12-01T03:00:00Z" }),
    F.ledgerRow({ kpi_id: "C-RTT", definition_hash: "h-a", value: 2, measured_at: "2026-12-02T03:00:00Z" }),
    F.ledgerRow({ kpi_id: "C-RTT", definition_hash: "h-b", kpi_set_version: 2, value: 3, measured_at: "2026-12-03T03:00:00Z" }),
  ]);
  const s = L.series("C-RTT");
  assert.deepStrictEqual(s.map((r) => [r.value, !!r.hash_changed]), [[1, false], [2, false], [3, true]]);
});
caseEnd();

caseBegin("cadence-due-and-stale", "hooks/lib/qcd-kpi/cadence.js");
const NOW = "2026-12-10T03:00:00Z";
const ago = (ms) => new Date(Date.parse(NOW) - ms).toISOString();
const H = 3600 * 1000;
test("3228 S3: no earlier measurement -> due for both cadences", () => {
  assert.deepStrictEqual([C.isDue("daily", null, at(NOW)), C.isDue("weekly", null, at(NOW))], [true, true]);
});
test("3228 S3: weekly is skipped under 6 days 12 hours and due from then on", () => {
  assert.deepStrictEqual([C.isDue("weekly", ago(156 * H - 60000), at(NOW)), C.isDue("weekly", ago(156 * H), at(NOW))], [false, true]);
});
test("3228 S3: daily is skipped minutes after a run and due a day later", () => {
  assert.deepStrictEqual([C.isDue("daily", ago(60000), at(NOW)), C.isDue("daily", ago(24 * H), at(NOW))], [false, true]);
});
test("3228 S3: stale only when far past the cadence", () => {
  assert.deepStrictEqual([C.isStale("daily", ago(H), at(NOW)), C.isStale("daily", ago(10 * 24 * H), at(NOW))], [false, true]);
  assert.deepStrictEqual([C.isStale("weekly", ago(3 * 24 * H), at(NOW)), C.isStale("weekly", ago(30 * 24 * H), at(NOW))], [false, true]);
});
test("3228 S3: cadence.js is pure — the same answer twice and no ledger file touched", () => {
  const a = C.isStale("daily", ago(10 * 24 * H), at(NOW));
  assert.deepStrictEqual([a, C.isStale("daily", ago(10 * 24 * H), at(NOW)), fs.existsSync(LOGS)], [true, true, false]);
});
caseEnd();
