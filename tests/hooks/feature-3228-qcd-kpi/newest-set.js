"use strict";
// Helper of the #3228 p3-9 tests. No case markers.
// The newest shipped QCD-KPI set, found without bin/lib/qcd-kpi/set.js so the tests keep their own expectation:
// the highest N (numeric) among sets/v<N>.json, and the list line it must produce.
const fs = require("node:fs");
const path = require("node:path");

const SETS = path.resolve(__dirname, "..", "..", "..", "bin", "lib", "qcd-kpi", "sets");
const lineOf = (version, ids) => `KPIs (v${version}): ${ids.join(" ")} — read with \`bin/qcd-kpi show\``;
const VERSION = Math.max(...fs.readdirSync(SETS).map((f) => /^v(\d+)\.json$/.exec(f)).filter(Boolean).map((m) => Number(m[1])));
const SET = JSON.parse(fs.readFileSync(path.join(SETS, `v${VERSION}.json`), "utf8"));
const IDS = SET.kpis.map((k) => k.id);

module.exports = { SETS, VERSION, SET, IDS, LINE: lineOf(VERSION, IDS), lineOf };
