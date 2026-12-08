"use strict";
// Issue #3229 S3 — WORKFLOW_HIGH_REJECT_ACCEPTED: fmt=<ledger format> discrim=<D> <reason>.
// Records the user's grant to reject one HIGH concern as {fmt, discrim, reason} on the step that
// owns the ledger format; bin/check-high-reject-grant reads it for `concern-ledger reject`.
// A malformed form, an unmapped format or a missing session is UNAPPLIED and grants nothing.

const { HIGH_REJECT_ACCEPTED_RE_DQ, HIGH_REJECT_ACCEPTED_LOOKSLIKE } = require("../lib/sentinel-patterns");
const { appendEvents } = require("../workflow-state/state-io");
const { sanitizeLine } = require("../lib/output-sanitize");
const { validateSkipReason } = require("./skip-reason");

const LABEL = "HIGH_REJECT_ACCEPTED";
const ORIGIN = "workflow-mark-high-reject-accept";
const GRANTS_KEY = "high_reject_grants";
const FORM = "echo \"<<WORKFLOW_HIGH_REJECT_ACCEPTED: fmt=<ledger format> discrim=<8 hex> <reason>>>\"";

// The step that owns each codex review loop's ledger format. security-code writes its concerns to
// the review-security-shared ledger, so both names are one grant format.
const STEP_OF_LEDGER_FORMAT = Object.freeze({
  "outline-plan": "outline",
  "detail-plan": "detail",
  "security-plan": "detail",
  "test-review": "review_tests",
  "review-security-shared": "review_security",
  "security-code": "review_security",
});
const CANONICAL_FORMAT = Object.freeze({ "security-code": "review-security-shared" });

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const canonicalFormat = (fmt) => (own(CANONICAL_FORMAT, fmt) ? CANONICAL_FORMAT[fmt] : fmt);
const stepOfLedgerFormat = (fmt) => (own(STEP_OF_LEDGER_FORMAT, fmt) ? STEP_OF_LEDGER_FORMAT[fmt] : null);

// hasGrant(state, fmt, discrim) -> true when the owning step's record holds the grant.
function hasGrant(state, fmt, discrim) {
  const step = stepOfLedgerFormat(fmt);
  if (!step) return false;
  const entry = (state && state.steps && state.steps[step]) || {};
  const grants = Array.isArray(entry[GRANTS_KEY]) ? entry[GRANTS_KEY] : [];
  const want = canonicalFormat(fmt);
  return grants.some((g) => g && g.discrim === discrim && canonicalFormat(g.fmt) === want);
}

function handle(ctx) {
  const { cmd, sessionId, pushMessage, pushUnapplied } = ctx;
  const m = cmd.match(HIGH_REJECT_ACCEPTED_RE_DQ);
  if (!m) {
    if (!HIGH_REJECT_ACCEPTED_LOOKSLIKE.test(cmd)) return false;
    pushUnapplied(`workflow-mark: malformed WORKFLOW_${LABEL} — expected: ${FORM}; ` +
      "<reason> must not contain ( ) ; | & $ > or a backtick. No grant recorded.");
    return true;
  }
  const fmt = canonicalFormat(m[1]);
  const discrim = m[2];
  const step = stepOfLedgerFormat(fmt);
  if (!step) {
    pushUnapplied(`workflow-mark: ${LABEL} rejected — format ${m[1]} belongs to no workflow step; no grant recorded.`);
    return true;
  }
  const r = validateSkipReason(sanitizeLine(m[3]));
  if (!r.ok) {
    pushUnapplied(`workflow-mark: malformed WORKFLOW_${LABEL} — ${r.msg} No grant recorded.`);
    return true;
  }
  if (!sessionId) {
    pushUnapplied(`workflow-mark: could not resolve session_id — ${LABEL} NOT recorded.`);
    return true;
  }
  try {
    appendEvents(sessionId, (_events, current) => {
      if (hasGrant(current, fmt, discrim)) return [];
      const entry = (current && current.steps && current.steps[step]) || {};
      const have = Array.isArray(entry[GRANTS_KEY]) ? entry[GRANTS_KEY] : [];
      return [{
        kind: "step_annotation", step, key: GRANTS_KEY, value: have.concat([{ fmt, discrim, reason: r.reason }]),
        provenance: "declared", origin: ORIGIN,
      }];
    });
    pushMessage(`[workflow] ${LABEL}: grant recorded for ${fmt} concern ${discrim} on ${step}; ` +
      "run `concern-ledger reject` for it now.");
  } catch (e) {
    pushUnapplied(`workflow-mark: failed to write state — ${e.message}. ${LABEL} NOT recorded.`);
  }
  return true;
}

module.exports = { handle, hasGrant, stepOfLedgerFormat, canonicalFormat, STEP_OF_LEDGER_FORMAT, GRANTS_KEY };
