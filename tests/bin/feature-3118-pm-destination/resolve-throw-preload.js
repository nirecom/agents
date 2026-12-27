"use strict";
// Preload of one CLI case: every entry of bin/lib/pm-destination.js the CLI judges through throws.
const path = require("node:path");
const lib = require(path.resolve(__dirname, "..", "..", "..", "bin", "lib", "pm-destination.js"));
const boom = () => { throw new Error("fixture internal failure"); };
lib.resolve = boom;
lib.resolveAuditRun = boom;
