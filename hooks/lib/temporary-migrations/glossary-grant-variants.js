"use strict";
// --- BEGIN temporary: check grant without variants -> check grant with variants migration added 2026-11-28 ---
// deletion-condition: no workflow state holds a glossary_check grant without `variants` (granted before the #3169 merge)
// A check grant written before #3169 has no approved variant set. It is restored from the handler
// event that added the grant: that event's value holds the record (findings included) it granted.
// With no such event, the previous record's findings stand in (empty when hit-less: the grant lapses).

const HANDLER_ORIGIN = "workflow-mark-glossary-accept"; // glossary-accept-handler.js ORIGIN
const RECORD_KEY = "glossary_check";

const asArray = (v) => (Array.isArray(v) ? v : []);
const grantsNorm = (value, norm) => !!value && asArray(value.grants)
  .some((g) => g && g.norm === norm && g.fingerprint === value.fingerprint);
const variantsIn = (findings, norm) => [...new Set(asArray(findings)
  .filter((f) => f && f.norm === norm).map((f) => f.variant))];

// restoredVariants(events, step, norm, prevFindings) -> the variant set of a legacy grant of norm.
function restoredVariants(events, step, norm, prevFindings) {
  const records = asArray(events).filter((e) => e && e.kind === "step_annotation" && e.step === step && e.key === RECORD_KEY);
  for (let i = records.length - 1; i >= 0; i--) {
    const e = records[i];
    if (e.origin !== HANDLER_ORIGIN || !grantsNorm(e.value, norm)) continue;
    if (i > 0 && grantsNorm(records[i - 1].value, norm)) continue;
    return variantsIn(e.value.findings, norm);
  }
  return variantsIn(prevFindings, norm);
}

// withRestoredVariants(prev, step, events) -> prev with a variant set on every check grant lacking one.
function withRestoredVariants(prev, step, events) {
  if (!prev || !asArray(prev.grants).some((g) => g && !Array.isArray(g.variants))) return prev;
  const grants = prev.grants.map((g) => (g && !Array.isArray(g.variants)
    ? Object.assign({}, g, { variants: restoredVariants(events, step, g.norm, prev.findings) })
    : g));
  return Object.assign({}, prev, { grants });
}

module.exports = { restoredVariants, withRestoredVariants };
// --- END temporary: check grant without variants -> check grant with variants migration ---
