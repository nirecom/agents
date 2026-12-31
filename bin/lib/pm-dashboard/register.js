"use strict";
// Registers the PM dashboard for verbatim display (#2944): the Stop guard then asks for it until the user has seen it.

const path = require("node:path");
const { updateRegistry, withEntry } = require(path.join(__dirname, "..", "..", "..", "hooks", "lib", "verbatim-display", "registry"));

const KIND = "pm-dashboard";

// registerDashboard(sid, body) -> the DISPLAY= line. A redraw replaces the body the user has not seen. Never throws.
function registerDashboard(sid, body) {
  try {
    updateRegistry(sid, KIND, (reg) => ({ draft: reg.draft, entries: withEntry(reg.entries, KIND, body) }));
    return "DISPLAY=registered";
  } catch (e) {
    const reason = String((e && e.message) || "").replace(/\s+/g, " ").trim();
    return `DISPLAY=not-registered REASON=${reason || "write-failed"}`;
  }
}

module.exports = { registerDashboard };
