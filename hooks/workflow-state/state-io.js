"use strict";
// Barrel for the workflow state file I/O layer. Dispatch + re-export only —
// all logic lives in ./state-io/*. Consumers import from here, never from a
// submodule directly.

const core = require("./state-io/core");
const reviewTests = require("./state-io/review-tests");
const sessionFields = require("./state-io/session-fields");
const zombieCleanup = require("./state-io/zombie-cleanup");
const skipVerdict = require("./state-io/skip-verdict");
const events = require("./state-io/events");
const intervals = require("./state-io/intervals");
const projection = require("./state-io/projection");
const stateLock = require("./state-io/state-lock");
const stateRoot = require("./state-io/state-root");
const stepContextClass = require("./state-io/step-context-class");

module.exports = {
  VALID_STEPS: core.VALID_STEPS,
  STEP_CONTEXT_CLASS: stepContextClass.STEP_CONTEXT_CLASS,
  CONTEXT_CLASS_VALUES: stepContextClass.CONTEXT_CLASS_VALUES,
  isContextIndependentStep: stepContextClass.isContextIndependentStep,
  TERMINAL_STEPS: core.TERMINAL_STEPS,
  SKIPPABLE_STEPS: core.SKIPPABLE_STEPS,
  VALID_STATUSES: core.VALID_STATUSES,
  isSettledStatus: core.isSettledStatus,
  getStateRoot: stateRoot.getStateRoot,
  getSessionStateDir: stateRoot.getSessionStateDir,
  listStateRoots: stateRoot.listStateRoots,
  assertValidStateSid: stateRoot.assertValidStateSid,
  getStatePath: core.getStatePath,
  assertValidSessionId: core.assertValidSessionId,
  SESSION_ID_VALID_RE: core.SESSION_ID_VALID_RE,
  readState: core.readState,
  readRawState: core.readRawState,
  normalizeStateVersion: core.normalizeStateVersion,
  persistMigratedState: core.persistMigratedState,
  writeState: core.writeState,
  updateTopLevel: core.updateTopLevel,
  createInitialState: core.createInitialState,
  getCurrentContext: core.getCurrentContext,
  resolveWorktreeContext: core.resolveWorktreeContext,
  markStep: core.markStep,
  appendEvents: events.appendEvents,
  composeAppendedState: events.composeAppendedState,
  validateEvent: events.validateEvent,
  EVENT_KINDS: events.EVENT_KINDS,
  PROVENANCE_VALUES: events.PROVENANCE_VALUES,
  GENUINE_PROVENANCE: events.GENUINE_PROVENANCE,
  isGenuineProvenance: events.isGenuineProvenance,
  STEP_ANNOTATION_KEYS: events.STEP_ANNOTATION_KEYS,
  SESSION_WAIT_REFS_MAX: events.SESSION_WAIT_REFS_MAX,
  computeIntervals: intervals.computeIntervals,
  projectState: projection.projectState,
  stripProjection: projection.stripProjection,
  serializeStateForPersist: projection.serializeStateForPersist,
  PROJECTION_KEYS: projection.PROJECTION_KEYS,
  PERSISTED_TOP_LEVEL_KEYS: projection.PERSISTED_TOP_LEVEL_KEYS,
  UnknownStateKeyError: projection.UnknownStateKeyError,
  ProjectionMutatedError: projection.ProjectionMutatedError,
  withStateLock: stateLock.withStateLock,
  StateLockTimeoutError: stateLock.StateLockTimeoutError,
  recordComplexityEvaluation: sessionFields.recordComplexityEvaluation,
  readLastRawComplexityEvent: sessionFields.readLastRawComplexityEvent,
  recordSessionModel: sessionFields.recordSessionModel,
  markReviewTestsComplete: reviewTests.markReviewTestsComplete,
  clearReviewTestsWarnings: reviewTests.clearReviewTestsWarnings,
  clearReviewTestsTerminalMarker: reviewTests.clearReviewTestsTerminalMarker,
  recordReviewTestsUnreviewed: reviewTests.recordReviewTestsUnreviewed,
  clearReviewTestsUnreviewed: reviewTests.clearReviewTestsUnreviewed,
  recordWriteCodeCompletionScope: reviewTests.recordWriteCodeCompletionScope,
  REVIEW_TESTS_REOPEN_REASONS: reviewTests.REVIEW_TESTS_REOPEN_REASONS,
  buildReviewScopeAnnotation: reviewTests.buildReviewScopeAnnotation,
  cleanupZombies: zombieCleanup.cleanupZombies,
  setLastPushedSha: sessionFields.setLastPushedSha,
  clearLastPushedSha: sessionFields.clearLastPushedSha,
  getSkippableSteps: sessionFields.getSkippableSteps,
  recordSkipVerdict: skipVerdict.recordSkipVerdict,
  readSkipVerdict: skipVerdict.readSkipVerdict,
  hasSpeculativeSkipPending: skipVerdict.hasSpeculativeSkipPending,
  recordSessionWorktree: sessionFields.recordSessionWorktree,
  setDeliverableType: sessionFields.setDeliverableType,
  setProjectManagementType: sessionFields.setProjectManagementType,
  setDeliveryProfile: sessionFields.setDeliveryProfile,
  clearDeliveryProfile: sessionFields.clearDeliveryProfile,
};
