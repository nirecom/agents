"use strict";

// Derived read model over the append-only `events` stream (#1733).
//
// `events` is the single source of truth (CPR-SSOT). Everything a reader used to
// find at the top level of the state file — `steps`, `plan_approvals`,
// `git_branch`, ... — is *derived* here by folding the stream, never stored
// independently. `current` on disk is a cache of this fold, rewritten from
// scratch on every persist, and is never read back as authority.

const PROJECTION_KEYS = [
  "complexity_evaluation",
  "cwd",
  "git_branch",
  "is_bugfix",
  "plan_approvals",
  "release_parts",
  "session_model",
  "session_wait",
  "skip_judgment",
  "steps",
  "workflow_aborted",
  "worktree_entered_at",
  "worktree_exited_at",
];

// Allowlist of everything that may be persisted at the top level of a v2 state
// file, in canonical serialization order. Fail-closed: an unrecognized key
// aborts the write rather than being silently dropped or silently kept.
const PERSISTED_TOP_LEVEL_KEYS = [
  "version",
  "session_id",
  "created_at",
  "session_start_context",
  "upstream_session_id",
  "upstream_copy_seq",
  "previous_session_ids",
  "first_session_id",
  "deliverable_type",
  "project_management_type",
  "delivery_path",
  "delivery_path_origin",
  "auto_merge_pr",
  "auto_merge_pr_origin",
  "auto_merge_pr_source",
  "closes_issues",
  "last_pushed_sha",
  "session_worktree",
  "verbose_prompt",
  "merge_base_baseline",
  "pm",
  "pm_notifications",
  "pm_owner_records",
  "peer_msg_requests",
  "events",
  "current",
];

class UnknownStateKeyError extends Error {
  constructor(message) {
    super(message);
    this.name = "UnknownStateKeyError";
  }
}

class ProjectionMutatedError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProjectionMutatedError";
  }
}

// A stream whose records could only exist via out-of-band editing: `seq` is
// assigned by appendEvents alone (1-based, contiguous over the whole array),
// and every event it writes already carries a validated `provenance` and (for
// step_status) a validated `status` (events.js validateEvent()). A record that
// fails any of those checks proves the file was tampered with after the fact,
// so the fold must not report ANY status derived from it as trustworthy —
// see X11 in tests/hooks/feature-1733-state-event-stream/robustness.sh.
class StreamIntegrityError extends Error {
  constructor(message) {
    super(message);
    this.name = "StreamIntegrityError";
  }
}

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// --- BEGIN temporary: retired-downstream-field -> downstream_session_id migration added 2026-11-07 ---
// deletion-condition: remove once 30 days (STATE_RETENTION_DAYS) have passed since merge and a grep of *.json under the state root and the old state dir for LEGACY_DOWNSTREAM_FIELD's value finds nothing; review by 2027-02-05
const LEGACY_DOWNSTREAM_FIELD = "heir_session_id";
const ABORT_KINDS_READING_LEGACY = ["workflow_aborted", "workflow_abort_handover"];

// A write may not carry the retired field: as a top-level key, or as a step_annotation's `key`.
function eventCarriesRetiredDownstreamField(event) {
  if (!event || typeof event !== "object") return false;
  return hasOwn(event, LEGACY_DOWNSTREAM_FIELD) ||
    (event.kind === "step_annotation" && event.key === LEGACY_DOWNSTREAM_FIELD);
}

function findRetiredKey(value) {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(findRetiredKey);
  return Object.keys(value).some((k) => k === LEGACY_DOWNSTREAM_FIELD || findRetiredKey(value[k]));
}

// Only a stored abort event's own top-level field is still read; every other place refuses the write.
function assertNoRetiredDownstreamKey(record) {
  const hit = Object.keys(record).some((k) => {
    if (k === LEGACY_DOWNSTREAM_FIELD) return true;
    if (k !== "events" || !Array.isArray(record.events)) return findRetiredKey(record[k]);
    return record.events.some((e) => {
      if (!e || typeof e !== "object" || !ABORT_KINDS_READING_LEGACY.includes(e.kind)) return findRetiredKey(e);
      return Object.keys(e).some((ek) => ek !== LEGACY_DOWNSTREAM_FIELD && findRetiredKey(e[ek]));
    });
  });
  if (hit) throw new UnknownStateKeyError(`retired workflow state key: ${LEGACY_DOWNSTREAM_FIELD}`);
}
// --- END temporary: retired-downstream-field -> downstream_session_id migration ---

// One of THREE sites that hand-build a step entry (the others: the
// step_annotations_cleared rebuild below, and applyLegacyV1ReadDefaults in
// core.js). They are deliberately NOT unified behind a shared helper — the
// core.js one lives inside a temporary migration block slated for wholesale
// deletion — so their key-set parity is pinned by test instead
// (tests/hooks/feature-1665-seq-cascade/b-entry-shape-parity.sh). Adding a field here
// without adding it to the other two produces entries whose `updated_seq` reads
// `undefined`, which silently defeats the write-code resume cascade (CPR-ORTH).
function emptyStepEntry() {
  return { status: "pending", updated_at: null, updated_seq: null };
}

// Throws StreamIntegrityError when `events` could not have been produced by
// appendEvents alone. Pure and read-only.
function assertStreamIntegrity(events) {
  // Lazy requires avoid a load-time cycle: projection.js <-> events.js/core.js.
  const { PROVENANCE_VALUES } = require("./events");
  const { VALID_STATUSES } = require("./core");
  let expectedSeq = 1;
  for (const e of events) {
    if (!e || typeof e !== "object") {
      throw new StreamIntegrityError("event stream contains a non-object record");
    }
    if (e.seq !== expectedSeq) {
      throw new StreamIntegrityError("event stream seq is not a contiguous 1-based sequence");
    }
    expectedSeq += 1;
    if (typeof e.provenance !== "string" || !PROVENANCE_VALUES.includes(e.provenance)) {
      throw new StreamIntegrityError("event has a missing or invalid provenance");
    }
    if (e.kind === "step_status" && !VALID_STATUSES.includes(e.status)) {
      throw new StreamIntegrityError("event has an invalid status");
    }
  }
}

// A `levels` map is carried into the read model only when its keys are exactly
// ROUTING_STEPS with high|low values — same check as
// events.js validateEvent. Anything else folds to null, so the read side
// re-derives rather than partially trusting a malformed map.
function isWellFormedStepLevels(levels) {
  if (!levels || typeof levels !== "object" || Array.isArray(levels)) return false;
  const { ROUTING_STEPS } = require("../complexity-routing");
  if (Object.keys(levels).some((k) => !ROUTING_STEPS.includes(k))) return false;
  return ROUTING_STEPS.every((s) => levels[s] === "high" || levels[s] === "low");
}

// Fold the event stream into the read model. Pure: never touches the filesystem
// and never mutates `state`.
//
// Deliberately does NOT run assertStreamIntegrity itself: appendEvents folds a
// BATCH whose new events have no `seq` yet (assignment happens after the fold
// decides what to append — see events.js), so a blanket check here would
// reject every legitimate append. Callers that fold a stream claiming to be the
// durable on-disk truth call assertStreamIntegrity themselves first.
function projectState(state) {
  // INVARIANT — `updated_seq` is the FOLD LOOP POSITION (`i + 1`), never `e.seq`:
  // appendEvents folds the withBatch stream through here BEFORE assigning seq, so
  // `e.seq` would project `undefined` for the very events a decision depends on.
  // Non-object records are skipped with `continue` but still consume a position.
  // INVARIANT — `updated_at` is WALL-CLOCK only (a single batch stamps every one
  // of its events with the same `at`, so it cannot order them); `updated_seq` is
  // CAUSAL ORDER only. Neither may substitute for the other.
  const events = state && Array.isArray(state.events) ? state.events : [];
  const ctx = (state && state.session_start_context) || {};

  const { VALID_STEPS } = require("./core");
  const { canonicalStepName } = require("../step-table");
  const steps = {};
  for (const step of VALID_STEPS) steps[step] = emptyStepEntry();

  const plan_approvals = {};
  let worktree_entered_at = null;
  let worktree_exited_at = null;
  let session_model = null;
  let complexity_evaluation = null;
  let workflow_aborted = null;
  const copySeq = state && Number.isInteger(state.upstream_copy_seq) ? state.upstream_copy_seq : 0;
  let worktreeBranch = null;
  let worktreeCwd = null;

  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (!e || typeof e !== "object") continue;
    let downstreamSid = e.downstream_session_id;
    // --- BEGIN temporary: retired-downstream-field -> downstream_session_id migration added 2026-11-07 ---
    // deletion-condition: remove once 30 days (STATE_RETENTION_DAYS) have passed since merge and a grep of *.json under the state root and the old state dir for LEGACY_DOWNSTREAM_FIELD's value finds nothing; review by 2027-02-05
    if (downstreamSid === undefined) downstreamSid = e[LEGACY_DOWNSTREAM_FIELD];
    // --- END temporary: retired-downstream-field -> downstream_session_id migration ---
    switch (e.kind) {
      case "step_status": {
        const step = canonicalStepName(e.step);
        if (!steps[step]) steps[step] = emptyStepEntry();
        steps[step].status = e.status;
        steps[step].updated_at = e.at !== undefined ? e.at : null;
        // Position, NOT e.seq — see the INVARIANT note on projectState.
        steps[step].updated_seq = i + 1;
        break;
      }
      case "step_annotation": {
        const step = canonicalStepName(e.step);
        if (!steps[step]) steps[step] = emptyStepEntry();
        // A null-valued annotation is a tombstone: the key disappears from the
        // projection while the event itself stays in the stream.
        if (e.value === null) delete steps[step][e.key];
        else steps[step][e.key] = e.value;
        break;
      }
      case "step_annotations_cleared": {
        // Rebuild carrying STRUCTURE only. `updated_seq` is structure, not an
        // annotation: dropping it here would wipe the causal axis on every
        // annotation clear (RESET_FROM included).
        const step = canonicalStepName(e.step);
        const entry = steps[step];
        if (entry) {
          steps[step] = {
            status: entry.status,
            updated_at: entry.updated_at,
            updated_seq: entry.updated_seq,
          };
        }
        break;
      }
      case "worktree": {
        if (e.transition === "entered") {
          worktree_entered_at = e.at !== undefined ? e.at : null;
          worktree_exited_at = null;
          if (e.git_branch !== undefined) worktreeBranch = e.git_branch;
          if (e.cwd !== undefined) worktreeCwd = e.cwd;
        } else if (e.transition === "exited") {
          worktree_exited_at = e.at !== undefined ? e.at : null;
        }
        break;
      }
      case "cycle_boundary": {
        worktree_entered_at = null;
        worktree_exited_at = null;
        worktreeBranch = null;
        worktreeCwd = null;
        break;
      }
      case "session_model": {
        // Write-once by contract: the first recording wins.
        if (!session_model) {
          session_model = { id: e.id, source: e.source, recorded_at: e.at !== undefined ? e.at : null };
        }
        break;
      }
      case "complexity_evaluation": {
        complexity_evaluation = {
          level: e.level,
          levels: isWellFormedStepLevels(e.levels) ? Object.assign({}, e.levels) : null,
          signals: Array.isArray(e.signals) ? e.signals.slice() : [],
          // `at` is the canonical event timestamp key. Events appended before the
          // key was unified carry `recorded_at` instead; no migration script ships
          // for them, so the legacy key is absorbed here on the read side.
          recorded_at: e.at !== undefined ? e.at : (e.recorded_at !== undefined ? e.recorded_at : null),
        };
        break;
      }
      case "plan_approval": {
        plan_approvals[e.step] = {
          source: e.source,
          reason: e.reason,
          artifact_sha256: e.artifact_sha256,
          artifact_session_id: e.artifact_session_id,
          artifact_hash_status: e.artifact_hash_status,
          recorded_at: e.at !== undefined ? e.at : null,
        };
        break;
      }
      case "plan_approval_revoked": {
        delete plan_approvals[e.step];
        break;
      }
      case "workflow_aborted": {
        // First-wins and never cleared; an event inside the session-upstream copy is the session-upstream's, not ours.
        const seq = Number.isInteger(e.seq) ? e.seq : i + 1;
        if (!workflow_aborted && seq > copySeq) {
          workflow_aborted = {
            origin: e.origin,
            reason: e.reason,
            downstream_session_id: downstreamSid !== undefined ? downstreamSid : null,
            recorded_at: e.at !== undefined ? e.at : null,
            seq,
          };
        }
        break;
      }
      case "workflow_abort_handover": {
        // Names the session-downstream of an abort-sentinel abort once; origin and reason stay first-wins.
        const seq = Number.isInteger(e.seq) ? e.seq : i + 1;
        if (workflow_aborted && workflow_aborted.downstream_session_id === null && seq > copySeq) {
          workflow_aborted = Object.assign({}, workflow_aborted, { downstream_session_id: downstreamSid });
        }
        break;
      }
      default:
        break;
    }
  }

  const git_branch = worktreeBranch !== null ? worktreeBranch : ctx.git_branch !== undefined ? ctx.git_branch : null;
  const cwd = worktreeCwd !== null ? worktreeCwd : ctx.cwd !== undefined ? ctx.cwd : null;

  // Convenience view: skip_judgment keyed by step name, so callers can read
  // projection.skip_judgment[step] instead of projection.steps[step].skip_judgment.
  const skip_judgment = {};
  for (const step of Object.keys(steps)) {
    const sj = steps[step].skip_judgment;
    if (sj) skip_judgment[step] = sj;
  }

  // Lazy require avoids a cycle: is-bugfix-session → state-io → projection.
  const { isBugfixFromSignals } = require("../is-bugfix-session");

  const out = {
    complexity_evaluation,
    cwd,
    git_branch,
    is_bugfix: isBugfixFromSignals(git_branch, steps.branching_complete && steps.branching_complete.bugfix_signal),
    plan_approvals,
    session_model,
    skip_judgment,
    steps,
    workflow_aborted,
    worktree_entered_at,
    worktree_exited_at,
  };
  const session_wait = require("./session-wait").foldSessionWait(events);
  if (session_wait) out.session_wait = session_wait;
  const release_parts = require("./release-parts-fold").foldReleaseParts(events);
  if (release_parts) out.release_parts = release_parts;
  return out;
}

function refuseWrite(prop) {
  throw new TypeError(
    `workflow state projection is read-only (attempted write to "${String(prop)}"); it is derived from events`
  );
}

// Prototype that refuses the creation of a NEW key. An own non-writable property
// is only silently rejected outside strict mode, so existing keys are guarded by
// throwing setters (below) and unknown keys fall through to this trap.
const REFUSING_PROTO = new Proxy(Object.create(null), {
  set(target, prop) {
    return refuseWrite(prop);
  },
  has() {
    return false;
  },
  get() {
    return undefined;
  },
});

// Make the projection read-only all the way down.
//
// Object.freeze alone is not enough: ~20 pre-#1733 readers write into
// `state.steps`, and outside strict mode a write to a frozen object is a SILENT
// no-op — exactly the failure mode this migration must not introduce. Accessor
// properties with throwing setters fail LOUDLY in both modes while remaining
// ordinary objects, so `structuredClone` still produces the documented mutable
// copy (a Proxy would not be cloneable).
function guardProjection(value) {
  if (!value || typeof value !== "object" || require("./session-wait").isFoldedWait(value)) return value;
  if (Array.isArray(value)) return Object.freeze(value.map(guardProjection));
  const guarded = Object.create(REFUSING_PROTO);
  for (const key of Object.keys(value)) {
    const child = guardProjection(value[key]);
    Object.defineProperty(guarded, key, {
      get: () => child,
      set: () => { refuseWrite(key); },
      enumerable: true,
      configurable: false,
    });
  }
  Object.preventExtensions(guarded);
  return guarded;
}

// Shallow copy of `state` with every derived key removed. What remains is the
// candidate persisted record.
function stripProjection(state) {
  const out = {};
  if (!state || typeof state !== "object") return out;
  for (const key of Object.keys(state)) {
    if (PROJECTION_KEYS.includes(key)) continue;
    out[key] = state[key];
  }
  return out;
}

// The one state view readState and an appendEvents builder both receive: the persisted record
// with `current` and every PROJECTION_KEYS entry spliced in from `projection`. Guarding, legacy
// v1 read defaults and `__projectionSnapshot` stay with the caller.
function composeStateView(state, projection) {
  const out = stripProjection(state);
  out.current = projection;
  for (const key of PROJECTION_KEYS) if (!["release_parts", "session_wait"].includes(key) || hasOwn(projection, key)) out[key] = projection[key];
  return out;
}

// A caller that reassigns a top-level projection key on a state object handed
// out by readState is writing to a derived view; the write would be silently
// discarded, so refuse instead.
function assertProjectionUnmutated(state) {
  const snapshot = state && state.__projectionSnapshot;
  if (!snapshot || typeof snapshot !== "object") return;
  for (const key of PROJECTION_KEYS) {
    if (state[key] !== snapshot[key]) {
      throw new ProjectionMutatedError(
        `workflow state projection key "${key}" was reassigned; the projection is derived from events and cannot be written directly`
      );
    }
  }
}

// Serialize to the exact bytes that belong on disk. Throws before any I/O
// happens when the record carries a key outside the allowlist.
function serializeStateForPersist(state) {
  const stripped = stripProjection(state);
  const unknown = Object.keys(stripped).filter((k) => !PERSISTED_TOP_LEVEL_KEYS.includes(k));
  if (unknown.length > 0) {
    // Name the KEY only — the value may carry session content.
    throw new UnknownStateKeyError(
      `unknown top-level workflow state key(s): ${unknown.sort().join(", ")}`
    );
  }
  // Lazy require avoids a load-time cycle: core.js requires this module at its
  // top level, so a top-level `require("./core")` here would see an empty export.
  const { CURRENT_STATE_VERSION } = require("./core");
  const out = { version: CURRENT_STATE_VERSION };
  for (const key of PERSISTED_TOP_LEVEL_KEYS) {
    if (key === "version" || key === "current") continue;
    if (hasOwn(stripped, key)) out[key] = stripped[key];
  }
  if (!Array.isArray(out.events)) out.events = [];
  out.current = projectState(out);
  // --- BEGIN temporary: retired-downstream-field -> downstream_session_id migration added 2026-11-07 ---
  // deletion-condition: remove once 30 days (STATE_RETENTION_DAYS) have passed since merge and a grep of *.json under the state root and the old state dir for LEGACY_DOWNSTREAM_FIELD's value finds nothing; review by 2027-02-05
  assertNoRetiredDownstreamKey(out);
  // --- END temporary: retired-downstream-field -> downstream_session_id migration ---
  return JSON.stringify(out, null, 2);
}

module.exports = {
  PROJECTION_KEYS,
  PERSISTED_TOP_LEVEL_KEYS,
  UnknownStateKeyError,
  ProjectionMutatedError,
  StreamIntegrityError,
  assertStreamIntegrity,
  projectState,
  guardProjection,
  stripProjection,
  composeStateView,
  assertProjectionUnmutated,
  serializeStateForPersist,
  // --- BEGIN temporary: retired-downstream-field -> downstream_session_id migration added 2026-11-07 ---
  // deletion-condition: remove once 30 days (STATE_RETENTION_DAYS) have passed since merge and a grep of *.json under the state root and the old state dir for LEGACY_DOWNSTREAM_FIELD's value finds nothing; review by 2027-02-05
  eventCarriesRetiredDownstreamField,
  // --- END temporary: retired-downstream-field -> downstream_session_id migration ---
};
