"use strict";
// Core state file I/O: step vocabulary, path resolution, read/write, and markStep.
// Entrypoint-private to state-io.js.
//
// Since #1733 the state file is an append-only event stream: `events` is the
// only source of truth (CPR-SSOT) and every derived view is folded from it by
// projection.js. `markStep` is a thin appender; nothing rewrites history.

const fs = require("fs");
const path = require("path");
const { withStateLock, assertLockOwned } = require("./state-lock");
const { getSessionStateDir } = require("./state-root");
const { renameWithRetry } = require("./rename-retry");
const { getCurrentContext, resolveWorktreeContext } = require("./core/context");
const {
  projectState,
  guardProjection,
  stripProjection,
  composeStateView,
  assertProjectionUnmutated,
  serializeStateForPersist,
  assertStreamIntegrity,
} = require("./projection");

const { stepNames } = require("../step-table");

// Derived from the step table (#2527, SSOT): the order and membership live there.
const VALID_STEPS = stepNames();
// SSOT for "the session is over". Anything appended after a terminal step is
// out-of-band bookkeeping and closes no interval (see intervals.js).
const TERMINAL_STEPS = ["final_report"];
// run_tests (#1644) is skippable ONLY through a docs-only-verified door: both
// write sides (not-needed-handlers.js and mark-step-handler.js) check
// isDocsOnlyStaged fail-closed before recording it.
// write_code (#1665) is deliberately absent: the implementation body itself has
// no "not needed" door — a session that changes nothing never reaches it.
const SKIPPABLE_STEPS = ["clarify_intent", "research", "outline", "detail", "write_tests", "review_tests", "run_tests", "review_security", "review_docs", "cleanup"];
const VALID_STATUSES = ["pending", "in_progress", "complete", "skipped"];

// "settled" = the step needs no further action: it is either done ("complete")
// or deliberately opted out of ("skipped"). "pending" and "in_progress" are NOT
// settled — "in_progress" is deliberately excluded because the step is still
// running and further action is expected.
const SETTLED_STATUSES = Object.freeze(["complete", "skipped"]);
function isSettledStatus(status) {
  return SETTLED_STATUSES.indexOf(status) !== -1;
}

// SSOT for sessionId validation (defense-in-depth against path traversal).
// Real session IDs — UUIDs (hex+hyphen), YYYYMMDD-HHMMSS fallbacks (digit+hyphen),
// and test sids ("test-sid-bash-9", "20260509-bundle-a") — all match this regex,
// so legitimate use is never broken. Rejects path separators, "..", and the like.
const SESSION_ID_VALID_RE = /^[A-Za-z0-9_-]+$/;

// Throws on an invalid sessionId. Used by path-building callers where an
// unvalidated sessionId is a caller bug (path traversal), not a recoverable state.
function assertValidSessionId(sessionId) {
  if (typeof sessionId !== "string" || !SESSION_ID_VALID_RE.test(sessionId)) {
    throw new Error(`Invalid sessionId: ${JSON.stringify(sessionId)}`);
  }
}

function getStatePath(sessionId) {
  assertValidSessionId(sessionId);
  return path.join(getSessionStateDir(sessionId), sessionId + ".json");
}

// The schema version THIS release writes. SSOT for the single fact "the newest
// on-disk form this code knows how to produce" (CPR-SSOT): createInitialState
// and serializeStateForPersist both stamp it, and MAX_KNOWN_STATE_VERSION is
// derived from it rather than restated. A per-stage migration output version
// (e.g. `{ version: 2 }` in migrations/v1-to-v2.js) is a DIFFERENT fact — that
// stage's own output form — and must stay a literal there.
//
// v3 / v4 / v5 each declare a schema change: see migrations/v{N-1}-to-v{N}.js.
const CURRENT_STATE_VERSION = 5;

// The highest `version` this release can read and write. A file above it was
// written by a newer release and is opaque here.
const MAX_KNOWN_STATE_VERSION = CURRENT_STATE_VERSION;

// Thrown by readRawState when the file EXISTS but its bytes are not valid
// JSON. Distinct from "no file" (readRawState returns null for that): a
// missing file is nothing to protect, but a corrupt one is the only forensic
// record of whatever produced it, and every writer must refuse to touch it
// rather than silently replacing it with a fresh initial state (X9 in
// tests/hooks/feature-1733-state-event-stream/robustness.sh).
class CorruptStateFileError extends Error {
  constructor(message) {
    super(message);
    this.name = "CorruptStateFileError";
  }
}

// Thrown by normalizeStateVersion when a file's `version` is higher than this
// release understands. Such a file was written by a newer release (possibly a
// concurrent session on the same machine after an upgrade) and must never be
// downgraded in place — that would silently drop whatever the newer schema
// added (X10 in tests/hooks/feature-1733-state-event-stream/robustness.sh).
class FutureSchemaVersionError extends Error {
  constructor(version) {
    super(`state file has schema version ${version}, newer than this release understands (max known ${MAX_KNOWN_STATE_VERSION})`);
    this.name = "FutureSchemaVersionError";
  }
}

// Raw JSON read without migration or projection. Callers that need to
// distinguish "synthesized by readState" from "genuinely written" use this (#1681).
//
// Returns null when the file does not exist (or is otherwise unreadable) —
// there is nothing to protect. THROWS CorruptStateFileError when the file
// exists but its bytes do not parse as JSON: that is evidence, not absence,
// and every caller must fail closed on it rather than treating it as "no
// state yet".
function readRawState(sessionId) {
  // Resolve OUTSIDE the try: assertValidSessionId rejecting a traversal-shaped id
  // is a caller bug, and swallowing it here would report it as "no state yet".
  const statePath = getStatePath(sessionId);
  let raw;
  try {
    raw = fs.readFileSync(statePath, "utf8");
  } catch (e) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new CorruptStateFileError(`state file for session is not valid JSON`);
  }
}

// Bring any historical on-disk shape up to the current schema, in memory.
// Pure: `rawState` is never mutated and no file is touched. Throws
// FutureSchemaVersionError for a version this release does not know how to
// read — never migrated, never guessed at.
function normalizeStateVersion(rawState) {
  if (!rawState || typeof rawState !== "object" || Array.isArray(rawState)) return rawState;
  if (rawState.version === 5) return rawState;
  if (typeof rawState.version === "number" && rawState.version > MAX_KNOWN_STATE_VERSION) {
    throw new FutureSchemaVersionError(rawState.version);
  }
  // `version` was added after the first releases: a file with no marker at all
  // (or a number below the current one) is v1 by content, so dispatch on
  // "is it vN", never on "is it v1". The stages chain — a v1 file runs through
  // every stage in order, a v3 file joins at the stage that raises it.
  const { migrateV1ToV2, migrateV2ToV3, migrateV3ToV4, migrateV4ToV5 } = require("./migrations");
  if (rawState.version === 4) return migrateV4ToV5(rawState);
  if (rawState.version === 3) return migrateV4ToV5(migrateV3ToV4(rawState));
  if (rawState.version === 2) return migrateV4ToV5(migrateV3ToV4(migrateV2ToV3(rawState)));
  return migrateV4ToV5(migrateV3ToV4(migrateV2ToV3(migrateV1ToV2(rawState))));
}

// --- BEGIN temporary: pre-workflow_init v1 sessions → v2 read defaults migration ---
// A v1 file predating a step has NO entry for it; pre-#1733 readers backfilled
// a status for exactly three such steps. That is a READ-TIME default, not
// history (the stream records what a session did), so it is applied to the
// PROJECTION of a v1-on-disk record, keyed on the key's absence — never by
// fabricating step_status events (K-f in
// tests/hooks/feature-1733-state-event-stream/migration-annotations.sh).
// SCOPE: frozen at those three v1-only steps; write_code/review_docs absence is
// a schema-version concern (migrations/v2-to-v3 & v3-to-v4), not a read default.
// Mutates `projection.steps` in place; must run BEFORE guardProjection.
function applyLegacyV1ReadDefaults(rawState, projection) {
  // Keyed on "was v1 on disk": v1 predates the `version` field entirely, so any
  // numeric version (2, 3, ...) is out of scope here.
  if (!rawState || rawState.version >= 2) return projection;
  const legacy = rawState.steps;
  if (!legacy || typeof legacy !== "object" || Array.isArray(legacy)) return projection;
  const steps = projection && projection.steps;
  if (!steps) return projection;

  const setStatus = (step, status) => {
    // Third hand-built step-entry site: its key set must match
    // projection.js emptyStepEntry() exactly (CPR-ORTH; pinned by
    // tests/hooks/feature-1665-seq-cascade/b-entry-shape-parity.sh).
    if (!steps[step]) steps[step] = { status: "pending", updated_at: null, updated_seq: null };
    steps[step].status = status;
  };

  const ci = legacy.clarify_intent;
  const ciDone = ci && (ci.status === "complete" || ci.status === "skipped");
  // Sessions predating workflow_init (#1039) were already past routing unless
  // clarify_intent was still in flight at upgrade time.
  if (!legacy.workflow_init) setStatus("workflow_init", (!ci || ciDone) ? "complete" : "pending");
  // Sessions predating clarify_intent / branching_complete never had the step to
  // run, so it cannot be pending against them.
  if (!ci) setStatus("clarify_intent", "complete");
  if (!legacy.branching_complete && !legacy.branching_decision) {
    setStatus("branching_complete", "complete");
  }
  return projection;
}
// --- END temporary: pre-workflow_init v1 sessions → v2 read defaults migration ---

// readState(sessionId) -> persisted record + derived projection, or null.
// FAIL-OPEN: a corrupt/unreadable file yields null, never throws. READ-ONLY: a
// v1 file is normalized in memory but NEVER written back here (the workflow dir
// is shared; a foreign v1 file may belong to an older-release session). Bringing
// a file forward is a WRITER's job — writeState/updateTopLevel/appendEvents
// normalize under the lock. The projection is deep-frozen and exposed three ways
// for pre-#1733 callers: `state.current`, spliced PROJECTION_KEYS, and the
// non-enumerable `__projectionSnapshot` writeState uses to catch a derived write.
function readState(sessionId) {
  let rawState;
  try {
    rawState = readRawState(sessionId);
  } catch (e) {
    // CorruptStateFileError (or anything else): fail open, touch nothing.
    return null;
  }
  if (!rawState || typeof rawState !== "object" || Array.isArray(rawState)) return null;

  let state;
  try {
    state = normalizeStateVersion(rawState);
  } catch (e) {
    return null;
  }
  if (!state || typeof state !== "object" || !Array.isArray(state.events)) return null;

  let projection;
  try {
    assertStreamIntegrity(state.events);
    projection = guardProjection(applyLegacyV1ReadDefaults(rawState, projectState(state)));
  } catch (e) {
    return null;
  }

  const out = composeStateView(state, projection);
  Object.defineProperty(out, "__projectionSnapshot", {
    value: projection,
    enumerable: false,
    writable: false,
    configurable: true,
  });

  return out;
}

// Rewrite an on-disk legacy file in its current-version form. Idempotent, and fails open when
// the lock cannot be taken — a state file that is being written right now is
// already being brought forward by whoever holds the lock.
function persistMigratedState(sessionId) {
  try {
    return withStateLock(sessionId, () => {
      const raw = readRawState(sessionId);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
      // Re-checked INSIDE the lock: a concurrent migrator may have won the race,
      // and re-migrating already-current data would clobber events appended since.
      // The test is "is it ALREADY the newest form", so it tracks
      // CURRENT_STATE_VERSION — a v2 file is now itself a migration subject.
      if (raw.version === CURRENT_STATE_VERSION) return false;
      const state = normalizeStateVersion(raw);
      if (!state || !Array.isArray(state.events)) return false;
      writeStateLocked(sessionId, state);
      return true;
    });
  } catch (e) {
    return false;
  }
}

let tmpCounter = 0;

// Persist `state` atomically. MUST be called with the state lock held.
// The temp file name carries pid + a per-process counter so two processes
// cannot collide on it — and so a stray hand-written `<sid>.json.tmp` is never
// touched.
function writeStateLocked(sessionId, state) {
  // Serialize FIRST: an unknown key or an unserializable value must abort
  // before a single byte is written.
  const json = serializeStateForPersist(state);
  const filePath = getStatePath(sessionId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  tmpCounter += 1;
  const tmpPath = `${filePath}.${process.pid}.${tmpCounter}.tmp`;
  try {
    // flag "wx" (O_CREAT|O_EXCL) so a symlink planted at the predictable tmp path
    // fails with EEXIST instead of being followed — same discipline as state-lock.
    try {
      fs.writeFileSync(tmpPath, json, { encoding: "utf8", flag: "wx" });
    } catch (e) {
      if (e && e.code === "EEXIST") {
        fs.unlinkSync(tmpPath);
        fs.writeFileSync(tmpPath, json, { encoding: "utf8", flag: "wx" });
      } else {
        throw e;
      }
    }
    // A holder that lost its lock past STALE_MS must not overwrite its successor's state (#3119);
    // checked before every rename attempt, since the EPERM retry can outlast the lock.
    renameWithRetry(tmpPath, filePath, { beforeAttempt: () => assertLockOwned(sessionId) });
  } catch (e) {
    try {
      fs.unlinkSync(tmpPath);
    } catch (e2) {
      /* nothing to clean up */
    }
    throw e;
  }
}

// writeState(sessionId, state, opts):
//   opts.sanctioned : one of completion-approval.SANCTIONED_SOURCES. Bypasses the
//                     approval invariant and stamps an audit record instead.
//   opts.reason     : free text recorded on a stamped audit record.
//   opts.deadlineAt : absolute ms bounding the lock wait.
//
// Failure contract: readState stays FAIL-OPEN, but writeState is FAIL-CLOSED —
// a mutated projection, an unknown top-level key, or an unapproved completion of
// a gated step all throw with ZERO bytes changed.
function writeState(sessionId, state, opts = {}) {
  assertProjectionUnmutated(state);
  // Lazy require avoids a circular dependency: completion-approval → state-io.
  require("../completion-approval").applyCompletionBoundaryInvariant(sessionId, state, opts);
  return withStateLock(sessionId, () => {
    const record = stripProjection(state);
    // `events` is append-only and owned by appendEvents. A caller that read the
    // state before taking the lock may hold a stale stream, so the on-disk one
    // always wins — otherwise a concurrent append would be lost.
    const disk = readRawState(sessionId);
    if (disk && typeof disk === "object" && !Array.isArray(disk)) {
      const norm = normalizeStateVersion(disk);
      if (norm && Array.isArray(norm.events)) record.events = norm.events;
    }
    writeStateLocked(sessionId, record);
  }, { deadlineAt: opts.deadlineAt });
}

// updateTopLevel(sessionId, patchFn): read-modify-write of the non-derived top
// level under the lock. `patchFn` receives the persisted record only — writing
// a derived key on it is a no-op, writing an unlisted key throws. opts.timeoutMs bounds the lock wait.
function updateTopLevel(sessionId, patchFn, opts = {}) {
  return withStateLock(sessionId, () => {
    const raw = readRawState(sessionId);
    let state = raw && typeof raw === "object" && !Array.isArray(raw) ? normalizeStateVersion(raw) : null;
    if (!state || typeof state !== "object") state = createInitialState(sessionId, getCurrentContext());
    if (!Array.isArray(state.events)) state.events = [];
    const record = stripProjection(state);
    patchFn(record);
    writeStateLocked(sessionId, record);
    return record;
  }, { timeoutMs: opts.timeoutMs });
}

function createInitialState(sessionId, ctx) {
  return {
    version: CURRENT_STATE_VERSION,
    session_id: sessionId,
    created_at: new Date().toISOString(),
    // The context the session STARTED in. Later movement is recorded as
    // worktree events, so this field never changes after init (CPR-SC).
    session_start_context: {
      cwd: ctx && typeof ctx.cwd === "string" ? ctx.cwd : null,
      git_branch: ctx && ctx.git_branch !== undefined ? ctx.git_branch : null,
      // #929: the transcript JSONL path the session started with, so the
      // supervisor engines can build their prompt from the real transcript
      // even when no --transcript arg is threaded. Non-string → null.
      transcript_path: ctx && typeof ctx.transcript_path === "string" ? ctx.transcript_path : null,
    },
    deliverable_type: "wf-code",
    events: [],
  };
}

// getCurrentContext / resolveWorktreeContext: moved to ./core/context.js
// (file-split.md) — re-exported below for state-io.js barrel compatibility.

// markStep(sessionId, stepName, status, extraFields, opts)
// Signature preserved from the pre-#1733 keyed-map implementation; the body is
// now a single append. Each extra field becomes its own step_annotation event,
// so a later annotation never has to rewrite the status record.
function markStep(sessionId, stepName, status, extraFields = {}, opts = {}) {
  const { appendEvents, RESERVED_ANNOTATION_KEYS } = require("./events");
  const provenance = typeof opts.provenance === "string" ? opts.provenance : "observed";
  const origin = typeof opts.origin === "string" ? opts.origin : "mark-step";
  const events = [{ kind: "step_status", step: stepName, status, provenance, origin }];
  if (extraFields && typeof extraFields === "object") {
    for (const key of Object.keys(extraFields)) {
      // Structure keys are never annotations. Silently skipped rather than
      // thrown: callers pass whole entry-shaped objects here, and the
      // `started_at` precedent (retired with #1640) already set that contract.
      if (RESERVED_ANNOTATION_KEYS.includes(key)) continue;
      events.push({
        kind: "step_annotation",
        step: stepName,
        key,
        value: extraFields[key] === undefined ? null : extraFields[key],
        provenance,
        origin,
      });
    }
  }
  // opts.reentry {cause, prefix, origin?}: a pending of a reentering step also records its step_reentry
  // (#3143, #3038: complete, or a review row in the current window — read by this session's sid).
  appendEvents(sessionId, opts.reentry
    ? require("../reentry/record").withReentry(events, Object.assign({ sid: sessionId }, opts.reentry))
    : events, opts);
}

module.exports = {
  VALID_STEPS,
  TERMINAL_STEPS,
  SKIPPABLE_STEPS,
  VALID_STATUSES,
  CURRENT_STATE_VERSION,
  MAX_KNOWN_STATE_VERSION,
  CorruptStateFileError,
  FutureSchemaVersionError,
  isSettledStatus,
  SESSION_ID_VALID_RE,
  assertValidSessionId,
  getStatePath,
  readState,
  readRawState,
  normalizeStateVersion,
  persistMigratedState,
  writeState,
  writeStateLocked,
  updateTopLevel,
  createInitialState,
  getCurrentContext,
  resolveWorktreeContext,
  markStep,
};
