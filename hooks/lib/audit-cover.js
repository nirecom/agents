"use strict";
// #3170 S2 — the one cover predicate the Stop edge and the TR5 gate share: a sub-check is covered at
// a key when a terminal run settled it there, or when a run the user accepted judged it at that key.
// A null key is never covered (fail-closed). An acceptance never covers through a run that carries
// TR5: a stage acceptance of such a run must not settle the sub-checks the TR5 gate still has to judge.

const { isSubCheckSettled } = require("./audit-ledger");

function acceptedRunIds(audit) {
  const overrides = audit && Array.isArray(audit.block_overrides) ? audit.block_overrides : [];
  return new Set(overrides.filter((o) => o && typeof o.run_id === "string").map((o) => o.run_id));
}

function subCheckCovered(audit, id, key) {
  if (typeof key !== "string" || key === "") return false;
  if (isSubCheckSettled(audit, id, key)) return true;
  const accepted = acceptedRunIds(audit);
  if (accepted.size === 0) return false;
  const ledger = audit && Array.isArray(audit.ledger) ? audit.ledger : [];
  return ledger.some((e) => e && accepted.has(e.id)
    && !(Array.isArray(e.tr_ids) && e.tr_ids.includes("TR5"))
    && Array.isArray(e.sub_checks) && e.sub_checks.includes(id)
    && e.input_key && typeof e.input_key === "object" && e.input_key[id] === key);
}

module.exports = { subCheckCovered };
