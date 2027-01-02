"use strict";

// Event vocabulary and the single append path for the workflow state stream (#1733).
//
// `appendEvents` is the ONLY function permitted to add to `state.events`.
// Everything else derives from the stream (see projection.js). Appending is
// deliberately dumb: no dedup, no coalescing, no rewriting of history — a
// repeated fact is a repeated event, and the fold decides what it means.

const { withStateLock } = require("./state-lock");
const { projectState, composeStateView, assertStreamIntegrity } = require("./projection");

const EVENT_KINDS = [
  "step_status",
  "step_annotation",
  "step_annotations_cleared",
  "worktree",
  "session_model",
  "complexity_evaluation",
  "plan_approval",
  "plan_approval_revoked",
  "reset",
  "state_handoff_record",
  "cycle_boundary",
  "workflow_aborted",
  "workflow_abort_handover",
  "step_reentry",
  "reentry_approval",
  "reentry_ask",
  "review_residual_accept",
  "reentry_note",
  "upstream_b_choice",
  "upstream_b_ask_skip",
  "session_wait_set",
  "session_wait_clear",
  "plan_confirmed",
  "plan_impact_verdict",
  "session_handover",
];

// session_handover (#3334): carried by the copy, so the `review_tests` signal works once in a session chain.
const HANDOVER_SIGNALS = ["review_tests", "compactions"];
const HANDOVER_OUTCOMES = ["established", "failed", "skipped"];

const SESSION_WAIT_REFS_MAX = 10;
const WAIT_REPO_RE = /^[^/\s]+\/[^/\s]+$/;

const CYCLE_BOUNDARY_REASONS = ["reinit-entry", "workflow-init-complete"];

// The closed origin vocabulary of workflow_aborted; adopt-auto / abort-cli name the session-downstream.
const ABORT_ORIGINS = Object.freeze(["abort-sentinel", "adopt-auto", "abort-cli"]);

// How much the recorded `at` can be trusted:
//   observed    — the process saw the fact happen and stamped it then
//   declared    — a caller asserted the fact; the timestamp is the assertion's
//   backfilled  — reconstructed after the fact (schema migration, repair)
const PROVENANCE_VALUES = ["observed", "declared", "backfilled"];

// Provenance values that represent a GENUINELY recorded fact — i.e. NOT
// reconstructed by migration/session-inheritance. Used wherever code must
// distinguish "this session actually observed/declared this" from "this was
// backfilled from somewhere else" (#1794).
const GENUINE_PROVENANCE = PROVENANCE_VALUES.filter((p) => p !== "backfilled");

function isGenuineProvenance(provenance) {
  return GENUINE_PROVENANCE.includes(provenance);
}

// Known annotation keys, in table order. Unknown keys are NOT rejected — the
// table drives ordering and documentation only, so a newly introduced key
// still round-trips verbatim instead of being dropped.
const STEP_ANNOTATION_KEYS = [
  "review_scope_manifest",
  "wsid",
  "warnings_summary",
  "warnings_accepted_reason",
  "reopen_reason",
  "write_code_scope_manifest",
  "skip_reason",
  "skip_verdict",
  "skip_judgment",
  "reset_reason",
  "run_outcome",
  "failing_tests",
  "unrunnable_count",
  "unrunnable_runtimes",
  "unrunnable_missing_files",
  "hit_count",
  "hit_summary",
  "unrunnable_accept_reason",
  "baseline_classification",
  "completion_basis",
  "outcome_source",
  "dispatch_unsettled",
  "inherit_revert_reason",
  "failing_test_exits",
  "run_parts",
  "baseline_note",
  "baseline_block_accept",
  "dispatch_abandon_accepts",
  "failure_accepts",
  "run_parts_open",
  "unrunnable_tests",
];

// Step-entry fields that are STRUCTURE, never annotation. An annotation named
// after any of them would overwrite a projected fact with caller-supplied data —
// for `updated_seq` that means forging the causal position the write-code resume
// cascade trusts. Reserved at three sites with deliberately different refusals
// (CPR-ORTH): validateEvent throws, markStep's extraFields silently skips, and
// the v1 entry converter drops (ENTRY_META_KEYS in migrations/v1-to-v2.js —
// throwing there would abort a whole inheritance batch).
const RESERVED_ANNOTATION_KEYS = ["status", "updated_at", "started_at", "updated_seq"];

const WORKTREE_TRANSITIONS = ["entered", "exited"];

// Where a recorded worktree path came from. Kept explicit (CPR-SC) so a path
// observed from tool input is never confused with a process-cwd guess.
const PATH_SOURCES = ["tool_input", "fallback-process-cwd", "prior-entry", "migration-unknown"];

const REQUIRED_FIELDS = {
  step_status: ["step", "status"],
  step_annotation: ["step", "key", "value"],
  step_annotations_cleared: ["step"],
  worktree: ["transition", "git_branch", "cwd", "worktree_path", "path_source"],
  session_model: ["id", "source"],
  complexity_evaluation: ["level", "signals"],
  plan_approval: [
    "step",
    "source",
    "reason",
    "artifact_sha256",
    "artifact_session_id",
    "artifact_hash_status",
  ],
  plan_approval_revoked: ["step", "reason"],
  reset: ["from_step", "reason"],
  state_handoff_record: ["cls", "at_step", "record_key", "summary", "pointer"],
  cycle_boundary: ["closed_cycle", "reason"],
  workflow_aborted: ["reason"],
  workflow_abort_handover: ["downstream_session_id"],
  step_reentry: ["step", "cause", "trigger_id"],
  reentry_approval: ["step", "reason"],
  reentry_ask: ["target", "steps", "tool_use_id"],
  review_residual_accept: ["step", "formats", "reason"],
  reentry_note: ["step", "cause", "searched"],
  upstream_b_choice: ["dialog_id", "format", "review_run", "concern", "return_step", "tool_use_id"],
  upstream_b_ask_skip: ["target", "upstream_b_seq", "tool_use_id"],
  session_wait_set: ["refs", "by"],
  session_wait_clear: ["by"],
  plan_confirmed: ["step", "artifact_sha256"],
  plan_impact_verdict: ["key", "versions", "by", "result", "return_step", "reason", "fixes"],
  session_handover: ["signal", "outcome", "ticket_id"],
};

function validateWaitRefs(refs) {
  if (!Array.isArray(refs) || refs.length < 1 || refs.length > SESSION_WAIT_REFS_MAX) {
    throw new InvalidEventError(`event.refs must hold 1-${SESSION_WAIT_REFS_MAX} refs (kind=session_wait_set)`);
  }
  for (const r of refs) {
    if (!r || typeof r !== "object" || typeof r.repo !== "string" || !WAIT_REPO_RE.test(r.repo)
      || !Number.isInteger(r.number) || r.number < 1) {
      throw new InvalidEventError("event.refs entries must be {repo: owner/repo, number: positive integer}");
    }
  }
}

class InvalidEventError extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidEventError";
  }
}

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function validateWorkflowAborted(event) {
  if (typeof event.reason !== "string" || event.reason.trim().length === 0) {
    throw new InvalidEventError("event.reason must be a non-empty string (kind=workflow_aborted)");
  }
  if (!ABORT_ORIGINS.includes(event.origin)) {
    throw new InvalidEventError("event.origin must be one of: " + ABORT_ORIGINS.join(", "));
  }
  if (event.origin === "abort-sentinel") {
    if (hasOwn(event, "downstream_session_id")) {
      throw new InvalidEventError("event.downstream_session_id is not allowed for origin=abort-sentinel");
    }
    return;
  }
  validateDownstreamSessionId(event);
}

function validateDownstreamSessionId(event) {
  const { SESSION_ID_VALID_RE } = require("./core");
  if (typeof event.downstream_session_id !== "string" || !SESSION_ID_VALID_RE.test(event.downstream_session_id)) {
    throw new InvalidEventError(`event.downstream_session_id is missing or invalid (origin=${event.origin})`);
  }
}

// workflow_abort_handover: a session-downstream adopted a session aborted by abort-sentinel, so the
// worktree is the session-downstream's; only the origins that name a session-downstream can record it.
function validateWorkflowAbortHandover(event) {
  if (event.origin === "abort-sentinel" || !ABORT_ORIGINS.includes(event.origin)) {
    throw new InvalidEventError("event.origin must be adopt-auto or abort-cli (kind=workflow_abort_handover)");
  }
  validateDownstreamSessionId(event);
}

// ticket_id is null when the handover was skipped before a ticket was issued.
function validateSessionHandover(event) {
  if (!HANDOVER_SIGNALS.includes(event.signal)) {
    throw new InvalidEventError("event.signal must be one of: " + HANDOVER_SIGNALS.join(", "));
  }
  if (!HANDOVER_OUTCOMES.includes(event.outcome)) {
    throw new InvalidEventError("event.outcome must be one of: " + HANDOVER_OUTCOMES.join(", "));
  }
  const unissued = event.ticket_id === null && event.outcome === "skipped";
  if (!unissued && !require("../../lib/session-handover/ticket").isTicketId(event.ticket_id)) {
    throw new InvalidEventError("event.ticket_id must be a ticket id, or null when outcome=skipped");
  }
}

// Throws InvalidEventError when `event` is not a well-formed stream record.
// Error messages name FIELDS, never values — values carry session content.
function validateEvent(event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    throw new InvalidEventError("event must be a plain object");
  }
  // --- BEGIN temporary: retired-downstream-field -> downstream_session_id migration added 2026-11-07 ---
  // deletion-condition: remove once 30 days (STATE_RETENTION_DAYS) have passed since merge and a grep of *.json under the state root and the old state dir for LEGACY_DOWNSTREAM_FIELD's value finds nothing; review by 2027-02-05
  if (require("./projection").eventCarriesRetiredDownstreamField(event)) {
    throw new InvalidEventError("event carries the retired session-downstream field; write downstream_session_id instead");
  }
  // --- END temporary: retired-downstream-field -> downstream_session_id migration ---
  if (typeof event.kind !== "string" || !EVENT_KINDS.includes(event.kind)) {
    throw new InvalidEventError("event.kind is missing or outside EVENT_KINDS");
  }
  if (typeof event.provenance !== "string" || !PROVENANCE_VALUES.includes(event.provenance)) {
    throw new InvalidEventError(`event.provenance is missing or outside PROVENANCE_VALUES (kind=${event.kind})`);
  }
  if (typeof event.origin !== "string" || event.origin.length === 0) {
    throw new InvalidEventError(`event.origin is missing (kind=${event.kind})`);
  }
  for (const field of REQUIRED_FIELDS[event.kind]) {
    if (!hasOwn(event, field) || event[field] === undefined) {
      throw new InvalidEventError(`event.${field} is required for kind=${event.kind}`);
    }
  }

  const { VALID_STEPS, VALID_STATUSES } = require("./core");
  if (hasOwn(event, "step") && !VALID_STEPS.includes(event.step)) {
    throw new InvalidEventError(`event.step is outside VALID_STEPS (kind=${event.kind})`);
  }
  if (hasOwn(event, "from_step") && !VALID_STEPS.includes(event.from_step)) {
    throw new InvalidEventError(`event.from_step is outside VALID_STEPS (kind=${event.kind})`);
  }
  if (event.kind === "step_status" && !VALID_STATUSES.includes(event.status)) {
    throw new InvalidEventError("event.status is outside VALID_STATUSES");
  }
  if (event.kind === "step_annotation") {
    if (typeof event.key !== "string" || event.key.length === 0) {
      throw new InvalidEventError("event.key must be a non-empty string");
    }
    if (RESERVED_ANNOTATION_KEYS.includes(event.key)) {
      throw new InvalidEventError(`event.key "${event.key}" is reserved and cannot be an annotation`);
    }
  }
  if (event.kind === "state_handoff_record") {
    const recordError = require("./state-handoff-record-schema").stateHandoffRecordError(event);
    if (recordError) throw new InvalidEventError(recordError);
  }
  if (event.kind === "cycle_boundary") {
    if (!Number.isInteger(event.closed_cycle) || event.closed_cycle < 1) {
      throw new InvalidEventError("event.closed_cycle must be a positive integer");
    }
    if (!CYCLE_BOUNDARY_REASONS.includes(event.reason)) {
      throw new InvalidEventError("event.reason must be one of: " + CYCLE_BOUNDARY_REASONS.join(", "));
    }
  }
  if (["step_reentry", "reentry_approval", "reentry_ask"].includes(event.kind)) {
    const reentryError = require("../reentry/record").reentryEventError(event);
    if (reentryError) throw new InvalidEventError(reentryError);
  }
  if (["upstream_b_choice", "upstream_b_ask_skip", "reset"].includes(event.kind)) {
    const bError = require("../upstream-b/record").eventError(event);
    if (bError) throw new InvalidEventError(bError);
  }
  if (["plan_confirmed", "plan_impact_verdict"].includes(event.kind)) {
    const planError = require("../plan-impact/record").eventError(event);
    if (planError) throw new InvalidEventError(planError);
  }
  if (event.kind === "workflow_aborted") validateWorkflowAborted(event);
  if (event.kind === "workflow_abort_handover") validateWorkflowAbortHandover(event);
  if (event.kind === "session_wait_set") validateWaitRefs(event.refs);
  if (event.kind === "session_handover") validateSessionHandover(event);
  if (event.kind === "worktree") {
    if (!WORKTREE_TRANSITIONS.includes(event.transition)) {
      throw new InvalidEventError("event.transition must be one of: " + WORKTREE_TRANSITIONS.join(", "));
    }
    if (!PATH_SOURCES.includes(event.path_source)) {
      throw new InvalidEventError("event.path_source must be one of: " + PATH_SOURCES.join(", "));
    }
  }
  if (event.kind === "complexity_evaluation") {
    if (!Array.isArray(event.signals)) {
      throw new InvalidEventError("event.signals must be an array");
    }
    // `levels` stays OPTIONAL (REQUIRED_FIELDS is unchanged) so pre-#2099 and
    // migration-backfilled events still append; when present it must be exact.
    if (event.levels !== undefined) {
      const { ROUTING_STEPS } = require("../complexity-routing");
      const lv = event.levels;
      if (!lv || typeof lv !== "object" || Array.isArray(lv)) {
        throw new InvalidEventError("event.levels must be a plain object (kind=complexity_evaluation)");
      }
      const lvKeys = Object.keys(lv);
      if (lvKeys.length !== ROUTING_STEPS.length || !ROUTING_STEPS.every((s) => lvKeys.includes(s))) {
        throw new InvalidEventError("event.levels keys must be exactly ROUTING_STEPS (kind=complexity_evaluation)");
      }
      for (const step of ROUTING_STEPS) {
        if (lv[step] !== "high" && lv[step] !== "low") {
          throw new InvalidEventError(`event.levels.${step} must be "high" or "low"`);
        }
      }
    }
  }
  return event;
}

// composeAppendedState(sessionId, baseState, eventsOrBuilder, opts) -> { state, appended }.
//
// The I/O-free core of appendEvents: `baseState` is never mutated and nothing is
// read or written. `eventsOrBuilder` may be an event object, an array of them, or
// a function `(events, current) => event|events` evaluated against `baseState`;
// `current` is the composeStateView view readState returns (not read-only), with its
// own `events` copy so a write to it cannot reach the stream.
// An empty batch returns `baseState`'s stream unchanged with `appended: []`.
function composeAppendedState(sessionId, baseState, eventsOrBuilder, opts = {}) {
  const base = Object.assign({}, baseState);
  base.events = Array.isArray(base.events) ? base.events : [];
  // Refuse to build on a stream that could not have come from appendEvents
  // alone (out-of-band seq gap/dup/reorder or a hand-edited event record) —
  // THROWS here, before anything is written, so the broken evidence stays
  // on disk untouched (X5 in tests/hooks/feature-1733-state-event-stream/robustness.sh).
  assertStreamIntegrity(base.events);

  let produced = eventsOrBuilder;
  if (typeof eventsOrBuilder === "function") {
    const view = composeStateView(Object.assign({}, base, { events: base.events.slice() }), projectState(base));
    produced = eventsOrBuilder(base.events.slice(), view);
  }
  if (produced === null || produced === undefined) produced = [];
  if (!Array.isArray(produced)) produced = [produced];
  if (produced.length === 0) return { state: base, appended: [] };

  const now = typeof opts.now === "string" && opts.now ? opts.now : new Date().toISOString();
  const built = produced.map((partial) => {
    const event = Object.assign({}, partial);
    if (typeof event.at !== "string" || event.at.length === 0) event.at = now;
    validateEvent(event);
    return event;
  });

  // Completion-boundary invariant (#1133) — evaluated HERE because every write
  // path composes through this function: a gated step reaching `complete` without a
  // recorded approval must be refused before any byte is written. The verdict is
  // taken on the fold BEFORE the batch vs the fold WITH it, so a batch that both
  // approves and completes in one shot is judged as a whole.
  // Lazy require avoids a circular dependency: completion-approval → state-io.
  const withBatch = Object.assign({}, base, { events: base.events.concat(built) });
  const boundaryEvents = require("../completion-approval").completionBoundaryEventsForBatch(
    sessionId,
    projectState(base),
    // The evaluator resolves an ownerless approval's artifact through upstream_session_id and the
    // approval history, which a bare projection lacks.
    composeStateView(withBatch, projectState(withBatch)),
    opts
  );
  for (const partial of boundaryEvents) {
    const event = Object.assign({}, partial);
    if (typeof event.at !== "string" || event.at.length === 0) event.at = now;
    validateEvent(event);
    built.push(event);
  }
  // Glossary-check boundary (#2529): a glossary stage step reaching `complete` without a
  // current, resolved glossary_check record throws here, before any byte is written.
  // An inheritance copy carries completions the session-upstream's own boundary already judged; a
  // RESET_FROM batch (its `reset` anchor) re-completes prior steps whose approvals the reset
  // handler has already verified (#2709), so neither is re-judged for a glossary record.
  // A review-residual accept (#3267) completes an R-S step the commit gate re-judges per staged set.
  const glossarySkip = opts.origin === "session-inherit" ? "session-inherit"
    : built.some((e) => e.kind === "reset") ? "reset-sentinel"
      : built.some((e) => e.kind === "review_residual_accept") ? "review-residual-accept" : null;
  const glossaryOpts = glossarySkip ? Object.assign({}, opts, { sanctioned: glossarySkip }) : opts;
  require("../glossary-check/record").glossaryBoundaryForBatch(
    sessionId, projectState(base), projectState(withBatch), glossaryOpts
  );
  // Backstop for step reentry (#3143): a complete step taken back to pending must record its reentry.
  require("../reentry/record").assertReentryRecorded(projectState(base), built);

  // seq is assigned here and nowhere else: 1-based and contiguous over the
  // whole stream, so a gap or a duplicate is detectable as corruption.
  const merged = base.events.concat(built);
  for (let i = 0; i < merged.length; i++) {
    if (merged[i] && typeof merged[i] === "object") merged[i].seq = i + 1;
  }
  return { state: Object.assign({}, base, { events: merged }), appended: built };
}

// appendEvents(sessionId, eventsOrBuilder, opts) -> the full events array.
//
// lock → read → composeAppendedState → write. The builder form is evaluated
// INSIDE the lock, after the state file has been re-read, so a decision that
// depends on the current stream cannot be made against a stale snapshot.
function appendEvents(sessionId, eventsOrBuilder, opts = {}) {
  const core = require("./core");
  return withStateLock(
    sessionId,
    () => {
      const raw = core.readRawState(sessionId);
      let state = raw && typeof raw === "object" && !Array.isArray(raw) ? core.normalizeStateVersion(raw) : null;
      if (!state || typeof state !== "object") {
        state = core.createInitialState(sessionId, core.getCurrentContext());
      }
      const { state: next, appended } = composeAppendedState(sessionId, state, eventsOrBuilder, opts);
      if (appended.length === 0) return next.events;
      const confirmed = require("../plan-impact/confirm-capture").withConfirmations(sessionId, next, appended);
      core.writeStateLocked(sessionId, confirmed);
      return confirmed.events;
    },
    opts
  );
}

module.exports = {
  EVENT_KINDS,
  PROVENANCE_VALUES,
  GENUINE_PROVENANCE,
  isGenuineProvenance,
  STEP_ANNOTATION_KEYS,
  RESERVED_ANNOTATION_KEYS,
  WORKTREE_TRANSITIONS,
  PATH_SOURCES,
  CYCLE_BOUNDARY_REASONS,
  ABORT_ORIGINS,
  SESSION_WAIT_REFS_MAX,
  REQUIRED_FIELDS,
  InvalidEventError,
  validateEvent,
  composeAppendedState,
  appendEvents,
};
