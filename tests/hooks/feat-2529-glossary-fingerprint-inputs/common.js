"use strict";
// Shared steps of T7 (invariant I-FP): record one glossary step with an open finding, change exactly
// one input, then require (i) only that input's digest moved, (ii) evaluateGlossaryCheck says
// glossary-check-stale naming only that component, and (iii) the re-record is current again and its
// finding is still open (#3314: re-recording alone closes nothing). Regression cases for #3314.

const F = require("../../lib/glossary-check-fixture");

const SCOPE = "hooks/workflow-state/glossary-check/scope.js";
const RECORD = "hooks/workflow-state/glossary-check/record.js";
const COMPONENTS = ["artifact", "glossary", "intent_rows", "rules"];

function modules() {
  const scope = F.mod(SCOPE);
  const record = F.mod(RECORD);
  return scope && record ? { scope, record } : null;
}

// The component names a stale detail mentions; the code name and CLI name are stripped first so
// "glossary-check-stale" does not count as naming the glossary input.
function named(detail) {
  if (detail && typeof detail === "object") {
    for (const k of ["changed", "components", "changed_inputs"]) {
      if (Array.isArray(detail[k])) return detail[k].slice().sort();
    }
  }
  const s = (typeof detail === "string" ? detail : JSON.stringify(detail == null ? "" : detail))
    .replace(/check-glossary-drift/g, " ")
    .replace(/glossary[-_ ]check(?:[-_ ](?:stale|missing|record))?/gi, " ");
  return COMPONENTS.filter((c) => new RegExp(`(^|[^A-Za-z0-9_/-])${c}([^A-Za-z0-9_/-]|$)`).test(s)).sort();
}

function fp(m, ctx, extra) {
  const r = m.scope.stepFingerprint(ctx.sid, ctx.step, Object.assign({ repoDir: ctx.repo }, extra || {}));
  return r && r.ok ? r : { ok: false, fingerprint: null, inputs: {}, error: r && r.error };
}

function evaluate(m, ctx, extra) {
  return m.record.evaluateGlossaryCheck(ctx.sid, ctx.step, F.readState(ctx.sid),
    Object.assign({ repoDir: ctx.repo }, extra || {}));
}

const passes = (v) => !!v && v.ok === true;
// The record matches the inputs and its finding is open: staleness is judged first, so this code
// means the record is current.
const openFinding = (v) => !!v && v.ok === false && v.code === "glossary-findings-unresolved";

// Records the step through the CLI and checks the record is current with its finding open.
function recordOpen(m, ctx, label) {
  F.drift(ctx.sid, ctx.step, ctx.cwd || ctx.repo);
  const rec = F.recordOf(ctx.sid, ctx.step);
  const v = evaluate(m, ctx);
  F.check(`${ctx.step} ${label}: the record is current with an open finding`,
    openFinding(v) && !!rec && Array.isArray(rec.findings) && rec.findings.length > 0, JSON.stringify({ v, rec }));
  return rec;
}

// A fresh glossary step whose artifact carries VARIANT (one spelling finding), recorded.
function baseline(m, tag, step, opts) {
  const s = F.setupStep(tag, step, F.VARIANT, opts);
  const ctx = { sid: s.sid, repo: s.repo, step };
  recordOpen(m, ctx, "baseline");
  return ctx;
}

// One change of one input. `expect` is the component (or list) whose digest must move.
// opts.stale === false (#2962): a glossary-only change that moves no finding and no matching field
// (`Identifier` / `Short forms` / heading) of a recorded term does not stale the record.
function cycle(m, ctx, label, expect, mutate, opts) {
  const want = [].concat(expect).sort();
  const name = `${ctx.step} ${label}`;
  const before = fp(m, ctx);
  mutate();
  const after = fp(m, ctx);
  const moved = before.ok && after.ok ? COMPONENTS.filter((c) => before.inputs[c] !== after.inputs[c]) : null;
  F.check(`${name}: only ${want.join("+")} moves`, !!moved && moved.join(",") === want.join(","),
    JSON.stringify({ moved, before: before.error, after: after.error }));
  const v = evaluate(m, ctx);
  if (opts && opts.stale === false) {
    F.check(`${name}: the record is not stale (no finding or matching field moved)`, openFinding(v), JSON.stringify(v));
  } else {
    F.check(`${name}: evaluateGlossaryCheck is glossary-check-stale naming only ${want.join("+")}`,
      !!v && v.ok === false && v.code === "glossary-check-stale" && named(v.detail).join(",") === want.join(","),
      JSON.stringify(v));
  }
  const rec = recordOpen(m, ctx, `${label}, re-recorded`);
  F.check(`${name}: the re-record holds the new fingerprint`,
    !!rec && after.ok && rec.fingerprint === after.fingerprint, JSON.stringify(rec));
}

// An input change that must not move the fingerprint nor stale the record.
function unchanged(m, ctx, label, mutate) {
  const before = fp(m, ctx);
  mutate();
  const after = fp(m, ctx);
  F.check(`${ctx.step} ${label}: the fingerprint does not move`,
    before.ok && after.ok && before.fingerprint === after.fingerprint, JSON.stringify({ before, after }));
  const v = evaluate(m, ctx);
  F.check(`${ctx.step} ${label}: the record stays current`, openFinding(v), JSON.stringify(v));
}

// Wraps a part section so an entry file can run it alone; a no-op when scope.js/record.js are missing.
const withModules = (fn) => (...args) => {
  const m = modules();
  if (m) fn(m, ...args);
};

module.exports = { COMPONENTS, modules, withModules, named, fp, evaluate, passes, openFinding, recordOpen, baseline, cycle, unchanged };
