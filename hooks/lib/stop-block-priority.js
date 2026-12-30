"use strict";
// hooks/lib/stop-block-priority.js — which Stop blocker wins when several would block one turn (#2935).
// Claude Code runs every Stop hook of a turn and keeps any block, so the order is enforced by each
// lower-ranked hook yielding: while an approval is awaited, the confirm guard's continue
// is the only block, and the hooks below it stay silent. supervisor-guard outranks verbatim-display-guard
// through hooks/stop-ranked-blockers.js, which starts them one after the other.

const STOP_BLOCK_PRIORITY = Object.freeze([
  "confirm-plan-guard",
  "supervisor-guard",
  "verbatim-display-guard",
  "premature-stop-guard",
  "jev-stop-consult",
]);

// yieldsToPresentation(sid, cwd) -> true when a lower-ranked Stop blocker must stay silent this turn.
// Never throws: a failure answers false, so the blocker behaves as if no approval were waited for.
function yieldsToPresentation(sid, cwd) {
  try {
    return require("./presentation-pending").yieldsToPresentation(sid, cwd) === true;
  } catch (_) {
    return false;
  }
}

// yieldsToVerbatimDisplay(sid, input) -> true while the display guard has a body to show or a procedure to
// resume (#3382); the hooks ranked below it stay silent. Same predicate as that guard, never throws.
function yieldsToVerbatimDisplay(sid, input) {
  try {
    const { unshown, resume } = require("./verbatim-display/owed").owedOf(sid, input || {});
    return unshown.length + resume.length > 0;
  } catch (_) {
    return false;
  }
}

module.exports = { STOP_BLOCK_PRIORITY, yieldsToPresentation, yieldsToVerbatimDisplay };
