"use strict";
// hooks/workflow-state/reentry/constants.js — the vocabulary of step reentry (#3143).

const REENTRY_CAUSES = Object.freeze(["reset", "stale-test-review", "audit-block"]);
// The reentry count at which a step is held until the user approves another round.
const REENTRY_LIMIT = 3;
// Origins whose complete -> pending is a new cycle, not a reentry; their clear also opens the window.
const NON_REENTRY_ORIGINS = Object.freeze(["workflow-init-downstream-reset", "cycle-boundary", "session-inherit"]);
const RESET_GATE_APPROVER = "reset-gate";

module.exports = { REENTRY_CAUSES, REENTRY_LIMIT, NON_REENTRY_ORIGINS, RESET_GATE_APPROVER };
