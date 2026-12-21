"use strict";
// hooks/lib/stop-block-priority.js — which Stop blocker wins when several would block one turn (#2935).
// Claude Code runs every Stop hook of a turn and keeps any block, so the order is enforced by each
// lower-ranked hook yielding: while a presentation awaits its sentinel, the confirm guard's continue
// is the only block, and supervisor-guard, premature-stop (C4) and Jev (under C4) stay silent.

const STOP_BLOCK_PRIORITY = Object.freeze([
  "confirm-plan-guard",
  "supervisor-guard",
  "premature-stop-guard",
  "jev-stop-consult",
]);

// yieldsToPresentation(sid, cwd, text) -> true when a lower-ranked Stop blocker must stay silent this turn.
// Never throws: a failure answers false, so the blocker behaves as if no approval were waited for.
function yieldsToPresentation(sid, cwd, text) {
  try {
    return require("./presentation-pending").yieldsToPresentation(sid, cwd, text) === true;
  } catch (_) {
    return false;
  }
}

module.exports = { STOP_BLOCK_PRIORITY, yieldsToPresentation };
