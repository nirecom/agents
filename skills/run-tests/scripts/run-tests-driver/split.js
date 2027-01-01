"use strict";
// A selection over the limits of one dispatch is cut into parts that run one after the other (#3331): what is
// recorded as not run yet, which part comes next, and which status stands for all of them.
// The unrun record: docs/architecture/claude-code/test-result-contract/partial-rerun.md.

const fs = require("node:fs");
const path = require("node:path");
const F = require("../../../../bin/lib/skill-driver/frame");
const { splitByLimits } = require("../../../../bin/worker-dispatch/array-limits");
const { workers } = require("../../../../hooks/lib/worker-dispatch-registry");
const { readState } = require("../../../../hooks/workflow-state/state-io");
const { listUnconsumed } = require("../../../../hooks/workflow-state/dispatch-settlement");
const { normalizeTestPath } = require("../../../../hooks/workflow-run-tests/failing-list");
const { dispatchUnsettledMessage } = require("../../../../hooks/workflow-run-tests/demotion");
const { recordUnrun } = require("../../../../hooks/workflow-run-tests/record-run");
const { currentAccepts } = require("../../../../hooks/workflow-run-tests/accept-record");
const { residualOf } = require("../../../../hooks/workflow-run-tests/apply-parts");

const { line, blocked, need } = F;
const WORKER = "test-runner";
const LIMITS = workers[WORKER].payloadSpec.test_args;
const PATH_SHOWN_MAX = 200;
const NO_OUTCOME = ["absent", "untrusted", "scan-failed"];
const WORST_FIRST = ["runner-error", "timeout", "fail", "unrunnable"];

const shown = (p) => (p.length > PATH_SHOWN_MAX ? `${p.slice(0, PATH_SHOWN_MAX)}...` : p);

// An unreadable state reads as nothing recorded, so that a selection that is not split never stops on it.
function entryOf(sid) {
  try {
    return readState(sid)?.steps?.run_tests || {};
  } catch {
    return {};
  }
}
const partsOf = (sid) => entryOf(sid).run_parts || [];
const recordOf = (sid) => partsOf(sid).find((e) => e.kind === "unrun");
const unrunTests = (sid) => recordOf(sid)?.tests || [];

function cut(tests) {
  const { groups, tooLong } = splitByLimits(tests, LIMITS);
  need(tooLong === undefined, `one test path is over the limit of ${LIMITS.maxCommandLineChars} command-line characters by itself: ${shown(String(tooLong))}`);
  return groups;
}

// holdUnsettled(c): a dispatch that settles after the next one started would take away what that one proves.
function holdUnsettled(c) {
  const { stems, reason } = listUnconsumed({ sessionId: c.sid, worker: WORKER });
  need(!reason, `the earlier dispatches cannot be seen (${reason}); repeat the same --at with the same arguments once they can`);
  const flying = stems.filter((d) => !d.abandoned).map((d) => d.stem);
  need(flying.length === 0, `${dispatchUnsettledMessage(flying).detail} Wait for that, then repeat the same --at with the same arguments.`);
}

function record(c, root, tests, mode) {
  let id;
  try {
    id = recordUnrun({ sessionId: c.sid, root, tests, mode });
  } catch (e) {
    return blocked(`the tests to run cannot be recorded, so nothing was dispatched: ${e.message}`);
  }
  need(recordOf(c.sid)?.id === id, "the record of the tests to run was not kept, so nothing was dispatched; repeat the same --at with the same arguments");
  return id;
}

// plan(c, root, tests, mode) -> {id, parts} with the tests recorded, or null when one dispatch holds them all and
// nothing needs a record. mode "replace": a new selection, which also takes the place of an open record; "add": a rerun.
function plan(c, root, tests, mode) {
  if (cut(tests).length === 1 && (mode === "add" || unrunTests(c.sid).length === 0)) return null;
  holdUnsettled(c);
  const list = [...new Set(tests.map((p) => normalizeTestPath(p, root)
    ?? blocked(`only a test file under tests/ can be recorded for a split run, and this is none: ${shown(p)}`)))];
  const parts = cut(list);
  return { id: record(c, root, list, mode), parts };
}

const hasRest = (sp) => sp.at < sp.parts.length - 1;
const isValid = (c, sp) => recordOf(c.sid)?.id === sp.id;

// next(c, sp) -> {at, tests} of the next part with tests that still never ran, or null.
function next(c, sp) {
  const open = unrunTests(c.sid);
  for (let at = sp.at + 1; at < sp.parts.length; at += 1) {
    const tests = sp.parts[at].filter((p) => open.includes(p));
    if (tests.length > 0) return { at, tests };
  }
  return null;
}

const lineOf = (sp) => line("SPLIT", `part ${sp.at + 1} of ${sp.parts.length}, ${sp.sent.length} tests`);

// verdict(statuses) -> the one status that stands for all parts; a part that was passed over has none.
function verdict(statuses) {
  const ran = statuses.filter(Boolean);
  return ran.find((s) => NO_OUTCOME.includes(s)) || WORST_FIRST.find((s) => ran.includes(s)) || ran.at(-1);
}

// needsList(c, s) -> true when repeating the last dispatch would leave out tests that are open.
const needsList = (c, s) => s.cut === true || unrunTests(c.sid).length > 0;

function hasOpen(c) {
  const entry = entryOf(c.sid);
  return residualOf(entry, currentAccepts(entry).list).factors.length > 0;
}

// passedTest(c, s) -> a test that passed in a recorded run and still exists, or undefined.
const passedTest = (c, s) => partsOf(c.sid).flatMap((e) => e.passed || []).find((p) => fs.existsSync(path.join(s.cwd, p)));

module.exports = { NO_OUTCOME, holdUnsettled, plan, unrunTests, hasRest, isValid, next, lineOf, verdict, needsList, hasOpen, passedTest };
