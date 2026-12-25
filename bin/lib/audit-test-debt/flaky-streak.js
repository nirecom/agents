"use strict";
// bin/lib/audit-test-debt/flaky-streak.js — flaky-streak.tsv, the host-local count of consecutive nights on
// which a flaky row's path passed in the audit's first run (#2488): rows path<TAB>count<TAB>YYYY-MM-DD. The
// date is the audit's local start day; one day adds at most one. A lost record only delays a removal.
const fs = require("node:fs");

const REQUIRED_NIGHTS = 7;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// localDate(ms) -> the host's calendar day of ms, YYYY-MM-DD.
function localDate(ms) {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

// readStreaks(file) -> Map(path -> {count, date}); no file or a malformed row reads as no record.
function readStreaks(file) {
  const m = new Map();
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return m; }
  for (const line of text.split(/\r?\n/)) {
    const [p, count, date] = line.split("\t");
    if (p && /^\d+$/.test(count || "") && DATE_RE.test(date || "")) m.set(p, { count: Number(count), date });
  }
  return m;
}

// writeStreaks(file, map) — replaces the whole record, through a temp file and a rename.
function writeStreaks(file, map) {
  const rows = [...map].map(([p, v]) => `${p}\t${v.count}\t${v.date}`).sort();
  const tmp = `${file}.new.${process.pid}`;
  fs.writeFileSync(tmp, rows.length ? rows.join("\n") + "\n" : "");
  fs.renameSync(tmp, file);
}

// nightStreaks({streaks, paths, run, date}) -> {due, advanced, resetOnly}. paths: main's flaky rows of this
// node; run: parseRunOutput's record. due: the paths whose flaky row goes. advanced: the record after a
// publish (paths only); resetOnly: the record when nothing was published, so a lost FAIL still breaks a streak.
function nightStreaks({ streaks, paths, run, date }) {
  const failed = new Set(run.fail.map((f) => f.path).concat(run.xfail.map((x) => x.path), run.timeout));
  const passed = new Set(run.pass);
  const due = new Set();
  const advanced = new Map();
  const resetOnly = new Map(streaks);
  for (const p of new Set(paths)) {
    const old = streaks.get(p);
    if (failed.has(p)) {
      advanced.set(p, { count: 0, date });
      resetOnly.set(p, { count: 0, date });
    } else if (passed.has(p)) {
      const now = old && old.date === date ? old : { count: (old ? old.count : 0) + 1, date };
      advanced.set(p, now);
      if (now.count >= REQUIRED_NIGHTS) due.add(p);
    } else if (old) {
      advanced.set(p, old);
    }
  }
  return { due, advanced, resetOnly };
}

module.exports = { REQUIRED_NIGHTS, localDate, readStreaks, writeStreaks, nightStreaks };
