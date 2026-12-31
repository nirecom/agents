"use strict";
// hooks/workflow-run-tests/apply-parts.js — merges one run into run_parts and turns what is left open into the
// run_tests annotations (#3115). The hook, the baseline judgment and the user's accept all write what is left
// through residualAnnotations, so the three never disagree on it.

const { readState } = require("../workflow-state");
const { recordParts } = require("./run-parts");
const { mergeParts } = require("./part-merge");
const { currentAccepts, nextAccepts, lastSeq } = require("./accept-record");

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function runTestsEntry(sessionId) {
  const state = readState(sessionId);
  return (state && state.steps && state.steps.run_tests) || null;
}

// partsOf(entry) -> its run_parts, or one part standing for a run recorded without any.
function partsOf(entry) {
  const parts = Array.isArray(entry.run_parts) ? entry.run_parts.filter(isObject) : [];
  if (parts.length > 0) return parts;
  const listed = Array.isArray(entry.unrunnable_tests) ? entry.unrunnable_tests : null;
  const count = Number.isInteger(entry.unrunnable_count) ? entry.unrunnable_count : 0;
  return [{
    seq: 0, selection: "full", failing: Array.isArray(entry.failing_tests) ? entry.failing_tests : [],
    exits: isObject(entry.failing_test_exits) ? entry.failing_test_exits : {},
    hits: Number.isInteger(entry.hit_count) ? entry.hit_count : 0, hit_summary: Array.isArray(entry.hit_summary) ? entry.hit_summary : [],
    unrunnable: count, unrunnable_tests: listed !== null && listed.length === count ? listed : null,
  }];
}

// residualOf(entry, accepts) -> the merged values and open factors of a recorded entry under these accepts.
const residualOf = (entry, accepts) => mergeParts(partsOf(entry), accepts);
const lastSeqOf = (entry) => lastSeq(partsOf(entry));

const orNull = (list) => (list.length > 0 ? list : null);

// The annotations of what is left open. A field is absent when the run could not compute it.
function residualAnnotations(r) {
  return {
    failing_tests: r.failingTests,
    failing_test_exits: r.failingExits === undefined ? null : r.failingExits,
    hit_count: r.hitCount,
    hit_summary: r.hitCount === null ? null : r.hitSummary,
    unrunnable_count: r.unrunnableCount,
    ...(r.unrunnableTests === undefined ? {} : { unrunnable_tests: orNull(r.unrunnableTests) }),
    ...(r.factors === undefined ? {} : { run_parts_open: orNull(r.factors) }),
  };
}

// The merge could not run: the earlier failures stay on this record so none is dropped (#3063); the open
// factors and UNRUNNABLE tests stay because nothing is written over them.
function keepPreviousFailures(base, prev) {
  const before = Array.isArray(prev.failing_tests) ? prev.failing_tests : [];
  if (before.length === 0) return;
  const own = Array.isArray(base.failingTests) ? base.failingTests : [];
  base.failingTests = [...new Set(before.concat(own))].sort();
  base.failingExits = Object.assign({}, isObject(prev.failing_test_exits) ? prev.failing_test_exits : {}, base.failingExits || {});
}

// A value this run could not read stays null unless an earlier part has something to say.
function mergedValues(base, merged) {
  const { failingTests, failingExits, hitCount, unrunnableCount } = merged;
  return {
    ...merged,
    failingTests: base.failingTests === null && failingTests.length === 0 ? null : failingTests,
    failingExits: base.failingExits === null && Object.keys(failingExits).length === 0 ? null : failingExits,
    hitCount: base.hitCount === null && hitCount === 0 ? null : hitCount,
    unrunnableCount: base.unrunnableCount === null && unrunnableCount === 0 ? null : unrunnableCount,
  };
}

// UNRUNNABLE tests are all this run left, each one named: with nothing open they are all accepted.
const settledUnrunnable = (base, element) => base.runOutcome === "unrunnable" && element.late !== true
  && Array.isArray(element.unrunnable_tests) && element.unrunnable_tests.length > 0;

// Every selected test was SKIP: exit 77 with nothing failed, UNRUNNABLE or hit, and no word against it.
function skippedAll(base, input, trusted) {
  const c = base.contract;
  // The worker's own `skip` word is vetoed like any word other than pass, so that veto says nothing against it.
  const noWord = (input.workerStatus === undefined || input.workerStatus === null) && input.vetoed !== true;
  return trusted && (noWord || input.workerStatus === "skip") && base.exitCode === 77 && c.skip > 0 && c.skip === c.executed
    && c.unrunnable === 0 && base.hitCount === 0;
}

// Adds this run to run_parts and puts the merged failing / hit / unrunnable values on base.
// -> { open, coversUnrunnable, unchanged }: open when anything is left or the merge threw; unchanged when a
// late run added nothing that is not accepted.
function applyRunParts(base, part, input, green) {
  if (base.contract === null) return { open: false };
  const c = base.contract;
  // A readable current-shape contract; a worker's failure word vetoes green, not the counts.
  const trusted = base.hitCount !== null && c.shape === "current" && input.workerStatus !== "timeout";
  let prev = {};
  try {
    prev = runTestsEntry(base.sessionId) || {};
    const accepts = currentAccepts(prev);
    const got = recordParts({
      sessionId: base.sessionId,
      part,
      accepted: accepts.list.filter((a) => a.path !== null).map((a) => a.path),
      run: {
        trusted,
        contract: c,
        failing: trusted && c.fail === 0 ? [] : base.failingTests,
        exits: base.failingExits,
        hitCount: base.hitCount,
        hitSummary: base.hitSummary,
        unrunnable: base.unrunnableCount,
        green,
      },
    });
    const list = nextAccepts(accepts.list, got);
    const merged = mergeParts(got.runParts, list);
    base.runParts = got.runParts;
    // An emptied list is written too, or an accept in the per-run form would be converted once more.
    if (accepts.present || accepts.list.length > 0) base.accepts = list;
    const was = mergeParts(Array.isArray(prev.run_parts) ? prev.run_parts.filter(isObject) : [], accepts.list);
    Object.assign(base, mergedValues(base, merged));
    // A verdict the parts cannot hold, such as a failure word beside green counts, is never "nothing added".
    const told = green || base.runOutcome === "unrunnable" || got.element.failing.length > 0 || skippedAll(base, input, trusted);
    return {
      open: merged.open,
      coversUnrunnable: !merged.open && settledUnrunnable(base, got.element),
      unchanged: got.element.late === true && told && !prev.dispatch_unsettled && JSON.stringify(was.factors) === JSON.stringify(merged.factors),
    };
  } catch (e) {
    // fail-closed: run_parts untouched, run_tests held open by run-parts-open
    process.stderr.write(`[run_tests] run_parts merge failed, run held open: ${e && e.message ? e.message : e}\n`);
    keepPreviousFailures(base, prev);
    return { open: true };
  }
}

module.exports = { applyRunParts, residualOf, residualAnnotations, lastSeqOf, partsOf, runTestsEntry };
