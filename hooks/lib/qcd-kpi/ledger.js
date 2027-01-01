"use strict";
// QCD-KPI ledger (#3228 S3): one JSONL row per KPI measurement under resolveLogDir(), rotated by
// jsonl-rotating-log (.1 newest .. .3 oldest). Written by bin/qcd-kpi measure, read by the same CLI and
// by the hook-side QCD-KPI block. Rows are keyed by kpi_id alone, whatever the set version. Every read goes through
// ./rename.js normalizeRow (#3328), so an old id or `soft` line comes back under its new id and as `warn`.
// Since #3383 a row carries `schedule_slot` (the planned time it answers, UTC ISO) and `attempt` (1 or 2); how a row
// without them is read: hooks/lib/cron-jobs/schedule.js.

const fs = require("fs");
const path = require("path");
const { DEFAULT_MAX_ROTATED, resolveLogDir, appendJsonlRotating } = require("../jsonl-rotating-log");
const { canonicalId, normalizeRow } = require("./rename");

const LEDGER_FILE = "qcd-kpi-ledger.jsonl";

function ledgerPath() {
  return path.join(resolveLogDir(), LEDGER_FILE);
}

// filesOldestFirst() -> [.3, .2, .1, live] paths.
function filesOldestFirst() {
  const live = ledgerPath();
  const out = [];
  for (let i = DEFAULT_MAX_ROTATED; i >= 1; i--) out.push(`${live}.${i}`);
  out.push(live);
  return out;
}

function ledgerExists() {
  return filesOldestFirst().some((p) => fs.existsSync(p));
}

// appendRow(row) -> {ok, error}; throws on a row without a string kpi_id so it never reaches the file.
function appendRow(row) {
  if (!row || typeof row !== "object" || typeof row.kpi_id !== "string" || !row.kpi_id) {
    throw new TypeError("qcd-kpi ledger: a row needs a kpi_id");
  }
  return appendJsonlRotating(ledgerPath(), row);
}

// readRows() -> {rows, corrupt}: every parsable object row, oldest first; blank lines are skipped,
// unparsable or non-object lines are counted. A missing file is empty; any other read error throws.
function readRows() {
  const rows = [];
  let corrupt = 0;
  for (const p of filesOldestFirst()) {
    let text;
    try {
      text = fs.readFileSync(p, "utf8");
    } catch (e) {
      if (e && e.code === "ENOENT") continue;
      throw e;
    }
    for (const line of text.split(/\r?\n/)) {
      if (line.trim() === "") continue;
      let v;
      try { v = JSON.parse(line); } catch { v = null; }
      if (v && typeof v === "object" && !Array.isArray(v) && typeof v.kpi_id === "string") rows.push(normalizeRow(v));
      else corrupt += 1;
    }
  }
  return { rows, corrupt };
}

// latestById(rows?) -> {kpi_id: row}: the last row of each id wins, unmeasured rows included.
function latestById(rows) {
  const out = {};
  for (const r of rows ? rows.map(normalizeRow) : readRows().rows) out[r.kpi_id] = r;
  return out;
}

// series(id, rows?) -> that id's rows oldest first, each copy carrying hash_changed; an old id resolves to its new id.
function series(id, rows) {
  let prev = null;
  const want = canonicalId(id);
  return (rows ? rows.map(normalizeRow) : readRows().rows).filter((r) => r.kpi_id === want).map((r, i) => {
    const out = Object.assign({}, r, { hash_changed: i > 0 && r.definition_hash !== prev });
    prev = r.definition_hash;
    return out;
  });
}

module.exports = { LEDGER_FILE, ledgerPath, ledgerExists, appendRow, readRows, latestById, series };
