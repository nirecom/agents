"use strict";
// bin/lib/audit-test-debt/batch.js — how the test debt audit cuts the suite into batches (#2488): the path
// list of `tests/run-all.sh --print-plan --all` (narrowed by targets.js), ordered so the paths not yet observed in
// the full generation run first,
// cut into BATCH_FILES paths per batch; a batch starts only while the time left before RUN_DEADLINE_MS
// covers the longest batch so far, so the paths cut off rotate to the front of the next run.

const BATCH_FILES = 200;
const HOUR_MS = 60 * 60 * 1000;
const RUN_DEADLINE_MS = 20 * HOUR_MS;
// The longest-batch estimate before any batch has finished.
const FIRST_BATCH_ESTIMATE_MS = 2 * HOUR_MS;
const PLAN_FIELDS = 5;

// parsePlan(text) -> [path] in plan order, each path once. A plan row is exactly
// plan<TAB>idx<TAB>lane<TAB>path<TAB>tier; a malformed one throws, as dropping it would leave its path
// out of every batch.
function parsePlan(text) {
  const out = [];
  const seen = new Set();
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.startsWith("plan\t")) continue;
    const f = line.split("\t");
    if (f.length !== PLAN_FIELDS || f[3] === "") throw new Error(`audit-test-debt: malformed plan row: ${line}`);
    if (seen.has(f[3])) continue;
    seen.add(f[3]);
    out.push(f[3]);
  }
  return out;
}

// orderPaths(paths, observed, genStartEpoch) — the paths not observed in the full generation (no row, or an epoch
// before genStartEpoch) first, then the rest; each group oldest observation epoch first (never observed is the
// oldest), ties in the given order.
function orderPaths(paths, observed, genStartEpoch) {
  const epochOf = (p) => (observed.has(p) ? observed.get(p).epoch : -Infinity);
  const inGen = (p) => epochOf(p) >= genStartEpoch;
  const byEpoch = (list) => list.map((p, i) => ({ p, i, e: epochOf(p) }))
    .sort((a, b) => (a.e === b.e ? a.i - b.i : a.e < b.e ? -1 : 1)).map((x) => x.p);
  return byEpoch(paths.filter((p) => !inGen(p))).concat(byEpoch(paths.filter(inGen)));
}

// splitBatches(paths, n) — consecutive slices of n paths; every path once, in order.
function splitBatches(paths, n = BATCH_FILES) {
  const out = [];
  for (let i = 0; i < paths.length; i += n) out.push(paths.slice(i, i + n));
  return out;
}

// mayStartBatch(elapsedMs, longestMs) — true while the time left before RUN_DEADLINE_MS is at least the
// longest batch so far (FIRST_BATCH_ESTIMATE_MS before any batch finished).
function mayStartBatch(elapsedMs, longestMs) {
  const need = typeof longestMs === "number" && longestMs > 0 ? longestMs : FIRST_BATCH_ESTIMATE_MS;
  return RUN_DEADLINE_MS - elapsedMs >= need;
}

module.exports = { parsePlan, orderPaths, splitBatches, mayStartBatch, BATCH_FILES, RUN_DEADLINE_MS,
  FIRST_BATCH_ESTIMATE_MS };
