"use strict";
// Test-only preload (node --require, through NODE_OPTIONS) for the bin/find-peer child of find-peer-cases.js: pins the
// stage policy of hooks/lib/peer-address/policy.js to the JSON in PEER_ADDRESS_POLICY_FIXTURE, so a case fixes stage
// (0) and the probe on or off without depending on the values the source ships. The real module's other exports stay.
// No source file is changed: only this process's require cache is.
const path = require("node:path");

const raw = process.env.PEER_ADDRESS_POLICY_FIXTURE;
if (raw) {
  const file = path.join(__dirname, "..", "..", "..", "hooks", "lib", "peer-address", "policy.js");
  const pinned = JSON.parse(raw);
  let real = {};
  try { real = require(file); } catch (_) { real = {}; }
  const exports = Object.assign({}, real, pinned);
  if (require.cache[file]) require.cache[file].exports = exports;
  else {
    const Module = require("node:module");
    const m = new Module(file, null);
    Object.assign(m, { filename: file, loaded: true, exports, paths: Module._nodeModulePaths(path.dirname(file)) });
    require.cache[file] = m;
  }
}
