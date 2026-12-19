"use strict";
// Part k of a pm-duties slot (#3056 p3 S1-4): partsOf of the gate's timing, part k printed as this hook's
// additionalContext and marked in <sid>.control/pm-duties-delivered-<k>.json, so the drain skips its queued copy.
//   emit(input, k, gate) -> the hook output object, or null when k is past the last part.

const { partsOf } = require("../lib/pm-instructions/parts");
const marks = require("../lib/pm-instructions/delivered-marks");

function emit(input, k, gate) {
  const p = partsOf({ timing: gate.timing, now: new Date() });
  const part = p.parts[k - 1];
  if (!part) {
    if (gate.epoch) marks.write(input.session_id, k, { epoch: gate.epoch });
    return null;
  }
  marks.write(input.session_id, k, gate.epoch ? { digest: part.digest, epoch: gate.epoch } : { digest: part.digest });
  return { hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: part.text } };
}

module.exports = { emit };
