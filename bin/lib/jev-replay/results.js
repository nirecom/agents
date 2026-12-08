"use strict";
// bin/lib/jev-replay/results.js — the replay output JSONL (#2985 D5): one line per run, appended
// as soon as the run has its result, so an interrupted replay resumes where it stopped. A line
// counts as done only when it carries the result (isDoneRow); any other line is run again.

const fs = require("fs");
const path = require("path");

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isP = (v) => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1);

// A run is done when `p` is an object of at least one key whose values are numbers in [0, 1]
// or null, and, on a rubric line, `llm` is null (not asked) or an object with a string status.
// A complexity line (#2720 D4) has no variant or p: it is done when it carries its final s2.
function isDoneRow(o) {
  if (isObj(o) && o.mode === "complexity") return typeof o.input_sha256 === "string" && Number.isSafeInteger(o.run) && typeof o.s2 === "boolean";
  if (!isObj(o) || typeof o.input_sha256 !== "string" || typeof o.variant !== "string" || !Number.isSafeInteger(o.run)) return false;
  if (!isObj(o.p) || Object.keys(o.p).length === 0 || !Object.values(o.p).every(isP)) return false;
  if (o.mode === "rubric" && !(o.llm === null || (isObj(o.llm) && typeof o.llm.status === "string"))) return false;
  return true;
}

function runKey({ input_sha256: sha, variant, run }) {
  return JSON.stringify([sha, variant, run]);
}

// Every done row of the output file, in file order; a missing file has none.
function readRows(out) {
  let text;
  try { text = fs.readFileSync(out, "utf8"); } catch (_e) { return []; }
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch (_e) { continue; }
    if (isDoneRow(o)) rows.push(o);
  }
  return rows;
}

function readDone(out) {
  return new Set(readRows(out).map(runKey));
}

// Runs 1..n of each item that the output does not hold yet, in item order then run order.
function pendingRuns(out, items, n) {
  const done = readDone(out);
  const pending = [];
  for (const it of items) {
    for (let run = 1; run <= n; run++) {
      const r = { input_sha256: it.input_sha256, variant: it.variant, run };
      if (!done.has(runKey(r))) pending.push(r);
    }
  }
  return pending;
}

function appendRow(out, row) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.appendFileSync(out, JSON.stringify(row) + "\n");
}

module.exports = { isDoneRow, runKey, readRows, readDone, pendingRuns, appendRow };
