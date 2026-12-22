"use strict";
// World of tests/bin/feature-3328-qcd-kpi-daily.js (#3328 S8/S9). No case markers. Reuses the #3228 sources world
// (temp roots, AGENTS_STATE_DIR, the gh stub) and adds: local-day helpers, a git stub for the test-debt ledger
// history and the repo root commit, fake daily series for backfill, and readers of the store and spike files.
// East of UTC on every host, so a UTC-day implementation fails the 00:30 cases of ./day-boundary-cases.js.
process.env.TZ = "Asia/Tokyo";

const fs = require("node:fs");
const path = require("node:path");
const W = require("../feature-3228-qcd-kpi/sources-world");
const { gitStub, tsv } = require("./fake-cli");

const STORE = path.join(W.ROOTS.logDir, "qcd-kpi-daily.jsonl");
const SPIKE = path.join(W.ROOTS.logDir, "qcd-kpi-spike.json");
const pad = (n) => String(n).padStart(2, "0");
// localDay(date) -> "YYYY-MM-DD" of the local calendar; at(day, hour) -> the ISO time of that local hour.
const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function at(day, hour = 12) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, hour).toISOString();
}
function addDays(day, n) {
  const [y, m, d] = day.split("-").map(Number);
  return localDay(new Date(y, m - 1, d + n, 12));
}
// days(from, to) -> every local day from..to inclusive.
function days(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
// The run's now is local noon of 2026-12-22, so the last settled day is 2026-12-21.
const TODAY = "2026-12-22";
const YESTERDAY = "2026-12-21";
const NOW = new Date(at(TODAY));
const REPO_START = "2026-11-20";

// git(o) -> the git stub of ./fake-cli.js (what each call answers is documented there); the root commit defaults
// to 09:00 of REPO_START.
const git = (o = {}) => gitStub(Object.assign({ rootAt: at(REPO_START, 9) }, o));

// series(kpi, sub, o) -> a fake daily series for backfill. o.value(day) -> number | null (null = missing);
// o.fails(from, to) -> true makes fetch reject; o.restorableFrom defaults to the repo start. .calls keeps [from, to].
function series(kpi, sub, o = {}) {
  const s = {
    kpi, sub, good: o.good || "down",
    restorableFrom: () => o.restorableFrom || REPO_START,
    fetch: async ({ from, to }) => {
      s.calls.push([from, to]);
      if (o.fails && o.fails(from, to)) throw new Error(`fixture fetch failure ${kpi}.${sub} ${from}..${to}`);
      return days(from, to).map((day) => ({ day, value: o.value ? o.value(day) : 1 }));
    },
  };
  s.calls = [];
  return s;
}
// fetched(s) -> the sorted set of days any fetch of s asked for.
const fetched = (s) => [...new Set(s.calls.flatMap(([f, t]) => days(f, t)))].sort();

const storeLines = () => (fs.existsSync(STORE) ? fs.readFileSync(STORE, "utf8").split("\n").filter(Boolean) : []);
const storeRows = () => storeLines().map((l) => JSON.parse(l));
// rowsOf(kpi, sub) -> the store's last row per day of one series, keyed by day.
function rowsOf(kpi, sub) {
  const m = new Map();
  for (const r of storeRows()) if (r.kpi === kpi && r.sub === sub) m.set(r.day, r);
  return m;
}
const readSpike = () => JSON.parse(fs.readFileSync(SPIKE, "utf8"));

function reset() {
  W.reset();
}

module.exports = { W, STORE, SPIKE, localDay, at, addDays, days, TODAY, YESTERDAY, NOW, REPO_START, tsv, git, series, fetched, storeLines, storeRows, rowsOf, readSpike, reset };
