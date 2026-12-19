"use strict";
// preload.js — loaded with NODE_OPTIONS=--require into the RESET_FROM gate spawned by fault.js (#3193 D7),
// in the Module._load swap style of ../feature-2631-confirm-size/throw-preload.js. Suffixes use "/".
// F3170_FAULT_LOAD=<suffix>: a require resolving to a file ending with it throws (a module that fails to load).
// F3170_FAULT_EXPORT=<suffix>#<name>: that module loads, but its export <name> throws F3170_FAULT_MESSAGE.

const Module = require("module");

const loadTarget = process.env.F3170_FAULT_LOAD || "";
const [exportTarget, exportName] = String(process.env.F3170_FAULT_EXPORT || "").split("#");
const message = process.env.F3170_FAULT_MESSAGE || "fault-preload: export refused (fixture)";
const slash = (p) => String(p || "").replace(/\\/g, "/");

if (loadTarget || (exportTarget && exportName)) {
  const load = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    let resolved = "";
    try { resolved = slash(Module._resolveFilename(request, parent, isMain)); } catch (_) { resolved = ""; }
    if (loadTarget && resolved.endsWith(loadTarget)) {
      throw new Error(`fault-preload: require of ${resolved} refused (fixture)`);
    }
    const real = load.apply(this, arguments);
    if (exportTarget && exportName && resolved.endsWith(exportTarget) && real && typeof real[exportName] === "function") {
      return Object.assign({}, real, { [exportName]: () => { throw new Error(message); } });
    }
    return real;
  };
}
