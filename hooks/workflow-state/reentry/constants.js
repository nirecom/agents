"use strict";
// hooks/workflow-state/reentry/constants.js — the vocabulary of step reentry (#3143).

const REENTRY_CAUSES = Object.freeze(["reset", "stale-test-review", "audit-block"]);
// The reentry count at which a step is held until the user approves another round.
const REENTRY_LIMIT = 3;
// Origins whose complete -> pending is a new cycle, not a reentry (the backstop skips them).
// workflow-init-downstream-reset counts only when the cycle was just closed; otherwise the init reset
// carries its own step_reentry events (record-step-verdict.js).
const NON_REENTRY_ORIGINS = Object.freeze(["workflow-init-downstream-reset", "cycle-boundary", "session-inherit"]);
// Origins whose clear opens the reentry window. Narrower than NON_REENTRY_ORIGINS: a workflow_init
// re-completion is repeatable by one allowed echo, so it must never restart the count (#3143).
const WINDOW_ORIGINS = Object.freeze(["cycle-boundary", "session-inherit"]);
const RESET_GATE_APPROVER = "reset-gate";

module.exports = { REENTRY_CAUSES, REENTRY_LIMIT, NON_REENTRY_ORIGINS, WINDOW_ORIGINS, RESET_GATE_APPROVER };
