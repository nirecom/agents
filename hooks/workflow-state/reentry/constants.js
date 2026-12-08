"use strict";
// hooks/workflow-state/reentry/constants.js — the vocabulary of step reentry (#3143).

const REENTRY_CAUSES = Object.freeze(["reset", "stale-test-review", "audit-block"]);
// The reentry count at which a step is held until the user approves another round.
const REENTRY_LIMIT = 3;
// Origins whose complete -> pending is a new cycle, not a reentry (the backstop skips them).
// workflow-init-downstream-reset counts only when the cycle was just closed; otherwise the init reset
// carries its own step_reentry events (record-step-verdict.js).
const NON_REENTRY_ORIGINS = Object.freeze(["workflow-init-downstream-reset", "cycle-boundary", "session-inherit"]);
// Origins whose clear of a step moves its review cycle (reviewCycleOf). They never restart the reentry
// count, which runs over the whole stream (#3249); they only keep the cycle value from going down.
const REVIEW_CYCLE_ORIGINS = Object.freeze(["cycle-boundary", "session-inherit"]);
const RESET_GATE_APPROVER = "reset-gate";
// Over-limit approvals (accept, reentry_approval, reset gate) a held step may take, summed (#3249).
const OVER_LIMIT_PER_STEP = 1;

module.exports = {
  REENTRY_CAUSES, REENTRY_LIMIT, NON_REENTRY_ORIGINS, REVIEW_CYCLE_ORIGINS, RESET_GATE_APPROVER, OVER_LIMIT_PER_STEP,
};
