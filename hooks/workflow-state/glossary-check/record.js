"use strict";
// hooks/workflow-state/glossary-check/record.js — the glossary-check record (#2529): the
// step annotations `glossary_check` (per glossary step) and `glossary_provenance` (review_docs), the
// completion predicate evaluateGlossaryCheck, and the completion-boundary guard over one batch.
// Every input comes from scope.js (invariant I-FP); this module never reads an input itself.

const { GLOSSARY_STEPS, RA_STEPS, RS_STEPS, loadStepInputs, fingerprintOf } = require("./scope");
const { INTENT_UNAPPROVED_CODE, reapprovalText } = require("./intent-approval");
const { rescanVerdict, termsText } = require("./rescan");

const RECORD_KEY = "glossary_check";
const PROVENANCE_KEY = "glossary_provenance";
const PROVENANCE_STEP = "review_docs";
// Set only by events.js (an inheritance copy, or a batch carrying a `reset` anchor); since
// #2709 neither is a SANCTIONED_SOURCES token, so a caller's own opts.sanctioned never reaches here.
const SKIP_TOKENS = Object.freeze(["reset-sentinel", "session-inherit"]);
const RESIDUAL_ACCEPT_TOKEN = "review-residual-accept";
const COMPONENTS = Object.freeze(["artifact", "glossary", "intent_rows", "rules"]);

const asArray = (v) => (Array.isArray(v) ? v : []);

// recoveryFor(sid, step, code, detail): the one recovery text per refusal code, shown by the
// completion refusal, the next-step hint, the effective view and the commit gate alike. No single
// quotes, in the text or in any part it embeds (termsText, reapprovalText): next-step wraps
// NEXT_HINT in them.
function recoveryFor(sid, step, code, detail) {
  const run = `check-glossary-drift --session ${sid || "<sid>"} --step ${step} --record`;
  const d = detail || {};
  if (code === INTENT_UNAPPROVED_CODE) {
    return `the Glossary section of intent.md is not the version approved with CONFIRM_INTENT (${d.cause || "unknown"}); ` +
      `${reapprovalText(sid, run)}, and complete the step again.`;
  }
  if (code === "glossary-findings-unresolved") {
    const terms = termsText(asArray(d.findings).map((f) => String(f && f.term)));
    return `fix each open DRIFT finding (${terms}) in the ${step} artifact and run: ${run}. ` +
      `When the spelling is right because the term itself changes, ${reapprovalText(sid, run)}. ` +
      "When the finding is a false detection, reword the text. Then complete the step again.";
  }
  if (code === "glossary-check-stale") {
    const changed = asArray(d.changed).join(", ");
    const terms = asArray(d.terms).length > 0 ? `; terms: ${termsText(d.terms)}` : "";
    return `the ${step} glossary_check record is older than its inputs (changed: ${changed}${terms}). run: ${run}; then complete the step again.`;
  }
  const generic = `run: ${run}, then resolve each DRIFT finding, and complete the step again.`;
  if (code === "glossary-fingerprint-unavailable") {
    return `the glossary check inputs cannot be read (${d.error || "unknown"}${d.cause ? ": " + d.cause : ""}); ` +
      "fix that cause first, then " + generic;
  }
  return generic;
}

class GlossaryCheckIncompleteError extends Error {
  constructor(step, code, recovery) {
    super(`workflow step "${step}" cannot be completed: ${code}. ${recovery || ""}`.trim());
    this.name = "GlossaryCheckIncompleteError";
    this.step = step;
    this.code = code;
    this.recovery = recovery || "";
  }
}

function annotation(step, key, value, origin) {
  return { kind: "step_annotation", step, key, value, provenance: "observed", origin };
}

// termFieldsFor(findings, termFields) -> { norm: sha | null } for every found norm.
function termFieldsFor(findings, termFields) {
  const tf = termFields || {};
  const out = Object.create(null); // a norm such as "__proto__" stays an own key
  for (const x of findings) {
    if (x && typeof x.norm === "string") out[x.norm] = Object.prototype.hasOwnProperty.call(tf, x.norm) ? tf[x.norm] : null;
  }
  return out;
}

// checkRecordEvents(_current, step, fpResult, findings, origin) -> [step_annotation event]. The
// previous value (_current) is replaced whole: nothing in it can settle a finding.
function checkRecordEvents(_current, step, fpResult, findings, origin) {
  const next = asArray(findings).map((f) => ({
    source: "deterministic", class: "spelling", term: f.term, norm: f.norm, variant: f.variant, where: f.where,
  }));
  const value = {
    v: 1, step, fingerprint: fpResult.fingerprint, inputs: fpResult.inputs, findings: next,
    term_fields: termFieldsFor(next, fpResult.termFields),
  };
  return [annotation(step, RECORD_KEY, value, origin || "check-glossary-drift")];
}

// provenanceRecordEvents(_current, fpResult, sessionSource, unmatched, origin) -> [event].
// unmatched: every operation the intent does not cover ({ term, norm, operation, category, reason,
// definition, fields_changed }); all of them are blocked. The previous value is replaced whole.
function provenanceRecordEvents(_current, fpResult, sessionSource, unmatched, origin) {
  const all = asArray(unmatched);
  const value = {
    v: 1, fingerprint: fpResult.fingerprint, inputs: fpResult.inputs, session_source: sessionSource,
    blocked: all, unmatched: all,
  };
  return [annotation(PROVENANCE_STEP, PROVENANCE_KEY, value, origin || "check-glossary-provenance")];
}

function recordOf(projection, step) {
  const entry = projection && projection.steps && projection.steps[step];
  return (entry && entry[RECORD_KEY]) || null;
}

function changedComponents(recorded, current) {
  const r = recorded || {};
  return COMPONENTS.filter((c) => r[c] !== current[c]);
}

// evaluateGlossaryCheck(sid, step, projection, opts) -> { ok: true } | { ok: false, code, detail }.
// opts.mode: "boundary" (default) | "commit"; opts.repoDir / opts.ruleModules go to scope.js.
function evaluateGlossaryCheck(sid, step, projection, opts) {
  const o = opts || {};
  if (!GLOSSARY_STEPS.includes(step)) return { ok: true };
  const fail = (code, detail) => ({ ok: false, code, detail: Object.assign({ recovery: recoveryFor(sid, step, code, detail) }, detail) });
  const scopeOpts = { repoDir: o.repoDir, ruleModules: o.ruleModules };
  let loaded = null;
  if (o.mode === "commit" && RS_STEPS.includes(step)) {
    loaded = loadStepInputs(sid, step, scopeOpts);
    // A step with nothing staged has nothing to judge, whatever the state of the intent approval.
    const readable = loaded.ok || loaded.error === INTENT_UNAPPROVED_CODE;
    if (readable && loaded.artifact && loaded.artifact.empty) return { ok: true };
  }
  const rec = recordOf(projection, step);
  if (!rec || typeof rec.fingerprint !== "string" || rec.fingerprint === "") return fail("glossary-check-missing", {});
  const inputs = loaded || loadStepInputs(sid, step, scopeOpts);
  const now = fingerprintOf(inputs);
  if (now.error === INTENT_UNAPPROVED_CODE) return fail(INTENT_UNAPPROVED_CODE, { cause: now.detail || null });
  if (!now.ok) return fail("glossary-fingerprint-unavailable", { error: now.error, cause: now.detail || null });
  if (now.fingerprint !== rec.fingerprint) {
    const changed = changedComponents(rec.inputs, now.inputs);
    const re = rescanVerdict(rec, changed, inputs, now.termFields);
    if (re.error) return fail("glossary-fingerprint-unavailable", { error: "rescan-failed", cause: re.error });
    if (!re.current) {
      return fail("glossary-check-stale", Object.assign({ changed }, re.terms ? { terms: re.terms } : {}));
    }
  }
  const open = asArray(rec.findings);
  return open.length > 0 ? fail("glossary-findings-unresolved", { findings: open }) : { ok: true };
}

const statusOf = (proj, step) => {
  const entry = proj && proj.steps && proj.steps[step];
  return (entry && entry.status) || "pending";
};

// glossaryRefusalOfComplete(sid, step, projection, opts) -> the evaluateGlossaryCheck refusal code
// (stale / findings-unresolved / intent-glossary-unapproved / fingerprint-unavailable) of a plan step (R-A) recorded complete
// with a glossary_check record, else null. A complete with no record, or a record without a
// fingerprint (recorded before #2529), is legacy and left complete. R-S steps: the commit gate.
function glossaryRefusalOfComplete(sid, step, projection, opts) {
  const err = glossaryRefusalErrorOfComplete(sid, step, projection, opts);
  return err ? err.code : null;
}

// glossaryRefusalErrorOfComplete(...) -> the same refusal as a GlossaryCheckIncompleteError
// (code + recovery text), for a writer that must word it; null when the complete stands.
function glossaryRefusalErrorOfComplete(sid, step, projection, opts) {
  const o = opts || {};
  if (!RA_STEPS.includes(step) || statusOf(projection, step) !== "complete") return null;
  const rec = recordOf(projection, step);
  if (!rec || typeof rec.fingerprint !== "string" || rec.fingerprint === "") return null;
  const v = evaluateGlossaryCheck(sid, step, projection, { mode: "boundary", repoDir: o.repoDir, ruleModules: o.ruleModules });
  return v.ok ? null : new GlossaryCheckIncompleteError(step, v.code, v.detail && v.detail.recovery);
}

// glossaryBoundaryForBatch(sid, prev, next, opts): throws GlossaryCheckIncompleteError when a
// glossary step moves to complete in this batch without a valid record.
function glossaryBoundaryForBatch(sid, prevProjection, nextProjection, opts) {
  const o = opts || {};
  if (SKIP_TOKENS.includes(o.sanctioned)) return;
  // A review-residual accept (#3267) skips only the R-S steps: the commit gate re-judges them per staged set.
  const skipRs = o.sanctioned === RESIDUAL_ACCEPT_TOKEN;
  for (const step of GLOSSARY_STEPS) {
    if (statusOf(prevProjection, step) === "complete" || statusOf(nextProjection, step) !== "complete") continue;
    if (skipRs && RS_STEPS.includes(step)) continue;
    const v = evaluateGlossaryCheck(sid, step, nextProjection, { mode: "boundary", repoDir: o.repoDir, ruleModules: o.ruleModules });
    if (!v.ok) throw new GlossaryCheckIncompleteError(step, v.code, v.detail && v.detail.recovery);
  }
}

module.exports = {
  RECORD_KEY, PROVENANCE_KEY, PROVENANCE_STEP,
  GlossaryCheckIncompleteError, recoveryFor, checkRecordEvents, provenanceRecordEvents,
  evaluateGlossaryCheck, glossaryRefusalOfComplete, glossaryRefusalErrorOfComplete, glossaryBoundaryForBatch,
};
