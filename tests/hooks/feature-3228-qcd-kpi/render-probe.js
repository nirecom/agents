"use strict";
// Child driver of tests/hooks/feature-3228-qcd-kpi-inject*.js (#3228 S8, p3). No case markers.
// Calls renderQcdKpiBlock(new Date(argv[2]), opts) once in a fresh process, so CONV_LANG / QCD_MAX_SESSIONS /
// AGENTS_STATE_DIR come from this child's env, and prints {out} as JSON. argv[3], when given, is the opts as JSON
// ({level, maxBytes, keepHard}); without it the call passes no opts, as before.
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const lib = require(path.join(ROOT, "hooks", "lib", "qcd-kpi", "inject.js"));
const out = process.argv[3] === undefined ? lib.renderQcdKpiBlock(new Date(process.argv[2])) : lib.renderQcdKpiBlock(new Date(process.argv[2]), JSON.parse(process.argv[3]));
process.stdout.write(JSON.stringify({ out: out === undefined ? "__undefined__" : out }));
