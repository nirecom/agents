"use strict";
// next-step's output writer (split out of verdict.js, #2527 4-4): the 4-line contract plus
// the optional SKIP_HINT, WAIT, gate and note lines, then exit 0. The lines come from the
// shared directive layer; NEXT_HINT leads with the ACTION meaning sentence (#3275).

const { formatContract, withMeaning } = require("../directive-output");

// #2527: the DELIVERY_PATH_MISMATCH advisory line, set once the profile is known.
let noteLine = "";

function setNoteLine(line) {
  noteLine = line || "";
}

// #485 SKIP_HINT and #2527 WAIT=<kind> (read by the C4 stop guard) are added only when set.
function emit(action, skill, hint, reason, skipHint, gateLine, wait) {
  let out = formatContract({
    action, skill, hint: withMeaning(action, hint), reason, skipHint, wait, extraLines: [gateLine, noteLine],
  });
  // #2461: JEV_ADVICE / JEV_ADVICE_REASON (wait-on-invoke) only on invoke; ACTION itself never changes.
  if (action === "invoke") {
    try { out += require("./wait-on-invoke").adviceLines(); } catch (_e) { /* fail-open: no advice */ }
  }
  process.stdout.write(out);
  process.exit(0);
}

module.exports = { emit, setNoteLine };
