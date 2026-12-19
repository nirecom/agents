"use strict";
// Preload (node -r) of tests/hooks/feature-3056-pm-level-slots.js: records every file module the process loads and
// writes the list, one absolute path per line, to SLOT_REQUIRE_LOG when the process exits. No case markers.
const fs = require("node:fs");
const Module = require("node:module");

const seen = new Set();
const orig = Module._load;
Module._load = function load(request, parent, isMain) {
  try { const f = Module._resolveFilename(request, parent, isMain); if (typeof f === "string" && /[\\/]/.test(f)) seen.add(f); } catch (_) { /* the real load reports it */ }
  return orig.apply(this, arguments);
};
process.on("exit", () => {
  try { fs.writeFileSync(process.env.SLOT_REQUIRE_LOG, [...seen].join("\n")); } catch (_) { /* the test reports a missing log */ }
});
