"use strict";
// Daily series store of QCD-KPI (#3328 S9): <logDir>/qcd-kpi-daily.jsonl, one row
// {kpi, sub, day, value, status: measured|missing|unrestorable, tz, computed_at} per line. Append only; the last row
// of a (kpi, sub, day) key wins. It never rotates (the trend reads it from its oldest day); compaction rewrites it
// with one row per key once it holds over 2 lines per key.

const fs = require("fs");
const path = require("path");
const { dailyPath } = require("../../../../hooks/lib/qcd-kpi/spike");

const storePath = () => dailyPath();
const keyOf = (r) => `${r.kpi}\u0000${r.sub || ""}\u0000${r.day}`;

// writeAtomic(file, text) -> writes text through a sibling temp file and a rename, so a reader never sees half.
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function append(rows) {
  if (!rows.length) return;
  const file = storePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
}

// readAll() -> {lines, rows (last per key, in first-seen key order), corrupt}.
function readAll() {
  let text;
  try {
    text = fs.readFileSync(storePath(), "utf8");
  } catch (e) {
    if (e && e.code === "ENOENT") return { lines: 0, rows: [], corrupt: 0 };
    throw e;
  }
  const last = new Map();
  let lines = 0;
  let corrupt = 0;
  for (const l of text.split("\n")) {
    if (!l.trim()) continue;
    lines += 1;
    let v;
    try { v = JSON.parse(l); } catch (_e) { corrupt += 1; continue; }
    if (!v || typeof v.kpi !== "string" || typeof v.day !== "string") { corrupt += 1; continue; }
    last.set(keyOf(v), v);
  }
  return { lines, rows: [...last.values()], corrupt };
}

function read() {
  const { rows, corrupt } = readAll();
  return { rows, corrupt };
}

// compactIfNeeded() -> true when the store held over 2 lines per key and was rewritten with one per key.
function compactIfNeeded() {
  const { lines, rows } = readAll();
  if (!rows.length || lines <= 2 * rows.length) return false;
  writeAtomic(storePath(), rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
  return true;
}

module.exports = { storePath, keyOf, writeAtomic, append, read, compactIfNeeded };
