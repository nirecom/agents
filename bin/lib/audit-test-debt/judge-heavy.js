"use strict";
// bin/lib/audit-test-debt/judge-heavy.js — the heavy verdicts of one test debt audit run (#2488).
// thj_judge (bin/lib/test-heavy-judge.sh, through heavy.sh) gives each file's tier over this test
// compute node's duration ledger: HARD is heavy (value = median seconds), a measured non-HARD tier
// clears it, and an unmeasured file ("?" or too few samples) keeps whatever the ledger said. A file
// that hit TIMEOUT in this run is heavy at once, without waiting for samples.
const { TEST_TIME } = require("../../../hooks/lib/size-limits");

const COLS = ["path", "tier", "basis", "samples", "median", "timeouts", "criteria"];

// parseHeavyJudge(text) -> [{path, tier, basis, samples, median, timeouts, criteria}].
function parseHeavyJudge(text) {
  return String(text || "").split(/\r?\n/).filter((l) => l !== "" && !l.startsWith("#")).map((l) => {
    const v = l.split("\t");
    return Object.fromEntries(COLS.map((c, i) => [c, v[i] === undefined ? "" : v[i]]));
  }).filter((r) => r.path !== "");
}

const measured = (r) => r.tier !== "?" && r.tier !== "" && Number(r.samples) >= TEST_TIME.minHardSamples;

// judgeHeavy({ledger, node, run, heavyRows, newRange, rangeFor?, prsFor?}) -> {entries}: this node's heavy set.
// rangeFor(path, row) may answer a per-path range (null = not judgeable yet); it defaults to newRange.
function judgeHeavy({ ledger, node, run, heavyRows, newRange, rangeFor = () => newRange, prsFor = () => "-" }) {
  const cur = new Map();
  for (const e of ledger) if (e.kind === "heavy" && e.node === node) cur.set(e.path, Object.assign({}, e));
  const put = (p, value, range) => {
    const old = cur.get(p);
    if (old) {
      cur.set(p, Object.assign(old, { value: String(value), state: "pinned" }));
      return;
    }
    if (range === null) return;
    const r = range || "baseline";
    cur.set(p, { kind: "heavy", node, path: p, case: "(file)", state: "pinned", range: r, prs: prsFor(r),
      group: "-", flaky: "0", value: String(value) });
  };
  const timedOut = new Set(run.timeout || []);
  for (const row of heavyRows || []) {
    if (timedOut.has(row.path)) continue;
    if (row.tier === "HARD") put(row.path, row.median, rangeFor(row.path, row));
    else if (measured(row)) cur.delete(row.path);
  }
  for (const p of timedOut) {
    const old = cur.get(p);
    put(p, old && old.value !== "-" ? old.value : "timeout", rangeFor(p, null) || newRange || "baseline");
  }
  return { entries: [...cur.values()] };
}

module.exports = { parseHeavyJudge, judgeHeavy };
