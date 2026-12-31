"use strict";
// Tests: hooks/workflow-run-tests/run-parts.js
// Tags: TL2, hooks, run-tests, run-parts, fail-closed, scope:issue-specific
// T-D3a-g, T-D3i: run-all options are read like tests/run-all.sh reads them (--lanes and
// --all keep a run full or proven); an unknown part stays in the merge window and holds
// run_tests open even after its listed failures close; a merge that throws fails closed.

const F = require("../../lib/run-tests-outcome-fixture");
const D = require("../feature-2688-run-parts/drive");
const K = require("./kit");
const { check, eq } = F;
const { A, B } = D;

const OPEN = "(run-parts-open)";
const lastSelection = (sid) => {
  const s = D.selections(sid);
  return s === null || s.length === 0 ? null : s[s.length - 1];
};

// One dispatch, ingested by a non-test hook call; returns the hook stdout.
function dispatchOut(sid, cwd, seq, testArgs, contract, failing, opts, extra) {
  const stem = F.placeOutcome(sid, Object.assign({ seq, cwd, testArgs, contract, failing: failing || [] }, extra));
  const r = K.poke(sid, opts);
  if (!F.isIngested(sid, stem)) throw new Error(`fixture: ${stem} was not ingested`);
  return r;
}

const notComplete = (sid) => () => {
  const s = F.runTests(sid).status;
  return s !== "complete" ? null : "run_tests is complete";
};
const hasOpen = (out) => () => (out.includes(OPEN) ? null : `stdout lacks ${OPEN}: ${out}`);
const failingHas = (sid, p) => () => {
  const f = D.failing(sid);
  return Array.isArray(f) && f.includes(p) ? null : `failing_tests=${F.show(f)}`;
};

function unknownHoldSurvivesProvenRerun() {
  const cwd = D.repo();
  const sid = K.session("d3a");
  dispatchOut(sid, cwd, 1, ["tests/hooks"], { pass: 2, fail: 1 }, [A]);
  const r = dispatchOut(sid, cwd, 2, [A, B], { pass: 2 });
  check("T-D3a: the proven rerun closes the listed failure (#3115)", () => eq(D.failing(sid) || [], [], "failing_tests"));
  check("T-D3a: run_tests is not complete", notComplete(sid));
  check("T-D3a: the hook reports run-parts-open", hasOpen(r.stdout));
}

function unknownPassKeepsFullFailure() {
  const cwd = D.repo();
  const sid = K.session("d3b");
  dispatchOut(sid, cwd, 1, [], { pass: 2, fail: 1 }, [A]);
  const r = dispatchOut(sid, cwd, 2, ["tests/hooks"], { pass: 3 });
  check("T-D3b: the full run's failure survives an unknown green part", failingHas(sid, A));
  check("T-D3b: run_tests is not complete", notComplete(sid));
  check("T-D3b: the hook reports run-parts-open", hasOpen(r.stdout));
}

function fullRunAfterUnknownCompletes() {
  const cwd = D.repo();
  const sid = K.session("d3c");
  dispatchOut(sid, cwd, 1, [], { pass: 2, fail: 1 }, [A]);
  dispatchOut(sid, cwd, 2, ["tests/hooks"], { pass: 3 });
  dispatchOut(sid, cwd, 3, [], { pass: 3 });
  check("T-D3c: a full green run rebuilds run_parts to itself", () => eq(D.selections(sid), ["full"], "run_parts selections"));
  check("T-D3c: run_tests is complete", () => eq(F.runTests(sid).status, "complete", "status"));
}

function loneUnknownPassStaysOpen() {
  const cwd = D.repo();
  const sid = K.session("d3d");
  const r = dispatchOut(sid, cwd, 1, ["tests/hooks"], { pass: 3 });
  check("T-D3d: a lone unknown green part is recorded as unknown", () => eq(lastSelection(sid), "unknown", "selection"));
  check("T-D3d: run_tests is not complete", notComplete(sid));
  check("T-D3d: the hook reports run-parts-open", hasOpen(r.stdout));
}

function lanesOnlyRunIsFull() {
  const cwd = D.repo();
  const sid = K.session("d3e");
  dispatchOut(sid, cwd, 1, ["--lanes", "1"], { pass: 3 });
  check("T-D3e: a --lanes 1 run is the full selection", () => eq(lastSelection(sid), "full", "selection"));
  check("T-D3e: run_tests is complete", () => eq(F.runTests(sid).status, "complete", "status"));
}

function lanesWithPathIsProven() {
  const cwd = D.repo();
  const sid = K.session("d3f");
  dispatchOut(sid, cwd, 1, [], { pass: 2, fail: 1 }, [A]);
  dispatchOut(sid, cwd, 2, ["--lanes", "1", A], { pass: 1 });
  check("T-D3f: a --lanes 1 <path> run proves the path selection", () => eq(lastSelection(sid), [A], "selection"));
  check("T-D3f: the merge clears the rerun path", () => eq(D.failing(sid) || [], [], "failing_tests"));
  check("T-D3f: run_tests is complete", () => eq(F.runTests(sid).status, "complete", "status"));
}

const UNPROVABLE = [["--deadline", "60"], ["--print-plan"], ["--lanes"], ["--bogus"], ["--all", "--deadline", "60"], ["--all", "--print-plan"]];

function unprovableOptionsAreUnknown() {
  const cwd = D.repo();
  for (const args of UNPROVABLE) {
    const sid = K.session("d3g");
    const r = dispatchOut(sid, cwd, 1, args, { pass: 3 });
    const what = JSON.stringify(args);
    check(`T-D3g: ${what} is unknown`, () => eq(lastSelection(sid), "unknown", "selection"));
    check(`T-D3g: ${what} green run does not complete run_tests`, notComplete(sid));
    check(`T-D3g: ${what} reports run-parts-open`, hasOpen(r.stdout));
  }
}

// selectionFromArgs unit rows: both verdicts of the classifier, plus the parser's stop rules.
function optionTableRows() {
  const cwd = D.repo();
  const pick = K.runParts().selectionFromArgs;
  const rows = [
    [[], "full"], [[A, B], [A, B]], [["tests/hooks"], "unknown"],
    [["--lanes", "4"], "full"], [["--lanes=4"], "full"], [["--all", A], "full"], [["--all", "--lanes", "2"], "full"],
    [["--lanes", "1", "--all"], "full"], [["--lanes", "2", "--lanes=3", A], [A]], [["--", A], [A]],
    [[A, "--lanes", "1"], "unknown"], [["--", "--lanes"], "unknown"], [["--lanes"], "unknown"],
    [["--deadline=30"], "unknown"], [["--print-plan", "--all"], "unknown"],
    // --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
    // deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
    [["-j", "2"], "unknown"], [["--jobs", "2", A], "unknown"], [["--jobs=4"], "unknown"],
    // --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
  ];
  for (const [args, want] of rows) {
    check(`T-D3e: selectionFromArgs(${JSON.stringify(args)}) is ${JSON.stringify(want)}`, () => eq(pick(args, cwd), want, "selection"));
  }
}

function mergeExceptionFailsClosed() {
  const cwd = D.repo();
  const sid = K.session("d3i");
  const lacking = [{ path: D.C, missing: "pwsh" }];
  // A directory selection is unproven, so the failure, the UNRUNNABLE and the unknown are three factors.
  dispatchOut(sid, cwd, 1, ["tests/hooks"], { pass: 1, fail: 1, unrunnable: 1 }, [A], undefined, { unrunnableTests: lacking });
  const openBefore = F.runTests(sid).run_parts_open;
  const unknowns = (open) => (Array.isArray(open) ? open : []).filter((f) => /unknown/i.test(F.show(f)));
  check("T-D3i: the open factors, one of them unknown, are recorded before the throw (#3115)", () =>
    (unknowns(openBefore).length === 1 && openBefore.length >= 3 ? null : `run_parts_open=${F.show(openBefore)}`));
  const r = dispatchOut(sid, cwd, 2, [B], { pass: 1 }, [], { throwRecordParts: true });
  check("T-D3i: the earlier UNRUNNABLE test is kept (#3115)", () => eq(F.runTests(sid).unrunnable_tests, lacking, "unrunnable_tests"));
  check("T-D3i: the unknown factor is kept (#3115)", () => {
    const now = F.runTests(sid).run_parts_open;
    return unknowns(now).length > 0 ? null : `run_parts_open=${F.show(now)}`;
  });
  check("T-D3i: the open factors are kept (#3115)", () => {
    const now = F.runTests(sid).run_parts_open;
    const lost = (openBefore || []).filter((f) => !(now || []).some((g) => F.show(g) === F.show(f)));
    return Array.isArray(now) && now.length > 0 && lost.length === 0 ? null : `run_parts_open=${F.show(now)} before=${F.show(openBefore)}`;
  });
  check("T-D3i: a throwing merge does not complete run_tests", notComplete(sid));
  check("T-D3i: the hook reports run-parts-open", hasOpen(r.stdout));
  check("T-D3i: the earlier failure stays on the rerun-list", () => {
    const out = K.rerunList(sid).stdout || "";
    return out.split("\n").includes(A) ? null : `rerun-list=${F.show(out)}`;
  });
  check("T-D3i: the merge failure is written to stderr", () => (r.stderr.includes("f3063-injected") ? null : `stderr=${F.show(r.stderr)}`));
}

module.exports = {
  unknownHoldSurvivesProvenRerun, unknownPassKeepsFullFailure, fullRunAfterUnknownCompletes,
  loneUnknownPassStaysOpen, lanesOnlyRunIsFull, lanesWithPathIsProven, unprovableOptionsAreUnknown,
  optionTableRows, mergeExceptionFailsClosed,
};
