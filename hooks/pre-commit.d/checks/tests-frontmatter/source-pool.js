"use strict";
// The commit's move-source pool (#3207), shared by the language-match, case-marker and frontmatter
// gates: one per snapshot, built from its rows (D rows carry their HEAD blob) and empty while merging.
//   sourcePoolOf({ context, snapshot, files }) -> the pool of hooks/lib/test-gates/move-source-pool.js

const { createPool } = require("../../../lib/test-gates/move-source-pool");
const { MERGE_STATE } = require("../../../lib/merge-state");
const { parentsOf } = require("./parents");

const CACHE = new WeakMap();

function sourcePoolOf({ context, snapshot, files }) {
  const hit = CACHE.get(snapshot);
  if (hit) return hit;
  const pool = createPool({
    root: String(context.repoTop).replace(/\\/g, "/"),
    rows: snapshot.rows(),
    headOf: (p) => snapshot.headContent(p),
    afterOf: (p) => snapshot.content(p),
    merging: parentsOf({ context, snapshot, files }).state === MERGE_STATE.MERGING,
  });
  CACHE.set(snapshot, pool);
  return pool;
}

module.exports = { sourcePoolOf };
