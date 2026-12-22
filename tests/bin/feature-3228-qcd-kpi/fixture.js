"use strict";
// Shared fixture of the #3228 QCD-KPI tests (tests/bin/feature-3228-qcd-kpi-*.js and
// tests/hooks/feature-3228-*.js). Not a test on its own; no case markers.
// row() / set() build a schema-valid QCD-KPI set row and set (detail plan S1); ledgerRow() builds one
// QCD-KPI ledger line (S3). Since #3328 S2 the first line is `warn` (was `soft`); a case that needs a pre-#3328
// row passes `soft` itself and deletes `warn`. Modules are loaded through load(): a module that does not exist yet becomes a
// stand-in whose every property throws the load error, so a case fails with that reason.

const fs = require("node:fs");
const path = require("node:path");
const P = require("../../lib/pm-state-fixture");

const ROOT = P.ROOT;
const load = P.load;
const PM_ID_RE = /^pm-[0-9a-z]+$/;
const LEDGER = "qcd-kpi-ledger.jsonl";
const V1 = path.join(ROOT, "bin", "lib", "qcd-kpi", "sets", "v1.json");
const CLI = path.join(ROOT, "bin", "qcd-kpi");

// row(id, over) -> one schema-valid set row; over replaces top-level fields.
function row(id, over = {}) {
  return Object.assign({
    id,
    title: `${id} fixture KPI`,
    unit: "count",
    subject: `${id}-subject`,
    window: { days: 7 },
    formula: { kind: "count" },
    method: "deterministic",
    cadence: "daily",
    source: "fixture-source",
    owner_pm: "pm-fixture0001",
    priority: 1,
    good: "down",
    baseline: { mode: "fixed", value: 10 },
    warn: [{ kind: "abs", value: 12 }],
    hard: [{ kind: "abs", value: 20 }],
  }, over);
}

// set(version, rows, adopted_at) -> one set document.
const set = (version, rows, adoptedAt) => ({ version, adopted_at: adoptedAt || "2026-12-01", kpis: rows });

// ledgerRow(over) -> one measured QCD-KPI ledger line with no breach.
function ledgerRow(over = {}) {
  return Object.assign({
    kpi_id: "X1",
    kpi_set_version: 1,
    definition_hash: "h-x1-a",
    method: "deterministic",
    status: "measured",
    reason: null,
    value: 5,
    components: {},
    unit: "count",
    measured_at: "2026-12-04T03:00:00.000Z",
    baseline: 10,
    warn: { breached: false, terms: [], reference: false },
    hard: { breached: false, terms: [], reference: false },
    owner_pm: "pm-fixture0001",
    priority: 1,
    cadence: "daily",
  }, over);
}

const ledgerPathIn = (logDir) => path.join(logDir, LEDGER);
function writeLines(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + (rows.length ? "\n" : ""));
}
function readLines(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim() !== "").map((l) => JSON.parse(l));
}
const writeJson = (file, obj) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(obj, null, 2)); };

module.exports = { ROOT, load, PM_ID_RE, LEDGER, V1, CLI, row, set, ledgerRow, ledgerPathIn, writeLines, readLines, writeJson };
