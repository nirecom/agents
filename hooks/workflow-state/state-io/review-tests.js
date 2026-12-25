"use strict";
// review_tests step lifecycle: review-scope manifest record, warning clearance,
// write_code completion reopen, in_progress recovery after a review that ended non-block
// (rc 2/6, rc 1/5, rc 3 fallback) or never ran (#2842). Marker IO: ./review-tests-markers.js.
// Entrypoint-private to state-io.js.

const fs = require("fs");
const { assertValidSessionId, readState, markStep } = require("./core");
// Called as events.appendEvents at call time (never destructured) so a wrapper
// installed on the module is honoured.
const events = require("./events");
const markers = require("./review-tests-markers");
const delta = require("./review-tests-delta");

const REVIEW_TESTS_REOPEN_REASONS = ["write-code-stale", "write-code-missing", "write-code-unavailable"];

// Accepts a plain { path: oid } map or a manifest result ({ ok?, v?, files }).
function manifestFiles(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const wrapped = ("files" in input) && ("ok" in input || "v" in input);
  const files = wrapped ? input.files : input;
  return files && typeof files === "object" && !Array.isArray(files) ? files : null;
}

// The review-scope annotation fields: the v3 manifest with the head it was computed against (a plain
// map has detail "none" and head null, so it reads as missing), plus tombstones for the legacy token
// and the write_code reopen mark (a fresh review supersedes both).
function buildReviewScopeAnnotation(input) {
  const wrapped = manifestFiles(input) !== input;
  const detail = wrapped && typeof input.detail === "string" ? input.detail : "none";
  const head = wrapped && typeof input.head === "string" ? input.head : null;
  return { review_scope_manifest: { v: 3, head, files: { ...manifestFiles(input) }, detail }, token: null, reopen_reason: null };
}

function markReviewTestsComplete(sessionId, files, extraFields = {}) {
  if (!manifestFiles(files)) throw new Error("markReviewTestsComplete: files must be a { path: oid } object");
  const { resolveWorkflowSessionId } = require("../../lib/resolve-workflow-session-id");
  let wsid = null;
  try { wsid = resolveWorkflowSessionId() || null; } catch (_) {}
  // The resolved workflow session id is a FALLBACK: an explicitly supplied
  // extraFields.wsid is the caller's own evidence and must win over the ambient probe.
  // A clean COMPLETE drops a past round's warning and acceptance reason; the WARNINGS path overrides
  // via extraFields. Recorded as observed by markStep (cleared by the handler), not declared.
  const fields = { ...buildReviewScopeAnnotation(files), ...warningsTombstoneFields(), wsid, ...extraFields };
  if (delta.confirmDeltaReview(sessionId, fields)) return;
  markStep(sessionId, "review_tests", "complete", fields);
}

const CLEAR_OUTCOME = Object.freeze({
  RECOVERED: "recovered",
  RECOVERED_TERMINAL: "recovered-terminal",
  RECOVERED_CONTINUING: "recovered-continuing",
  RECOVERED_FALLBACK: "recovered-fallback",
  RECOVERED_UNREVIEWED: "recovered-unreviewed",
  WARNINGS_CLEARED: "warnings-cleared",
  DELTA_ACCEPTED: delta.DELTA_ACCEPTED,
  NOTHING_TO_CLEAR: "nothing-to-clear",
  MANIFEST_UNAVAILABLE: "manifest-unavailable",
  STALE_EVIDENCE: "stale-evidence",
  EVIDENCE_REFUSED: "evidence-refused",
  NO_STATE: "no-state",
  GATE_REFUSED: "gate-refused",
});

// The exit-3 fallback output, looked up under reviewControlSids (pointer wsid, owned ambient
// wsid, CC sid). Only the first existing file is judged, so a later candidate can never rescue a
// refused one (fail-closed).
function resolveFallbackRawPath(ccSid) {
  const { getPlansArtifactPath } = require("../../lib/plans-artifact-registry");
  for (const sid of markers.reviewControlSids(ccSid)) {
    let p;
    try { p = getPlansArtifactPath(sid, "test-review-fallback-raw"); } catch (_) { continue; }
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// A fallback-raw under an ambient wsid this session does not own means the fallback may have
// run, so "never ran" (unreviewed-terminal-3) cannot be concluded from the candidates alone.
function unownedFallbackRawExists(ccSid) {
  try {
    const wsid = require("../../lib/resolve-workflow-session-id").resolveWorkflowSessionId();
    if (!wsid || markers.reviewControlSids(ccSid).includes(wsid)) return false;
    return fs.existsSync(require("../../lib/plans-artifact-registry").getPlansArtifactPath(wsid, "test-review-fallback-raw"));
  } catch (_) {
    return false;
  }
}

// Whether the fallback ran after the terminal marker: null = a raw at least as new as the marker;
// "fallback-raw-stale" / "fallback-raw-missing" otherwise. The raw's verdict is never read: a
// recorded fallback round replaces the rc 3 marker, so a surviving marker means none was (#3123).
function fallbackRawState(rawPath, markerMtimeMs) {
  try {
    return fs.statSync(rawPath).mtimeMs < markerMtimeMs ? "fallback-raw-stale" : null;
  } catch (e) {
    return "fallback-raw-missing";
  }
}

// Evidence that the last review ended non-block or never ran, for the in_progress recovery
// (#2491, #2664, #2842). -> { ok, source, reason }. Order: (a) terminal-2 / terminal-6 on line 1
// only (the wrapper writes an empty line 2 when the fingerprint fails); (b) RT-2's unreviewed
// marker; (c) terminal rc 3 — fallback-3 with a newer owned raw, else unreviewed-terminal-3
// (#3123: any verdict); (d) continuing-1/5. (b)-(d) must be pinned to the current
// review-scope fingerprint, else reason "stale-evidence".
function reviewRecoveryEvidence(sessionId, opts = {}) {
  const fingerprint = typeof opts.fingerprint === "string" ? opts.fingerprint : "";
  const pinned = (m) => m.fp !== "" && fingerprint !== "" && m.fp === fingerprint;
  const stale = { ok: false, source: null, reason: "stale-evidence" };
  const okWith = (source) => ({ ok: true, source, reason: null });
  const term = markers.readControlMarker(sessionId, markers.TERMINAL_MARKER);
  if (term && (term.rc === "2" || term.rc === "6")) return okWith(`terminal-${term.rc}`);
  const unrev = markers.readControlMarker(sessionId, markers.UNREVIEWED_MARKER);
  if (unrev && markers.isUnreviewedOrigin(unrev.rc)) return pinned(unrev) ? okWith(`unreviewed-${unrev.rc}`) : stale;
  if (term && term.rc === "3") {
    if (!pinned(term)) return stale;
    const raw = resolveFallbackRawPath(sessionId);
    if (!raw && unownedFallbackRawExists(sessionId)) return { ok: false, source: null, reason: "fallback-raw-unowned" };
    const state = raw ? fallbackRawState(raw, term.mtimeMs) : "fallback-raw-absent";
    return okWith(state === null ? "fallback-3" : "unreviewed-terminal-3");
  }
  const cont = markers.readControlMarker(sessionId, markers.CONTINUING_MARKER);
  if (cont && (cont.rc === "1" || cont.rc === "5")) {
    return pinned(cont) ? { ok: true, source: `continuing-${cont.rc}`, reason: null } : stale;
  }
  return { ok: false, source: null, reason: "no-evidence" };
}

function recoveredOutcomeOf(source) {
  if (source.startsWith("continuing-")) return CLEAR_OUTCOME.RECOVERED_CONTINUING;
  if (source.startsWith("fallback-")) return CLEAR_OUTCOME.RECOVERED_FALLBACK;
  if (source.startsWith("unreviewed-")) return CLEAR_OUTCOME.RECOVERED_UNREVIEWED;
  return CLEAR_OUTCOME.RECOVERED_TERMINAL;
}

function buildRecoveryEvents(origin, files, reason, ann, source) {
  const rann = (key, value, provenance) => ann(key, value, provenance, origin);
  const out = [{ kind: "step_status", step: "review_tests", status: "complete", provenance: "declared", origin }];
  for (const [key, value] of Object.entries(buildReviewScopeAnnotation(files))) out.push(rann(key, value, "observed"));
  out.push(rann("warnings_summary", null, "observed"), ...warningsAcceptedReasonEvents(reason, rann));
  if (source) out.push(rann("recovery_source", source, "observed"));
  return out;
}

// #2434 swap point: warningsAcceptedReasonEvents (record) and warningsTombstoneFields (clear)
// are the only places that know where the acceptance reason is recorded.
function warningsAcceptedReasonEvents(reason, ann) {
  return [ann("warnings_accepted_reason", reason || null, "declared")];
}

function warningsTombstoneFields() {
  return { warnings_summary: null, warnings_accepted_reason: null };
}

// WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED. The "anything to clear?" decision is taken
// INSIDE the lock; the clear, the reason and the current review-scope manifest (#2287)
// land in ONE batch, so a warning appended afterwards is never tombstoned.
// A write_code-reopened review_tests (#2482) is restored to complete in the same batch;
// without a manifest it stays reopened (fail-closed: the commit gate needs the manifest).
// opts.fingerprint is the current manifest's digest, computed by the caller so state-io
// never requires workflow-gate; reviewRecoveryEvidence pins the newer evidence to it.
// opts.acceptReason (the sentinel path, #3262) runs acceptGate first: a refusal writes nothing
// (GATE_REFUSED, reason in opts.gateError); a pass records the reason's text and, at the reentry
// limit, stamps the over-limit mark on the batch only when something is cleared.
function clearReviewTestsWarnings(sessionId, reason, manifest, opts = {}) {
  assertValidSessionId(sessionId); // explicit guard: readState's try-catch swallows errors
  if (!readState(sessionId)) return CLEAR_OUTCOME.NO_STATE; // fail-open: nothing to clear
  const files = manifestFiles(manifest) ? manifest : null;
  const origin = "clear-review-tests-warnings";
  const ann = (key, value, provenance, o = origin) => ({ kind: "step_annotation", step: "review_tests", key, value, provenance, origin: o });
  const gated = !!opts && Object.prototype.hasOwnProperty.call(opts, "acceptReason");
  let outcome = CLEAR_OUTCOME.NOTHING_TO_CLEAR;
  let unsendable = [];
  events.appendEvents(sessionId, (_events, current) => {
    const out = clearBatch(sessionId, _events, current, { reason, files, ann, opts, gated });
    outcome = out.outcome;
    if (outcome === CLEAR_OUTCOME.DELTA_ACCEPTED) unsendable = delta.acceptableDropped(sessionId, current, _events);
    return out.events;
  });
  if (outcome === CLEAR_OUTCOME.DELTA_ACCEPTED) delta.acceptDropped(sessionId, opts.acceptReason || reason, unsendable);
  return outcome;
}

function clearBatch(sessionId, _events, current, c) {
  const { files, ann, opts } = c;
  let reason = c.reason;
  let gate = null;
  if (c.gated) {
    const { acceptGate } = require("../reentry/accept-gate");
    gate = acceptGate(_events, { step: "review_tests", kind: "review-tests-warnings", reason: opts.acceptReason });
    if (gate.error) {
      opts.gateError = gate.error;
      return { outcome: CLEAR_OUTCOME.GATE_REFUSED, events: [] };
    }
    reason = gate.display;
    // #3267 S2b backstop: the judgment the guard ran. "nothing-to-clear" / "evidence-refused" fall through so
    // clearBranch keeps its own outcome (and message); any other refusal (undeterminable included) writes nothing.
    const v = backstopJudge(sessionId, _events, current, opts.acceptReason);
    if (!v.applicable && !BACKSTOP_FALL_THROUGH.includes(v.reason)) {
      const { reasonText } = require("../reentry/exit-applicability");
      opts.gateError = reasonText(v.reason);
      return { outcome: CLEAR_OUTCOME.GATE_REFUSED, events: [] };
    }
  }
  const r = clearBranch(sessionId, current, { reason, files, ann, opts, events: _events });
  if (!r.events.length) return { outcome: r.outcome, events: [] };
  const { stampOverLimit } = require("../reentry/accept-gate");
  return { outcome: r.outcome, events: gate ? stampOverLimit(r.events, gate) : r.events };
}

const BACKSTOP_FALL_THROUGH = Object.freeze(["nothing-to-clear", "evidence-refused"]);

function backstopJudge(sessionId, evs, current, acceptReason) {
  const { judge } = require("../reentry/exit-applicability");
  const { rowsFor } = require("../reentry/round-record");
  const { parseAcceptReason } = require("../reentry/accept-gate");
  const parsed = parseAcceptReason(acceptReason) || {};
  return judge({ step: "review_tests", kind: "review-tests-warnings", view: current, events: evs || [],
    rows: rowsFor(sessionId, "review_tests"), sid: sessionId, overLimit: parsed.overLimit === true });
}

// resetResidual(sid, view, events) -> the test-review record's last row in this reentry left concerns
// (exit-applicability.js decides it, so the guard, the guidance and this branch agree).
function resetResidual(sessionId, current, evs) {
  const { judge } = require("../reentry/exit-applicability");
  const { rowsFor } = require("../reentry/round-record");
  const v = judge({ step: "review_tests", kind: "review-tests-warnings", view: current, events: evs || [],
    rows: rowsFor(sessionId, "review_tests"), sid: sessionId });
  return v.applicable && v.reason === "reset-residual";
}

function clearBranch(sessionId, current, c) {
  const { reason, files, ann, opts } = c;
  let outcome = CLEAR_OUTCOME.NOTHING_TO_CLEAR;
  const run = () => {
    const existing = (current && current.steps && current.steps.review_tests) || {};
    if (existing.status === "pending" && REVIEW_TESTS_REOPEN_REASONS.includes(existing.reopen_reason)) {
      if (!files) {
        outcome = CLEAR_OUTCOME.MANIFEST_UNAVAILABLE;
        return [];
      }
      const out = buildRecoveryEvents("accept-reopened-review-tests", files, reason, ann);
      outcome = CLEAR_OUTCOME.RECOVERED;
      return out;
    }
    const evidence = existing.status === "in_progress"
      ? reviewRecoveryEvidence(sessionId, { fingerprint: opts && opts.fingerprint })
      : null;
    // A refusal that names its reason (e.g. fallback-raw-unowned) is reported as such, never as
    // "nothing to clear"; the handler asks reviewRecoveryEvidence again for the reason.
    if (evidence && !evidence.ok && evidence.reason !== "no-evidence" && evidence.reason !== "stale-evidence") {
      outcome = CLEAR_OUTCOME.EVIDENCE_REFUSED;
      return [];
    }
    if (evidence && (evidence.ok || evidence.reason === "stale-evidence")) {
      if (!files) {
        outcome = CLEAR_OUTCOME.MANIFEST_UNAVAILABLE;
        return [];
      }
      if (!evidence.ok) {
        outcome = CLEAR_OUTCOME.STALE_EVIDENCE;
        return [];
      }
      const out = buildRecoveryEvents("accept-terminal-review-tests", files, reason, ann, evidence.source);
      outcome = recoveredOutcomeOf(evidence.source);
      return out;
    }
    // #3267: a reset-cleared pending whose window review left a residual is accepted like a reopen.
    if (existing.status === "pending" && !existing.reopen_reason && !existing.warnings_summary &&
        resetResidual(sessionId, current, c.events)) {
      if (!files) {
        outcome = CLEAR_OUTCOME.MANIFEST_UNAVAILABLE;
        return [];
      }
      outcome = CLEAR_OUTCOME.RECOVERED;
      const origin = "accept-residual-review-tests";
      return [...buildRecoveryEvents(origin, files, reason, ann), { kind: "review_residual_accept", step: "review_tests",
        formats: ["test-review"], reason: reason || "", provenance: "declared", origin }];
    }
    const debt = delta.deltaAccept(sessionId, current, { reason, files, ann, events: c.events });
    if (debt) outcome = debt.outcome;
    if (debt) return debt.events;
    if (!existing.warnings_summary) return []; // nothing to clear
    const out = [ann("warnings_summary", null, "observed"), ...warningsAcceptedReasonEvents(reason, ann)];
    if (files) {
      for (const [key, value] of Object.entries(buildReviewScopeAnnotation(files))) out.push(ann(key, value, "observed"));
    }
    outcome = CLEAR_OUTCOME.WARNINGS_CLEARED;
    return out;
  };
  const evs = run();
  return { outcome, events: evs };
}

function normalizeReopenDecision(d) {
  if (typeof d === "string") return REVIEW_TESTS_REOPEN_REASONS.includes(d) ? d : `write-code-${d}`;
  return d && d.reopen && typeof d.reason === "string" ? d.reason : null;
}

// write_code completion (#2327): record the completion-time review-scope snapshot on
// write_code and, when review_tests is complete and decide() says so, reopen it.
// Observed-evidence write outside the markStep registry (feature-1644): one builder
// under the lock; review_scope_manifest is kept so the second review can diff against it.
function recordWriteCodeCompletionScope(sessionId, snapshot, decide) {
  assertValidSessionId(sessionId);
  const snapFiles = snapshot && snapshot.ok !== false ? manifestFiles(snapshot) : null;
  // The v1 snapshot keeps its meaning (staged blob oids): a "-" (no index entry) path is left out (#3193 D2).
  const present = snapFiles ? Object.fromEntries(Object.entries(snapFiles).filter(([, oid]) => oid !== "-")) : null;
  const wcManifest = present ? { v: 1, files: present } : { v: 1, unavailable: true };
  const origin = "write-code-scope-drift";
  let reason = null;
  let due = null;
  events.appendEvents(sessionId, (_events, current) => {
    reason = due = null;
    const out = [{ kind: "step_annotation", step: "write_code", key: "write_code_scope_manifest",
      value: wcManifest, provenance: "observed", origin }];
    const rt = (current && current.steps && current.steps.review_tests) || {};
    if (rt.status !== "complete" || typeof decide !== "function") return out;
    reason = normalizeReopenDecision(decide(rt));
    // #2929 Step 13: a stale / missing scope is reviewed as a delta; only an unavailable one reopens.
    if (delta.DELTA_DUE_REASONS.includes(reason)) [due, reason] = [reason, null];
    if (due) return out.concat(delta.deltaDueEvents(due, origin));
    if (!reason) return out;
    out.push({ kind: "step_status", step: "review_tests", status: "pending", provenance: "observed", origin });
    out.push({ kind: "step_annotation", step: "review_tests", key: "reopen_reason", value: reason, provenance: "observed", origin });
    const rtSeq = _events.reduce((m, e) => (e && e.kind === "step_status" && e.step === "review_tests" && e.status === "complete" ? Math.max(m, e.seq) : m), 0);
    const reentry = require("../reentry/record").reentryEventFor(current, _events, "review_tests",
      { cause: "stale-test-review", triggerId: `review_tests-complete:${rtSeq}`, origin, provenance: "observed" });
    if (reentry) out.push(reentry);
    return out;
  });
  return { reopened: !!reason, reason: reason || due, deltaDue: !!due };
}

module.exports = {
  REVIEW_TESTS_REOPEN_REASONS,
  CLEAR_OUTCOME,
  buildReviewScopeAnnotation,
  markReviewTestsComplete,
  clearReviewTestsWarnings,
  clearReviewTestsTerminalMarker: markers.clearReviewTestsTerminalMarker,
  recordReviewTestsUnreviewed: markers.recordReviewTestsUnreviewed,
  clearReviewTestsUnreviewed: markers.clearReviewTestsUnreviewed,
  reviewRecoveryEvidence,
  resolveFallbackRawPath,
  recordWriteCodeCompletionScope,
};
