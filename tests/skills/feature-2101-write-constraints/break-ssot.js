"use strict";
// Preload of the write-constraints tests (#2101). No case markers. Makes the modules named in F2101_BREAK (base
// names without .js, comma separated) throw when write-constraints.js requires them; any other require is as it was.
const Module = require("node:module");
const path = require("node:path");

const broken = (process.env.F2101_BREAK || "").split(",").filter(Boolean);
const load = Module._load;
Module._load = function patched(request, parent, ...rest) {
  const from = parent && parent.filename ? path.basename(parent.filename) : "";
  if (from === "write-constraints.js" && broken.includes(path.basename(request, ".js"))) {
    throw new Error(`fixture failure of ${path.basename(request, ".js")}`);
  }
  return load.call(this, request, parent, ...rest);
};
