"use strict";
// Reads the decide shadow's divergence logs (divergence-*.tsv) of a directory, v1 and v2 alike, into runs:
// { epoch, format, direction, compared: [{ rel, result, rowId|null }], noComparison: [{ rel, reason }], summary }.
// v2 is told apart only by its trailing columns (RUN: format=v2 direction=..., COMPARED: the 10th column, rowId).
const fs = require("node:fs");
const path = require("node:path");
const { decodePath } = require("../run-tests-baseline-decide-shadow/escape");

const LOG_RE = /^divergence-.*\.tsv$/;

function tagged(cols, key) {
  const c = cols.find((x) => x.startsWith(`${key}=`));
  return c ? c.slice(key.length + 1) : null;
}

// parseLog(text) -> the runs of one file (a file normally holds one RUN; lines before any RUN are dropped).
function parseLog(text) {
  const runs = [];
  let cur = null;
  for (const line of String(text).split(/\r?\n/)) {
    const cols = line.split("\t");
    if (cols[0] === "RUN") {
      cur = { epoch: Number(cols[1]), format: tagged(cols, "format") || "v1", direction: tagged(cols, "direction"),
        compared: [], noComparison: [], summary: false };
      runs.push(cur);
    } else if (!cur) {
      continue;
    } else if (cols[0] === "COMPARED") {
      cur.compared.push({ rel: decodePath(cols[1]), result: cols[6] || "", rowId: cols.length >= 10 && cols[9] ? cols[9] : null });
    } else if (cols[0] === "NO_COMPARISON") {
      cur.noComparison.push({ rel: decodePath(cols[1]), reason: cols[2] || "" });
    } else if (cols[0] === "SUMMARY") {
      cur.summary = true;
    }
  }
  return runs;
}

// readRuns(dir, days, nowSec) -> the runs whose RUN epoch is within the last <days> days.
function readRuns(dir, days, nowSec) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => LOG_RE.test(n)).sort(); } catch { return []; }
  const since = nowSec - days * 86400;
  const out = [];
  for (const n of names) {
    let text = "";
    try { text = fs.readFileSync(path.join(dir, n), "utf8"); } catch { continue; }
    for (const r of parseLog(text)) if (Number.isFinite(r.epoch) && r.epoch >= since) out.push(r);
  }
  return out;
}

module.exports = { parseLog, readRuns };
