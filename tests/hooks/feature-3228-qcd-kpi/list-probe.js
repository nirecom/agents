"use strict";
// Child driver of tests/hooks/feature-3228-qcd-kpi-list.js (#3228 p3-9). No case markers.
// Requires hooks/lib/qcd-kpi/kpi-list.js in a fresh process (run with --require sets-stub.js), records whether
// bin/lib/qcd-kpi/set.js was loaded before the first call, calls kpiListLine() twice and prints the result as JSON.
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SET_JS = path.join(ROOT, "bin", "lib", "qcd-kpi", "set.js");
const lib = require(path.join(ROOT, "hooks", "lib", "qcd-kpi", "kpi-list.js"));
const loadedBefore = Object.keys(require.cache).some((k) => path.resolve(k) === SET_JS);
let first;
let second;
let threw = null;
try {
  first = lib.kpiListLine();
  second = lib.kpiListLine();
} catch (e) {
  threw = String(e && e.message);
}
const enc = (v) => (v === undefined ? "__undefined__" : v);
process.stdout.write(JSON.stringify({ first: enc(first), second: enc(second), threw, loadedBefore }));
