"use strict";
// Shared by the write-constraints tests and the two driver tests (#2101). No case markers.
const assert = require("node:assert/strict");
const path = require("node:path");

const PRELOAD = path.join(__dirname, "break-ssot.js").replace(/\\/g, "/");
// What write-constraints.js reads; placement only decides whether the case markers apply.
const SSOTS = ["size-limits", "comment-block-scan", "load-env", "test-language-registry"];

// breakEnv(names, nodeOptions) -> the environment in which write-constraints.js cannot load these modules.
const breakEnv = (names, nodeOptions = "") => ({
  F2101_BREAK: names.join(","), NODE_OPTIONS: `${nodeOptions} --require "${PRELOAD}"`.trim(),
});
const values = (lines, key) => lines.filter((l) => l.startsWith(`${key}=`)).map((l) => l.slice(key.length + 1));

// assertConstraints(r): the launch r carries the constraints. assertNoConstraints(r): it says why it has none.
function assertConstraints(r) {
  assert.ok(values(r.lines, "CONSTRAINT").length > 0, `no CONSTRAINT= line\n${r.show}`);
  assert.deepEqual(values(r.lines, "CONSTRAINT_SKIPPED"), [], r.show);
}
function assertNoConstraints(r) {
  assert.deepEqual(values(r.lines, "CONSTRAINT"), [], r.show);
  assert.equal(values(r.lines, "CONSTRAINT_SKIPPED").length, 3, r.show);
}

module.exports = { SSOTS, breakEnv, values, assertConstraints, assertNoConstraints };
