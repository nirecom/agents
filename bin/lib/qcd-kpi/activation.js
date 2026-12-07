"use strict";
// Evaluators of the conditions that turn a line's judgment from reference into real (activation).
// Evaluated at measurement time; a failed or unknown evaluation counts as unmet (the safe side).

const EVALUATORS = {
  "issue-closed": (cond, ctx) => {
    const out = JSON.parse(ctx.gh(["issue", "view", String(cond.issue), "--json", "state"]));
    const state = String(out && out.state).toUpperCase();
    return { met: state === "CLOSED", reason: `issue #${cond.issue} ${state.toLowerCase()}` };
  },
};

// evaluate(conds, {gh(args) -> stdout}) -> {met, reason}; met only when every condition holds.
function evaluate(conds, ctx) {
  const reasons = [];
  for (const c of conds || []) {
    const fn = EVALUATORS[c && c.kind];
    if (!fn) return { met: false, reason: `unknown activation condition kind: ${c && c.kind}` };
    let r;
    try {
      r = fn(c, ctx);
    } catch (e) {
      return { met: false, reason: `${c.kind} evaluation failed: ${String((e && e.message) || e).split("\n")[0]}` };
    }
    if (!r.met) return { met: false, reason: r.reason };
    reasons.push(r.reason);
  }
  return { met: true, reason: reasons.join("; ") || null };
}

module.exports = { EVALUATORS, evaluate };
